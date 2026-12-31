import { decryptSecret, type Keyring } from '@helpdock/config';
import { auditLog, contacts, type DbTransaction, type WidgetVisitor } from '@helpdock/db';
import type { CustomerLocale } from '@helpdock/i18n';
import type {
  SignedIdentity,
  WidgetIdentityVerify,
  WidgetSession,
  WidgetSessionRequest,
} from '@helpdock/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import { ContactFailure } from '../contacts/contact-failure.js';
import { withContactProfileChange } from '../contacts/contact-profile-change.js';
import { attachUnverifiedIdentity, findOrCreateContactByIdentity } from '../contacts/identity.js';
import type { Logger } from '../logging/logger.js';
import {
  checkSignedIdentity,
  hashVisitorSecret,
  issueVisitorSecret,
} from './visitor-credential.js';
import type { VerifiedLink, WidgetRepository } from './widget.repository.js';
import type { WidgetGate, WidgetRequestFacts, WidgetScope } from './widget-gate.js';
import type { WidgetHub } from './widget-hub.js';
import type { WidgetSettingsRepository } from './widget-settings.repository.js';

const NO_LINK: VerifiedLink = { verifiedContactId: null, verifiedIdentityId: null };

/**
 * `POST /api/widget/:brandId/session` (M4-02; DOMAIN-RULES §4.1–4.2).
 *
 * - **No secret, or one this brand does not know** → a new visitor, and the
 *   secret in the response, once. "Clearing storage means a new anonymous
 *   visitor; the old conversations are not reachable."
 * - **A signed identity** → checked against the brand's signing secret and
 *   the five-minute window. Valid: the contact holding that `external_id` —
 *   verified, so found or created by the identity rules of §4.4 — becomes the
 *   visitor's verified contact, which opens that contact's widget
 *   conversations on this device. Invalid: the visitor stays anonymous and a
 *   security event is logged and audited.
 * - **A signed `site`** → the first valid one becomes the brand's signing site
 *   until the secret is replaced. A valid identity naming another is treated
 *   as an invalid one, since its user ids count another site's people.
 *   An expired but rightly signed one naming the customer the visitor is
 *   already linked to keeps that link, and does nothing else.
 * - **No identity** → any earlier link is cleared, so a person who signed out
 *   of the host site is signed out of the verified history on the next load.
 *   Sockets the visitor still has open are cut then, since they joined their
 *   conversation rooms under the link that was just withdrawn.
 *
 * `POST …/identity/verify` answers what a session would make of an identity and
 * writes nothing.
 */
export class WidgetSessionService {
  readonly #gate: WidgetGate;
  readonly #widget: WidgetRepository;
  readonly #settings: Pick<WidgetSettingsRepository, 'claimSigningSite'>;
  readonly #hub: Pick<WidgetHub, 'disconnectVisitor'>;
  readonly #keyring: Keyring;
  readonly #logger: Logger;

  constructor(deps: {
    readonly gate: WidgetGate;
    readonly widget: WidgetRepository;
    readonly settings: Pick<WidgetSettingsRepository, 'claimSigningSite'>;
    readonly hub: Pick<WidgetHub, 'disconnectVisitor'>;
    readonly keyring: Keyring;
    readonly logger: Logger;
  }) {
    this.#gate = deps.gate;
    this.#widget = deps.widget;
    this.#settings = deps.settings;
    this.#hub = deps.hub;
    this.#keyring = deps.keyring;
    this.#logger = deps.logger;
  }

  async session(
    brandId: string,
    facts: WidgetRequestFacts,
    request: WidgetSessionRequest,
    now: Date = new Date(),
  ): Promise<WidgetSession> {
    let linkWithdrawn = false;
    const response = await this.#gate.session(brandId, facts, async (scope) => {
      const { tx } = scope;
      let issued: string | null = null;
      let visitor = scope.visitor;
      if (visitor === undefined) {
        issued = issueVisitorSecret();
        visitor = await this.#widget.insertVisitor(tx, {
          brandId,
          secretHash: hashVisitorSecret(issued),
        });
      }

      const link = await this.#verifiedLink(scope, visitor, request.identity, now);
      const { verifiedContactId } = link;
      linkWithdrawn =
        visitor.verifiedContactId !== null && verifiedContactId !== visitor.verifiedContactId;
      if (verifiedContactId !== visitor.verifiedContactId || issued === null) {
        visitor = await this.#widget.updateVisitor(tx, visitor.id, {
          ...link,
          lastSeenAt: now,
        });
      }

      if (request.locale !== undefined && scope.brand.enabledLocales.includes(request.locale)) {
        await this.#rememberLocale(tx, visitor, request.locale);
      }

      return {
        visitorId: visitor.id,
        visitorSecret: issued,
        verified: visitor.verifiedContactId !== null,
      };
    });
    if (linkWithdrawn) {
      await this.#hub.disconnectVisitor(response.visitorId);
    }

    return response;
  }

  async verify(
    brandId: string,
    facts: WidgetRequestFacts,
    identity: SignedIdentity,
    now: Date = new Date(),
  ): Promise<WidgetIdentityVerify> {
    return this.#gate.identityCheck(brandId, facts, async ({ settings }) => {
      if (!settings.signedIdentityEnabled || settings.signingSecret === null) {
        return { result: 'disabled' as const };
      }
      const check = checkSignedIdentity(
        identity,
        decryptSecret(settings.signingSecret, this.#keyring),
        now,
      );
      const { site } = identity.payload;
      const elsewhere =
        site !== undefined && settings.signingSite !== null && site !== settings.signingSite;
      return { result: check === 'valid' && elsewhere ? ('other_site' as const) : check };
    });
  }

  /**
   * What a rightly signed `site` comes to: the brand's (claimed by a brand that
   * had none), another's, or signed with a secret replaced during this request.
   */
  async #judgeSite(
    { tx, brand, settings }: WidgetScope,
    signingSecret: string,
    site: string | undefined,
  ): Promise<'valid' | 'other_site' | 'bad_signature'> {
    if (site === undefined || site === settings.signingSite) {
      return 'valid';
    }
    const claim = await this.#settings.claimSigningSite(tx, brand.id, signingSecret, site);
    if (claim === 'claimed') {
      return 'valid';
    }
    return claim === 'replaced' ? 'bad_signature' : claim;
  }

  async #verifiedLink(
    scope: WidgetScope,
    visitor: WidgetVisitor,
    identity: SignedIdentity | undefined,
    now: Date,
  ): Promise<VerifiedLink> {
    const { tx, brand, settings } = scope;
    if (
      identity === undefined ||
      !settings.signedIdentityEnabled ||
      settings.signingSecret === null
    ) {
      return NO_LINK;
    }

    const signed = checkSignedIdentity(
      identity,
      decryptSecret(settings.signingSecret, this.#keyring),
      now,
    );
    const { site } = identity.payload;
    const check =
      signed === 'valid' ? await this.#judgeSite(scope, settings.signingSecret, site) : signed;
    if (check === 'expired') {
      const linked = await this.#linkNamedBy(scope, visitor, identity);
      if (linked !== undefined) {
        // A page open longer than the window may send its identity again. It
        // keeps the link it made and can make none: nothing is written from it.
        return linked;
      }
    }
    if (check !== 'valid') {
      // §4.2: "the widget behaves as anonymous and logs a security event". The
      // user id is the site's claim and is recorded; the signature is not.
      this.#logger.warn(
        { brandId: brand.id, visitorId: visitor.id, reason: check },
        'widget signed identity rejected',
      );
      await tx.insert(auditLog).values({
        brandId: brand.id,
        actorType: 'visitor',
        actorId: visitor.id,
        action: 'widget.identity_rejected',
        targetType: 'widget_visitor',
        targetId: visitor.id,
        meta: {
          reason: check,
          userId: identity.payload.user_id,
          // Which site to expect the refusal from; only a right signature gets here with it.
          ...(check === 'other_site' ? { site } : {}),
        },
      });
      return NO_LINK;
    }

    const { payload } = identity;
    const { contact, identity: signedId } = await findOrCreateContactByIdentity(
      tx,
      brand.id,
      { kind: 'external', value: payload.user_id, source: 'widget.signed' },
      payload.name === undefined || payload.name === '' ? {} : { name: payload.name },
    );
    // The brand's own label for the person, as the contact screen shows it,
    // when nothing else has set one.
    await withContactProfileChange(tx, contact.id, async () => {
      await tx
        .update(contacts)
        .set({ externalId: payload.user_id })
        .where(and(eq(contacts.id, contact.id), isNull(contacts.externalId)));
    });

    const email = payload.email;
    if (email !== undefined && email !== '') {
      // The site vouches for the user id, not for the mailbox: the address is
      // recorded unverified, like one typed into the pre-chat form.
      try {
        await attachUnverifiedIdentity(tx, brand.id, contact.id, {
          kind: 'email',
          value: email,
          source: 'widget.form',
        });
      } catch (error) {
        if (!(error instanceof ContactFailure)) {
          throw error;
        }
      }
    }

    return { verifiedContactId: contact.id, verifiedIdentityId: signedId?.id ?? null };
  }

  /** The visitor's link, when a stale identity names the customer it is to already. */
  async #linkNamedBy(
    { tx, settings }: WidgetScope,
    visitor: WidgetVisitor,
    { payload }: SignedIdentity,
  ): Promise<VerifiedLink | undefined> {
    const link = (await this.#widget.changedLink(tx, visitor)) ?? visitor;
    const { verifiedContactId, verifiedIdentityId } = link;
    const names =
      verifiedContactId !== null &&
      (payload.site === undefined || payload.site === settings.signingSite) &&
      (await this.#widget.signedContact(tx, payload.user_id)) === verifiedContactId;
    return names ? { verifiedContactId, verifiedIdentityId } : undefined;
  }

  async #rememberLocale(
    tx: DbTransaction,
    visitor: WidgetVisitor,
    locale: CustomerLocale,
  ): Promise<void> {
    const contactId = visitor.verifiedContactId ?? visitor.contactId;
    if (contactId === null) {
      return;
    }
    await withContactProfileChange(tx, contactId, async () => {
      await tx
        .update(contacts)
        .set({ locale })
        .where(and(eq(contacts.id, contactId), isNull(contacts.locale)));
    });
  }
}
