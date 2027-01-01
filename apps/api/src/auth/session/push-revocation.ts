import { type Db, pushSubscriptions } from '@helpdock/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

/**
 * What ending a session does to the push subscriptions made from it
 * (DOMAIN-RULES §20). `end`: somebody ended the session, so its browser goes
 * quiet. `keep`: it ran out, or a role change ended it; the person did not ask
 * for silence, and delivery already checks who may be told.
 *
 * Every revocation reason is a key here, so a new one cannot compile until it
 * has been put on one side.
 */
export const PUSH_EFFECT_OF_REVOCATION = {
  'sign-out': 'end',
  'sign-out-everywhere': 'end',
  'session-revoked': 'end',
  'password-change': 'end',
  'password-reset': 'end',
  'second-factor-reset': 'end',
  deactivated: 'end',
  deleted: 'end',
  'refresh-token-reuse': 'end',
  'session-expired': 'keep',
  'role-change': 'keep',
  'role-removed': 'keep',
  'no-brand-role': 'keep',
  'sso-roles-synced': 'keep',
} as const satisfies Record<string, 'end' | 'keep'>;

export type RevocationReason = keyof typeof PUSH_EFFECT_OF_REVOCATION;

/** Where `SessionService` drops the subscriptions of the sessions it ends. */
export interface SessionPushDevices {
  endFamilies(familyIds: readonly string[]): Promise<void>;
  /** Every subscription of the person, those with no session too. */
  endUser(userId: string): Promise<void>;
  /** Every subscription of the person but the kept session's; all of them when none is kept. */
  endUserExcept(userId: string, keepFamilyId: string | null): Promise<void>;
}

/** `push_subscriptions` is global (ADR 0002), so no tenant context is set. */
export class DbSessionPushDevices implements SessionPushDevices {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async endFamilies(familyIds: readonly string[]): Promise<void> {
    await this.#db
      .delete(pushSubscriptions)
      .where(inArray(pushSubscriptions.sessionFamilyId, [...familyIds]));
  }

  async endUser(userId: string): Promise<void> {
    await this.#db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  async endUserExcept(userId: string, keepFamilyId: string | null): Promise<void> {
    // Nothing to keep. NULL would match the rows with no session and spare them.
    if (keepFamilyId === null) {
      return this.endUser(userId);
    }
    await this.#db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, userId),
          sql`${pushSubscriptions.sessionFamilyId} IS DISTINCT FROM ${keepFamilyId}::uuid`,
        ),
      );
  }
}
