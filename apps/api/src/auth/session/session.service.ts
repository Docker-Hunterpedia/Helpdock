import type { Settings } from '@helpdock/config';
import { uuidv7 } from '@helpdock/db';
import type { AuthSessionResponse, Session } from '@helpdock/schemas';
import type { Redis } from 'ioredis';
import type { Logger } from '../../logging/logger.js';
import type { AuthAuditTrail } from '../auth-audit.js';
import { AuthFailure } from '../auth-failure.js';
import {
  brandPreferenceKey,
  PRINCIPAL_REVOKED_CHANNEL,
  type PrincipalRevokedMessage,
} from '../redis-keys.js';
import { buildSession, toClaimBrands } from '../session-view.js';
import type { Queryable, StaffMembership, StaffRepository } from '../staff.repository.js';
import { issueAccessToken } from './access-token.js';
import {
  PUSH_EFFECT_OF_REVOCATION,
  type RevocationReason,
  type SessionPushDevices,
} from './push-revocation.js';
import type { RefreshFamily, RefreshStore } from './refresh-store.js';
import type { SigningKeys } from './signing-keys.js';

/**
 * Sessions, from issue to revoke. Everything that mints an access token goes
 * through here — password, second factor, magic link, OAuth, refresh — so
 * there is one place where claims are built and one place where a revocation
 * is announced.
 */

export interface IssuedSession extends AuthSessionResponse {
  /** The value for the refresh cookie. The caller sets it; this service never touches a reply. */
  readonly refreshCookieValue: { readonly fam: string; readonly token: string };
}

export type RefreshOutcome =
  | { readonly status: 'rotated'; readonly issued: IssuedSession }
  /** Reuse of a rotated token. The family is already dead by the time this is returned. */
  | { readonly status: 'reused' }
  | { readonly status: 'rejected' };

export class SessionService {
  readonly #staff: StaffRepository;
  readonly #refresh: RefreshStore;
  readonly #redis: Redis;
  readonly #keys: SigningKeys;
  readonly #logger: Logger;
  readonly #appUrl: string;
  readonly #settings: Settings;
  readonly #audit: AuthAuditTrail | undefined;
  readonly #pushDevices: SessionPushDevices | undefined;

  constructor({
    staff,
    refresh,
    redis,
    keys,
    logger,
    appUrl,
    settings,
    audit,
    pushDevices,
  }: {
    readonly staff: StaffRepository;
    readonly refresh: RefreshStore;
    readonly redis: Redis;
    readonly keys: SigningKeys;
    readonly logger: Logger;
    readonly appUrl: string;
    readonly settings: Settings;
    /** Where a reused refresh token is recorded. `createAuthRuntime` always passes one. */
    readonly audit?: AuthAuditTrail;
    /** Push subscriptions to end with their session. `createAuthRuntime` always passes one. */
    readonly pushDevices?: SessionPushDevices;
  }) {
    this.#staff = staff;
    this.#refresh = refresh;
    this.#redis = redis;
    this.#keys = keys;
    this.#logger = logger;
    this.#appUrl = appUrl;
    this.#settings = settings;
    this.#audit = audit;
    this.#pushDevices = pushDevices;
  }

  /**
   * Opens a new family and mints the first access token for it. `null` when the
   * account holds no brand role: every admin screen is brand-scoped, so there
   * is nothing to sign them in to (see `buildSession`).
   */
  async open({
    userId,
    userAgent,
    maxAgeSeconds,
  }: {
    readonly userId: string;
    readonly userAgent: string | undefined;
    readonly maxAgeSeconds?: number;
  }): Promise<IssuedSession | null> {
    return this.#staff.withSessionAuthority(userId, async (tx) => {
      const view = await this.#view(userId, tx);
      if (view === null) {
        return null;
      }

      const { familyId, token } = await this.#refresh.createFamily({
        userId,
        userAgent,
        ...(maxAgeSeconds === undefined ? {} : { maxAgeSeconds }),
      });
      const accessToken = await this.#mint({ userId, familyId, view });

      this.#logger.info({ userId, familyId }, 'Opened a staff session');

      return {
        ...accessToken,
        session: view.session,
        refreshCookieValue: { fam: familyId, token },
      };
    });
  }

  /** Mints a fresh access token on an existing family. Used by the code exchange. */
  async resume({
    userId,
    familyId,
  }: {
    readonly userId: string;
    readonly familyId: string;
  }): Promise<AuthSessionResponse | null> {
    return this.#staff.withSessionAuthority(userId, async (tx) => {
      const view = await this.#view(userId, tx);
      if (view === null) {
        return null;
      }

      const accessToken = await this.#mint({ userId, familyId, view });
      return { ...accessToken, session: view.session };
    });
  }

  /**
   * Rotates the refresh token and re-reads the roles, so a role change reaches
   * the claims within one access-token lifetime without any request having to
   * ask the database (DOMAIN-RULES §12).
   */
  async refresh({
    familyId,
    token,
    userAgent,
  }: {
    readonly familyId: string;
    readonly token: string;
    readonly userAgent: string | undefined;
  }): Promise<RefreshOutcome> {
    const outcome = await this.#refresh.rotate({ familyId, token, userAgent });

    if (outcome.status === 'unknown') {
      return { status: 'rejected' };
    }

    if (outcome.status === 'expired') {
      this.#logger.info(
        { userId: outcome.userId, familyId },
        'A session family reached its absolute lifetime; the browser signs in again',
      );
      await this.#announceRevocation(outcome.userId, 'session-expired', [familyId]);
      return { status: 'rejected' };
    }

    if (outcome.status === 'reused') {
      this.#logger.warn(
        { userId: outcome.userId, familyId },
        'A rotated refresh token was presented again; the session family was revoked',
      );
      await this.#announceRevocation(outcome.userId, 'refresh-token-reuse', [familyId]);
      await this.#endPush('refresh-token-reuse', (devices) => devices.endFamilies([familyId]));
      await this.#audit?.record({
        action: 'auth.refresh_token.reused',
        userId: outcome.userId,
        actor: 'system',
        meta: { familyId },
      });
      return { status: 'reused' };
    }

    return this.#staff.withSessionAuthority(outcome.userId, async (tx) => {
      const view = await this.#view(outcome.userId, tx);
      if (view === null) {
        // The account lost its last brand role while it held a session.
        await this.revokeFamily(familyId, 'no-brand-role');
        return { status: 'rejected' };
      }

      const accessToken = await this.#mint({ userId: outcome.userId, familyId, view });

      return {
        status: 'rotated',
        issued: {
          ...accessToken,
          session: view.session,
          refreshCookieValue: { fam: familyId, token: outcome.token },
        },
      };
    });
  }

  /** The newest activity per account, for the staff table's "Last active" (M0-06). */
  async lastActiveOf(userIds: readonly string[]): Promise<Map<string, number>> {
    return this.#refresh.lastActiveOf(userIds);
  }

  /** Every browser this account is signed in on, newest first (M0-06). */
  async listSessions(userId: string): Promise<RefreshFamily[]> {
    return this.#refresh.familiesOf(userId);
  }

  /**
   * Ends one of the caller's own browsers. It answers false rather than
   * throwing for a family that is not theirs, so the route cannot be used to
   * find out which family ids exist.
   */
  async revokeOwnFamily(
    userId: string,
    familyId: string,
    reason: RevocationReason,
  ): Promise<boolean> {
    if ((await this.#refresh.userOfFamily(familyId)) !== userId) {
      return false;
    }

    await this.revokeFamily(familyId, reason);
    return true;
  }

  /** One browser. The other families this user holds keep working. */
  async revokeFamily(familyId: string, reason: RevocationReason): Promise<void> {
    const userId = await this.#refresh.revokeFamily(familyId);
    if (userId !== null) {
      await this.#announceRevocation(userId, reason, [familyId]);
    }
    // Also for a family Redis has already forgotten: its subscription is still there.
    await this.#endPush(reason, (devices) => devices.endFamilies([familyId]));
  }

  /** "Log out everywhere", a password reset, a deactivation (DOMAIN-RULES §12). */
  async revokeEverything(userId: string, reason: RevocationReason): Promise<number> {
    const revoked = await this.#refresh.revokeAllForUser(userId);
    await this.#announceRevocation(userId, reason);
    await this.#endPush(reason, (devices) => devices.endUser(userId));

    return revoked;
  }

  /**
   * Every family but one. A password change from inside a session revokes the
   * others: the person is proving they hold the account right now, so throwing
   * them out of the screen they are standing on would be theatre, while leaving
   * a browser somebody else has signed in would be the failure that matters.
   */
  async revokeEverythingExcept(
    userId: string,
    keepFamilyId: string | null,
    reason: RevocationReason,
  ): Promise<number> {
    const families = await this.#refresh.familiesOf(userId);
    const revoked: string[] = [];

    for (const family of families) {
      if (family.familyId === keepFamilyId) {
        continue;
      }
      await this.#refresh.revokeFamily(family.familyId);
      revoked.push(family.familyId);
    }

    if (revoked.length > 0) {
      await this.#announceRevocation(userId, reason, revoked);
    }
    await this.#endPush(reason, (devices) => devices.endUserExcept(userId, keepFamilyId));

    return revoked.length;
  }

  /**
   * The session for `GET /api/auth/me`, without minting anything. The request's
   * own transaction is passed in, so the read does not take a second connection
   * while the first one is still held.
   */
  async describe(userId: string, tx?: Queryable): Promise<Session | null> {
    return (await this.#view(userId, tx))?.session ?? null;
  }

  async #mint({
    userId,
    familyId,
    view,
  }: {
    userId: string;
    familyId: string;
    view: SessionView;
  }): Promise<{ accessToken: string; expiresInSeconds: number }> {
    const expiresInSeconds = await this.#refresh.accessTokenLifetime(familyId);
    if (expiresInSeconds <= 0) throw new AuthFailure('challenge-expired');
    const sessionId = uuidv7();
    const accessToken = await issueAccessToken(
      {
        userId,
        sessionId,
        familyId,
        brands: view.claimBrands,
        installAdmin: view.installAdmin,
        expiresInSeconds,
      },
      this.#keys,
    );

    // Recorded before the token is handed out, so a revocation that lands a
    // millisecond later still reaches it.
    if (!(await this.#refresh.registerSession(familyId, sessionId)))
      throw new AuthFailure('challenge-expired');

    return { accessToken, expiresInSeconds };
  }

  async #view(userId: string, tx?: Queryable): Promise<SessionView | null> {
    const user = await this.#staff.findById(userId, tx);
    if (user === undefined || user.deactivatedAt !== null || user.status === 'deactivated') {
      return null;
    }

    const memberships = await this.#usableMemberships(userId, tx);
    const brands = await this.#staff.brandsByIds(
      memberships.map((membership) => membership.brandId),
      tx,
    );
    // Whichever milestone adds brand switching writes this key; until one
    // does, every session lands in the first brand the account holds a role in.
    const preferredBrandId = await this.#redis.get(brandPreferenceKey(userId));

    const session = buildSession({
      user,
      memberships,
      brands,
      appUrl: this.#appUrl,
      preferredBrandId,
    });

    if (session === null) {
      return null;
    }

    return {
      session,
      claimBrands: toClaimBrands(memberships),
      installAdmin: user.installAdmin,
    };
  }

  /**
   * The memberships that still count. `roles.viewerEnabled` is the install
   * toggle of REQUIREMENTS §2, and turning it off has to reach accounts that
   * already hold the role: a Viewer membership is dropped here, so the claims
   * never carry it, and an account whose only role was Viewer has nothing left
   * to sign in to and is answered `no-account` (M0-06).
   */
  async #usableMemberships(userId: string, tx?: Queryable): Promise<StaffMembership[]> {
    const memberships = await this.#staff.membershipsOf(userId, tx);
    if (await this.#settings.get('roles.viewerEnabled')) {
      return memberships;
    }

    return memberships.filter((membership) => membership.role !== 'viewer');
  }

  /**
   * Runs after the revocation itself. A database that cannot be reached is
   * logged and never blocks or undoes the sign-out that caused it.
   */
  async #endPush(
    reason: RevocationReason,
    end: (devices: SessionPushDevices) => Promise<void>,
  ): Promise<void> {
    if (this.#pushDevices === undefined || PUSH_EFFECT_OF_REVOCATION[reason] === 'keep') {
      return;
    }

    try {
      await end(this.#pushDevices);
    } catch (error) {
      this.#logger.error(
        { err: error, reason },
        'Could not end the push subscriptions of a revoked session',
      );
    }
  }

  /**
   * "The server publishes `principal.revoked` over Redis and every replica
   * disconnects that principal's sockets within 5 seconds" (DOMAIN-RULES §1.4).
   * M0-13 is the subscriber; publishing without one costs nothing and means the
   * gateway has something to listen to on the day it arrives.
   *
   * `familyIds` narrows it to those browsers, so signing out of one leaves the
   * person's other browsers connected. Without it every socket of theirs goes:
   * the "everywhere" revocations, and a role change, which every family's
   * claims are stale after.
   *
   * A failure to publish must not fail the sign-out that caused it: the family
   * is already gone, and the access token expires within ten minutes anyway.
   */
  async #announceRevocation(
    userId: string,
    reason: RevocationReason,
    familyIds?: readonly string[],
  ): Promise<void> {
    const message: PrincipalRevokedMessage = {
      principalType: 'staff',
      principalId: userId,
      reason,
      ...(familyIds === undefined ? {} : { familyIds: [...familyIds] }),
    };
    try {
      await this.#redis.publish(PRINCIPAL_REVOKED_CHANNEL, JSON.stringify(message));
    } catch (error) {
      this.#logger.error({ err: error, userId }, 'Could not publish principal.revoked');
    }
  }
}

interface SessionView {
  readonly session: Session;
  readonly claimBrands: ReturnType<typeof toClaimBrands>;
  readonly installAdmin: boolean;
}
