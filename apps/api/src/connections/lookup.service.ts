import { createHmac, hkdfSync } from 'node:crypto';
import { decryptSecret, encryptSecret, type Keyring } from '@helpdock/config';
import {
  acceptedRecords,
  ConnectionError,
  type ConnectionTransport,
  type Connector,
  type CredentialStore,
  createConnector,
  LOOKUP_TIMEOUT_MS,
  type LookupQuery,
  queryFor,
} from '@helpdock/connections';
import type { ExternalConnectionRow } from '@helpdock/db';
import {
  type ConnectionErrorCode,
  type ConnectionKind,
  connectionKindSchema,
  type LookedUpRecord,
  lookedUpRecordSchema,
} from '@helpdock/schemas';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { RateLimiter, RateLimitRule } from '../auth/rate-limit.js';

/**
 * Looking a customer up in a brand's connected systems (M24-01): every
 * connection in parallel within one time budget, through the second filter,
 * with a short encrypted cache and rate limits.
 *
 * **No database here.** A caller reads the connections and the customer in a
 * transaction, closes it, and calls this (ADR 0024). The staff routes use it
 * and so does the assistant, which passes only what the conversation proves.
 *
 * Nothing about a customer reaches a log line or a Redis key: keys carry an
 * HMAC of the query, cached records are sealed, and the log has the
 * connection, the outcome and the duration.
 */

export const CACHE_TTL_SECONDS = 120;
const LAST_LOOKUP_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Uncached look-ups per connection and per brand, so a shop's own limits are never spent. */
export const CONNECTION_LOOKUP_RULE: RateLimitRule = {
  bucket: 'connection-lookup',
  limit: 60,
  windowSeconds: 60,
};
export const BRAND_LOOKUP_RULE: RateLimitRule = {
  bucket: 'connection-lookup-brand',
  limit: 200,
  windowSeconds: 60,
};

/** `recentOnlyDays`: the system only showed that far back, so an older record may exist. */
export type LookupOutcome =
  | {
      readonly status: 'records';
      readonly records: LookedUpRecord[];
      readonly recentOnlyDays?: number;
    }
  | { readonly status: 'empty'; readonly recentOnlyDays?: number }
  | { readonly status: 'error'; readonly code: ConnectionErrorCode };

const answered = (records: LookedUpRecord[], recentOnlyDays?: number): LookupOutcome => {
  const limit = recentOnlyDays === undefined ? {} : { recentOnlyDays };
  return records.length === 0
    ? { status: 'empty', ...limit }
    : { status: 'records', records, ...limit };
};

export interface ConnectionLookup {
  readonly connection: ExternalConnectionRow;
  readonly outcome: LookupOutcome;
  /** False for a cached answer or one refused before any request. */
  readonly reachedSystem: boolean;
}

/** A subkey, so the master key itself keys nothing but encryption. */
const cacheHmacKey = (keyring: Keyring): Buffer =>
  Buffer.from(
    hkdfSync(
      'sha256',
      keyring.current.key,
      Buffer.alloc(0),
      'helpdock:connections:lookup-cache',
      32,
    ),
  );

const cacheKey = (brandId: string, connectionId: string, queryHash: string): string =>
  `conn:records:${brandId}:${connectionId}:${queryHash}`;
const cacheIndexKey = (brandId: string, connectionId: string): string =>
  `conn:keys:${brandId}:${connectionId}`;
const lastLookupKey = (brandId: string, connectionId: string): string =>
  `conn:last:${brandId}:${connectionId}`;

const cachedRecordsSchema = z.object({
  records: z.array(lookedUpRecordSchema),
  recentOnlyDays: z.number().optional(),
});
type CachedRecords = z.infer<typeof cachedRecordsSchema>;

/** Rejects when the shared budget ends, so a connector that ignores it cannot outlive it. */
const within = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const onAbort = () => reject(new ConnectionError('timeout'));
    if (signal.aborted) {
      onAbort();
    }
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });

/** What the service logs with: the api's logger, or a worker's. */
export interface LookupLog {
  info(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface ConnectionLookupServiceDeps {
  readonly redis: Redis;
  readonly keyring: Keyring;
  readonly limiter: Pick<RateLimiter, 'consume'>;
  readonly log: LookupLog;
  /** A connection's credentials; rotating ones are refreshed through it. */
  readonly credentials: (brandId: string, connection: ExternalConnectionRow) => CredentialStore;
  readonly transport?: ConnectionTransport;
  readonly timeoutMs?: number;
  /** The connector registry, which suites replace. */
  readonly createConnector?: typeof createConnector;
}

export class ConnectionLookupService {
  readonly #deps: ConnectionLookupServiceDeps;

  constructor(deps: ConnectionLookupServiceDeps) {
    this.#deps = deps;
  }

  /** One result per connection given; which to give is `eligibleConnections`' job. */
  async lookUp(
    brandId: string,
    connections: readonly ExternalConnectionRow[],
    query: LookupQuery,
  ): Promise<ConnectionLookup[]> {
    const signal = AbortSignal.timeout(this.#deps.timeoutMs ?? LOOKUP_TIMEOUT_MS);
    return Promise.all(
      connections.map((connection) =>
        this.#one(brandId, connection, query, signal, { cached: true }),
      ),
    );
  }

  /** "Test": the system itself is asked, whatever was cached. */
  async probe(
    brandId: string,
    connection: ExternalConnectionRow,
    query: LookupQuery,
  ): Promise<ConnectionLookup> {
    const signal = AbortSignal.timeout(this.#deps.timeoutMs ?? LOOKUP_TIMEOUT_MS);
    return this.#one(brandId, connection, query, signal, { cached: false });
  }

  /** Drops what was cached for a connection that changed or is gone. */
  async forget(brandId: string, connectionId: string): Promise<void> {
    const index = cacheIndexKey(brandId, connectionId);
    const keys = await this.#deps.redis.smembers(index);
    await this.#deps.redis.del(...keys, index, lastLookupKey(brandId, connectionId));
  }

  async lastLookupAt(brandId: string, connectionId: string): Promise<string | null> {
    return this.#deps.redis.get(lastLookupKey(brandId, connectionId));
  }

  async #one(
    brandId: string,
    connection: ExternalConnectionRow,
    query: LookupQuery,
    signal: AbortSignal,
    { cached }: { readonly cached: boolean },
  ): Promise<ConnectionLookup> {
    const started = performance.now();
    let reachedSystem = false;
    let fromCache = false;
    let outcome: LookupOutcome;
    try {
      const { connector, kind } = this.#connector(brandId, connection);
      const narrowed = queryFor(connector, connection, query);
      const key = cacheKey(brandId, connection.id, this.#queryHash(connection, kind, narrowed));
      let found = cached ? await this.#cached(key) : undefined;
      fromCache = found !== undefined;
      if (found === undefined) {
        await this.#spend(brandId, connection.id);
        reachedSystem = true;
        const result = await within(connector.find(narrowed, signal), signal);
        found = {
          records: acceptedRecords(result, narrowed, connector),
          recentOnlyDays: result.windowDays,
        };
        await this.#remember(brandId, connection.id, key, found);
      }
      outcome = answered(found.records, found.recentOnlyDays);
    } catch (error) {
      outcome = { status: 'error', code: this.#codeFor(connection.id, error) };
    }

    this.#deps.log.info(
      {
        brandId,
        connectionId: connection.id,
        outcome: outcome.status === 'error' ? outcome.code : outcome.status,
        cached: fromCache,
        durationMs: Math.round(performance.now() - started),
      },
      'connected system look-up',
    );
    return { connection, outcome, reachedSystem };
  }

  #connector(
    brandId: string,
    connection: ExternalConnectionRow,
  ): { connector: Connector; kind: ConnectionKind } {
    const kind = connectionKindSchema.parse(connection.kind);
    if (connection.secretEncrypted === null) {
      throw new ConnectionError('auth_failed');
    }
    const create = this.#deps.createConnector ?? createConnector;
    const connector = create(kind, {
      baseUrl: connection.baseUrl,
      credentials: this.#deps.credentials(brandId, connection),
      transport: this.#deps.transport ?? {},
    });
    if (connector === undefined) {
      throw new ConnectionError('unsupported');
    }
    return { connector, kind };
  }

  /**
   * An HMAC, so Redis holds nothing a list of addresses could be tried against.
   * The address and secret are in it: a changed connection never reads an
   * answer the old one gave.
   */
  #queryHash(connection: ExternalConnectionRow, kind: ConnectionKind, query: LookupQuery): string {
    return createHmac('sha256', cacheHmacKey(this.#deps.keyring))
      .update(
        JSON.stringify([
          'connected-system-cache',
          kind,
          connection.baseUrl,
          connection.secretEncrypted,
          query,
        ]),
      )
      .digest('hex');
  }

  async #cached(key: string): Promise<CachedRecords | undefined> {
    const sealed = await this.#deps.redis.get(key);
    if (sealed === null) {
      return undefined;
    }
    return cachedRecordsSchema.parse(JSON.parse(decryptSecret(sealed, this.#deps.keyring)));
  }

  async #remember(
    brandId: string,
    connectionId: string,
    key: string,
    found: CachedRecords,
  ): Promise<void> {
    const index = cacheIndexKey(brandId, connectionId);
    await this.#deps.redis
      .multi()
      .set(key, encryptSecret(JSON.stringify(found), this.#deps.keyring), 'EX', CACHE_TTL_SECONDS)
      .sadd(index, key)
      .expire(index, CACHE_TTL_SECONDS)
      .set(
        lastLookupKey(brandId, connectionId),
        new Date().toISOString(),
        'EX',
        LAST_LOOKUP_TTL_SECONDS,
      )
      .exec();
  }

  async #spend(brandId: string, connectionId: string): Promise<void> {
    const allowed =
      (await this.#deps.limiter.consume(CONNECTION_LOOKUP_RULE, connectionId)) &&
      (await this.#deps.limiter.consume(BRAND_LOOKUP_RULE, brandId));
    if (!allowed) {
      throw new ConnectionError('rate_limited');
    }
  }

  #codeFor(connectionId: string, error: unknown): ConnectionErrorCode {
    if (error instanceof ConnectionError) {
      return error.code;
    }
    // The name alone: a message could quote an address or a record.
    this.#deps.log.error(
      { connectionId, errorName: error instanceof Error ? error.name : typeof error },
      'connected system look-up broke',
    );
    return 'server_error';
  }
}
