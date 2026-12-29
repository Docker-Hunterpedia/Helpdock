import { createKeyring, type Env } from '@helpdock/config';
import type { ConnectionTransport } from '@helpdock/connections';
import type { Db, ExternalConnectionRow } from '@helpdock/db';
import type { Redis } from 'ioredis';
import { RateLimiter } from '../auth/rate-limit.js';
import { ConnectionsRepository } from './connections.repository.js';
import { createCredentialStore } from './credential-store.js';
import { ConnectionLookupService, type LookupLog } from './lookup.service.js';

/**
 * The look-up service and the transport it sends through, built the same way
 * for the api's routes and the worker's assistant (M24-09).
 */

export interface ConnectionLookupsOptions {
  readonly env: Pick<Env, 'APP_MASTER_KEY' | 'APP_MASTER_KEY_PREVIOUS' | 'OUTBOUND_ALLOW_CIDRS'>;
  readonly db: Db;
  readonly redis: Redis;
  readonly log: LookupLog & {
    warn(fields: Record<string, unknown>, message: string): void;
  };
  /** The outbound request, which suites replace with a stand-in system. */
  readonly transport?: ConnectionTransport;
}

export const createConnectionLookups = ({
  env,
  db,
  redis,
  log,
  transport = {},
}: ConnectionLookupsOptions) => {
  const keyring = createKeyring(env);
  const repository = new ConnectionsRepository();
  const outbound: ConnectionTransport = {
    ...transport,
    policy: {
      allowCidrs: env.OUTBOUND_ALLOW_CIDRS,
      // DOMAIN-RULES §13: every blocked attempt is logged with where it went.
      onBlocked: ({ code, host, address }) =>
        log.warn({ code, host, address }, 'connected system address refused'),
      ...transport.policy,
    },
  };
  const credentials = (brandId: string, connection: ExternalConnectionRow) =>
    createCredentialStore({ db, keyring, repository, brandId, connection });
  return {
    outbound,
    credentials,
    lookups: new ConnectionLookupService({
      redis,
      keyring,
      limiter: new RateLimiter(redis),
      log,
      credentials,
      transport: outbound,
    }),
  };
};
