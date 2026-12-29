import { setTimeout as sleep } from 'node:timers/promises';
import { decryptSecret, encryptSecret, type Keyring } from '@helpdock/config';
import {
  ConnectionError,
  type CredentialStore,
  type Credentials,
  LOOKUP_TIMEOUT_MS,
  REFRESH_TIMEOUT_MS,
  REFUSED_CREDENTIAL_CODES,
  type Rotate,
} from '@helpdock/connections';
import { type Db, type ExternalConnectionRow, uuidv7, withSystem } from '@helpdock/db';
import { connectionErrorCodeSchema } from '@helpdock/schemas';
import type { ConnectionsRepository } from './connections.repository.js';

/**
 * A connection's credentials, and their one refresh at a time (M24-01).
 *
 * **No lock or transaction is held while the vendor is asked** (ADR 0024). The
 * refresher takes a lease on the row in one short transaction, asks, and stores
 * the answer in a second one that checks the lease is still its own. An admin
 * who replaces the secret or the address ends the lease, so a late answer is
 * dropped. A caller that finds the lease taken re-reads until it is free and
 * never asks the vendor itself: a single-use token is spent once.
 */

/** Longer than a refresh may run, so a lease lapses only when its holder died. */
export const REFRESH_LEASE_MS = REFRESH_TIMEOUT_MS + 20_000;
const POLL_MS = 100;
const STORE_ATTEMPTS = 3;
/** Kinds whose refresh token works once, so a refused one is never tried again. */
const SINGLE_USE: ReadonlySet<string> = new Set(['zid', 'salla']);
/**
 * Kinds where using a spent refresh token cancels all access. A lease that ran
 * out without being given up means its holder may have spent the token and lost
 * the answer, so such a token is never used again.
 */
const REUSE_CANCELS_ACCESS: ReadonlySet<string> = new Set(['salla']);

export interface CredentialStoreOptions {
  readonly db: Db;
  readonly keyring: Keyring;
  readonly repository: ConnectionsRepository;
  readonly brandId: string;
  readonly connection: ExternalConnectionRow;
  /** How long a caller waits for somebody else's refresh. */
  readonly waitMs?: number;
}

export const createCredentialStore = ({
  db,
  keyring,
  repository,
  brandId,
  connection,
  waitMs = LOOKUP_TIMEOUT_MS,
}: CredentialStoreOptions): CredentialStore => {
  const open = ({
    secretEncrypted,
    tokenExpiresAt,
    refreshRefusedAt,
  }: ExternalConnectionRow): Credentials => {
    if (secretEncrypted === null) {
      throw new ConnectionError('auth_failed');
    }
    return {
      secret: decryptSecret(secretEncrypted, keyring),
      expiresAt: tokenExpiresAt,
      ...(refreshRefusedAt === null ? {} : { refused: true }),
    };
  };

  /** The answer of a vendor that spent the old token is not lost to one failed write. */
  const store = async (claimId: string, next: Credentials): Promise<void> => {
    const sealed = {
      secretEncrypted: encryptSecret(next.secret, keyring),
      tokenExpiresAt: next.expiresAt,
    };
    for (let attempt = 1; ; attempt += 1) {
      try {
        await withSystem(db, brandId, (tx) =>
          repository.storeRefresh(tx, connection.id, claimId, sealed),
        );
        return;
      } catch (error) {
        if (attempt === STORE_ATTEMPTS) {
          throw error;
        }
        await sleep(POLL_MS * attempt);
      }
    }
  };

  const rotateUnder = async (
    claimId: string,
    current: Credentials,
    rotate: Rotate,
  ): Promise<Credentials> => {
    let next: Credentials;
    try {
      next = await rotate(current, AbortSignal.timeout(REFRESH_TIMEOUT_MS));
    } catch (error) {
      const refused =
        error instanceof ConnectionError && REFUSED_CREDENTIAL_CODES.has(error.code)
          ? error.code
          : null;
      await withSystem(db, brandId, (tx) =>
        repository.releaseRefresh(tx, connection.id, claimId, {
          refused,
          singleUse: SINGLE_USE.has(connection.kind),
        }),
      );
      throw error;
    }
    await store(claimId, next);
    return next;
  };

  return {
    read: async () => open(connection),

    async latest() {
      const deadline = Date.now() + waitMs;
      for (;;) {
        const row = await withSystem(db, brandId, (tx) => repository.find(tx, connection.id));
        if (row === undefined || row.baseUrl !== connection.baseUrl) {
          throw new ConnectionError('auth_failed');
        }
        const busy = row.refreshClaimedUntil !== null && row.refreshClaimedUntil > new Date();
        if (!busy || Date.now() >= deadline) {
          return open(row);
        }
        await sleep(POLL_MS);
      }
    },

    async refresh(stale, rotate) {
      const deadline = Date.now() + waitMs;
      let waited = false;
      for (;;) {
        const claimId = uuidv7();
        const claim = await withSystem(db, brandId, async (tx) => {
          const row = await repository.find(tx, connection.id, { lock: true });
          // Gone, or moved: its new credentials must not reach the old address.
          if (row === undefined || row.baseUrl !== connection.baseUrl) {
            throw new ConnectionError('auth_failed');
          }
          const current = open(row);
          if (current.secret !== stale.secret) {
            return { state: 'replaced', credentials: current } as const;
          }
          if (row.refreshClaimedUntil !== null && row.refreshClaimedUntil > new Date()) {
            return { state: 'busy' } as const;
          }
          if (current.refused === true) {
            throw new ConnectionError('auth_failed');
          }
          if (row.refreshClaim !== null && REUSE_CANCELS_ACCESS.has(row.kind)) {
            await repository.releaseRefresh(tx, connection.id, row.refreshClaim, {
              refused: 'auth_failed',
              singleUse: true,
            });
            return { state: 'abandoned' } as const;
          }
          if (waited) {
            // The refresh we waited for stored nothing.
            const refused = connectionErrorCodeSchema.safeParse(row.lastErrorCode).data;
            throw new ConnectionError(
              row.status === 'needs_auth' ? (refused ?? 'auth_failed') : 'unreachable',
            );
          }
          await repository.claimRefresh(tx, connection.id, claimId, REFRESH_LEASE_MS);
          return { state: 'claimed', credentials: current } as const;
        });

        if (claim.state === 'abandoned') {
          throw new ConnectionError('auth_failed');
        }
        if (claim.state === 'replaced') {
          return claim.credentials;
        }
        if (claim.state === 'claimed') {
          return rotateUnder(claimId, claim.credentials, rotate);
        }
        if (Date.now() >= deadline) {
          throw new ConnectionError('timeout');
        }
        waited = true;
        await sleep(POLL_MS);
      }
    },
  };
};
