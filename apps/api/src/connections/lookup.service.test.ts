import { createHmac, hkdfSync } from 'node:crypto';
import { createKeyring, type Env, encryptSecret } from '@helpdock/config';
import {
  ConnectionError,
  type Connector,
  type IdentifierKind,
  type LookupQuery,
} from '@helpdock/connections';
import type { ExternalConnectionRow } from '@helpdock/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RateLimitRule } from '../auth/rate-limit.js';
import type { Logger } from '../logging/logger.js';
import { ConnectionLookupService } from './lookup.service.js';

/**
 * What the integration suite cannot tell apart: which two look-ups share a
 * cached answer, and which limit stops which call.
 */

const keyring = createKeyring({
  APP_MASTER_KEY: Buffer.alloc(32, 3).toString('base64'),
} as Env);

const memoryRedis = () => {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    del: async (...keys: string[]) => {
      for (const key of keys) {
        values.delete(key);
        sets.delete(key);
      }
    },
    multi: () => {
      const chain = {
        set: (key: string, value: string) => {
          values.set(key, value);
          return chain;
        },
        sadd: (key: string, member: string) => {
          sets.set(key, (sets.get(key) ?? new Set()).add(member));
          return chain;
        },
        expire: () => chain,
        exec: async () => [],
      };
      return chain;
    },
  };
  return redis;
};

const countingLimiter = () => {
  const used = new Map<string, number>();
  return {
    consume: async ({ bucket, limit }: RateLimitRule, subject: string) => {
      const count = (used.get(`${bucket}:${subject}`) ?? 0) + 1;
      used.set(`${bucket}:${subject}`, count);
      return count <= limit;
    },
  };
};

const row = (changes: Partial<ExternalConnectionRow> = {}): ExternalConnectionRow =>
  ({
    id: 'connection-1',
    kind: 'custom',
    baseUrl: 'https://api.example.com/a',
    secretEncrypted: encryptSecret('a secret', keyring),
    externalIdIsCustomerId: false,
    configVersion: 1,
    ...changes,
  }) as ExternalConnectionRow;

const query = (changes: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer: { email: { value: 'sara@example.com', verified: true } },
  recordNumber: null,
  limit: 20,
  ...changes,
});

describe('ConnectionLookupService', () => {
  let asked: LookupQuery[];
  let searchesBy: IdentifierKind[];
  let logged: Record<string, unknown>[];
  let service: ConnectionLookupService;

  beforeEach(() => {
    asked = [];
    searchesBy = ['externalId', 'email', 'phone'];
    logged = [];
    const connector = (): Connector => ({
      searchesBy,
      attributesRecords: true,
      find: async (given) => {
        asked.push(given);
        return { records: [] };
      },
    });
    service = new ConnectionLookupService({
      redis: memoryRedis() as never,
      keyring,
      limiter: countingLimiter(),
      log: {
        info: (entry: Record<string, unknown>) => logged.push(entry),
        error: vi.fn(),
      } as unknown as Logger,
      credentials: () => ({ read: vi.fn(), refresh: vi.fn(), latest: vi.fn() }),
      createConnector: connector,
    });
  });

  it('answers the same question of the same connection from the cache', async () => {
    const connection = row();
    await service.lookUp('brand', [connection], query());
    await service.lookUp('brand', [connection], query());

    expect(asked).toHaveLength(1);
    expect(logged.map((entry) => entry.cached)).toEqual([false, true]);
  });

  const connection = row();
  it.each<[string, Partial<ExternalConnectionRow>, Partial<LookupQuery>]>([
    ['customer', {}, { customer: { email: { value: 'eve@example.com', verified: true } } }],
    ['purpose', {}, { purpose: 'assistant' }],
    ['verified flag', {}, { customer: { email: { value: 'sara@example.com', verified: false } } }],
    ['limit', {}, { limit: 1 }],
    ['address', { baseUrl: 'https://api.example.com/b' }, {}],
    ['secret', { secretEncrypted: encryptSecret('another', keyring) }, {}],
  ])('never answers from the cache of another %s', async (_name, changed, asking) => {
    await service.lookUp('brand', [connection], query());
    await service.lookUp('brand', [{ ...connection, ...changed }], query(asking));

    expect(asked).toHaveLength(2);
  });

  const numbered = (number: number) => query({ recordNumber: String(number) });

  it('names a cached answer under a key derived from the master key, not the key itself', async () => {
    const redis = memoryRedis();
    const service = new ConnectionLookupService({
      redis: redis as never,
      keyring,
      limiter: countingLimiter(),
      log: { info: () => {}, error: () => {} },
      credentials: () => ({}) as never,
      createConnector: () => ({
        searchesBy: ['email'],
        attributesRecords: true,
        find: async () => ({ records: [] }),
      }),
    });
    const connection = row();

    await service.lookUp('brand-1', [connection], query());

    const [key] = (await redis.smembers('conn:keys:brand-1:connection-1')) as [string];
    const underMaster = createHmac('sha256', keyring.current.key);
    const underSubkey = createHmac(
      'sha256',
      Buffer.from(
        hkdfSync(
          'sha256',
          keyring.current.key,
          Buffer.alloc(0),
          'helpdock:connections:lookup-cache',
          32,
        ),
      ),
    );
    const asked = JSON.stringify([
      'connected-system-cache',
      'custom',
      connection.baseUrl,
      connection.secretEncrypted,
      query(),
    ]);
    expect(key.split(':').at(-1)).toBe(underSubkey.update(asked).digest('hex'));
    expect(key.split(':').at(-1)).not.toBe(underMaster.update(asked).digest('hex'));
  });

  it('stops asking one connection after sixty look-ups in a minute', async () => {
    const connection = row();
    for (let number = 0; number < 60; number += 1) {
      await service.lookUp('brand', [connection], numbered(number));
    }
    const [over] = await service.lookUp('brand', [connection], numbered(60));

    expect(over?.outcome).toEqual({ status: 'error', code: 'rate_limited' });
    expect(asked).toHaveLength(60);
    expect(logged.at(-1)).toMatchObject({ outcome: 'rate_limited', cached: false });
  });

  it('stops a brand after two hundred, however many connections it has', async () => {
    const connections = [1, 2, 3, 4].map((index) => row({ id: `connection-${String(index)}` }));
    for (let number = 0; number < 60; number += 1) {
      await service.lookUp('brand', connections, numbered(number));
    }

    expect(asked).toHaveLength(200);
  });

  it('tests by a kind the connection searches by, and says so for one it does not', async () => {
    searchesBy = ['phone'];
    const byPhone = query({
      customer: { phone: { value: '+966501234567', verified: false } },
    });

    expect((await service.probe('brand', row(), byPhone)).outcome).toEqual({ status: 'empty' });
    expect((await service.probe('brand', row(), query())).outcome).toEqual({
      status: 'error',
      code: 'no_identifier',
    });
    expect(logged.at(-1)).toMatchObject({ outcome: 'no_identifier', cached: false });
  });

  it('gives up on a connector that ignores the time budget', async () => {
    const slow = new ConnectionLookupService({
      redis: memoryRedis() as never,
      keyring,
      limiter: countingLimiter(),
      log: { info: vi.fn(), error: vi.fn() } as unknown as Logger,
      credentials: () => ({ read: vi.fn(), refresh: vi.fn(), latest: vi.fn() }),
      createConnector: () => ({
        searchesBy: ['email'],
        attributesRecords: true,
        find: () => new Promise(() => undefined),
      }),
      timeoutMs: 20,
    });

    const [result] = await slow.lookUp('brand', [row()], query());

    expect(result?.outcome).toEqual({ status: 'error', code: new ConnectionError('timeout').code });
  });
});
