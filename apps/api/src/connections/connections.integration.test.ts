import { decodeMasterKey, type Env } from '@helpdock/config';
import type { ConnectionFetch } from '@helpdock/connections';
import {
  auditLog,
  brands,
  createDb,
  type Db,
  type DbHandle,
  departments,
  externalConnections,
  userBrandRoles,
  users,
  uuidv7,
  withSystem,
} from '@helpdock/db';
import { safeFetch, verifyRequestSignature } from '@helpdock/net';
import type {
  Connection,
  ConnectionList,
  ConnectionTestResult,
  ConnectionWithSecret,
  ContactDetail,
  CustomerRecords,
  ErrorResponse,
  TicketDetail,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../auth/password.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { ignoreAuthEmailInThisSuite, signInForTest } from '../testing/staff-sign-in.js';

/**
 * M24-01 and M24-02 against a real Postgres and Redis, over real sessions, with
 * a stand-in for the brand's own system. What only the whole shows: who may set
 * a connection up and read records, the department rule, the sealed secret and
 * cache, the limit under concurrent creates, and that no transaction is open
 * while the system is asked.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 24).toString('base64');
const AGENT_PASSWORD = 'an agent password';
const CONTAINER_STARTUP_MS = 120_000;
const EMAIL = 'sara@example.com';

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the connected systems integration tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

interface Person {
  readonly id: string;
  readonly email: string;
  token: string;
}

interface Asked {
  readonly url: string;
  readonly body: {
    readonly purpose: string;
    readonly customer: Record<string, { value: string; verified: boolean }>;
    readonly recordNumber: string | null;
  };
  readonly signature: string;
  readonly raw: string;
  readonly idleTransactions: number;
}

const order = (id: string, email = EMAIL) => ({
  id,
  type: 'Order',
  title: `#${id}`,
  status: 'Shipped',
  date: '2026-12-21T09:30:00Z',
  url: `https://shop.example.com/admin/orders/${id}`,
  fields: [{ label: 'Carrier', value: 'Aramex', audience: 'customer' }],
  customer: { email },
});

describe.skipIf(!hasDocker)('connected systems', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let redis: Redis;
  let seeded: SeededInstall;
  let support: string;
  let billing: string;
  let sam: Person;
  let ada: Person;
  let ola: Person;
  let otherBrand: string;
  let contactId: string;
  let supportTicket: string;
  let billingTicket: string;

  const asked: Asked[] = [];
  /** Runs while the stand-in is being asked, then is forgotten. */
  let whileAsked: (() => Promise<unknown>) | undefined;
  /** What the stand-in answers next; `'silent'` never answers. */
  let reply: { status: number; records: unknown[] } | 'silent' = { status: 200, records: [] };

  const system: ConnectionFetch = async (url, init, policy) => {
    // A host that resolves to a private address goes to the real client, which
    // must refuse it at request time.
    if (new URL(url).hostname === 'rebound.example.com') {
      return safeFetch(url, init, {
        ...policy,
        lookup: async () => [{ address: '10.0.0.5', family: 4 }],
      });
    }
    const raw = String(init.body);
    const [state] = await owner.db.execute<{ total: number }>(
      sql`SELECT count(*)::int AS total FROM pg_stat_activity WHERE usename = 'helpdock_app' AND state = 'idle in transaction'`,
    );
    asked.push({
      url,
      raw,
      body: JSON.parse(raw) as Asked['body'],
      signature: init.headers?.['x-helpdock-signature'] ?? '',
      idleTransactions: state?.total ?? -1,
    });
    const answer = reply;
    const meanwhile = whileAsked;
    whileAsked = undefined;
    await meanwhile?.();
    if (answer === 'silent') {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    return {
      status: answer.status,
      headers: {},
      body: Buffer.from(JSON.stringify({ records: answer.records })),
      url,
      redirects: [],
    };
  };

  const envFor = (): Env =>
    ({
      APP_URL: 'https://support.example.com',
      APP_ROLE: 'api',
      APP_MASTER_KEY: MASTER_KEY,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: 0,
      TRUST_PROXY: false,
      DATABASE_URL: `postgres://helpdock_app:${APP_ROLE_PASSWORD}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      DATABASE_MIGRATION_URL: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      REDIS_URL: redisContainer.getConnectionUrl(),
      S3_ENDPOINT: 'http://minio:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'helpdock',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_FORCE_PATH_STYLE: true,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      CLAMAV_PORT: 3310,
      ADMIN_DIST_DIR: 'apps/admin/dist',
      OUTBOUND_ALLOW_CIDRS: [],
    }) as Env;

  const call = async <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    who: Person,
    payload?: unknown,
  ): Promise<{ status: number; body: T }> => {
    const response = await app.inject({
      method,
      url: path,
      headers: {
        authorization: `Bearer ${who.token}`,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });
    return {
      status: response.statusCode,
      body: (response.body === '' ? undefined : response.json()) as T,
    };
  };

  const base = () => `/api/brands/${seeded.brandId}`;

  const create = (body: Record<string, unknown> = {}) =>
    call<ConnectionWithSecret & ErrorResponse>('POST', `${base()}/connections`, ada, {
      kind: 'custom',
      name: 'Booking system',
      baseUrl: 'https://api.example.com/helpdock',
      ...body,
    });

  const patch = (id: string, body: Record<string, unknown>) =>
    call<Connection & ErrorResponse>('PATCH', `${base()}/connections/${id}`, ada, body);

  const connected = async (body: Record<string, unknown> = {}): Promise<ConnectionWithSecret> => {
    const created = await create(body);
    expect(created.status).toBe(201);
    expect((await patch(created.body.id, { confirm: true })).status).toBe(200);
    return created.body;
  };

  const recordsOf = (ticketId: string, who = ada, query = '') =>
    call<CustomerRecords>('GET', `${base()}/tickets/${ticketId}/records${query}`, who);

  const row = async (id: string) =>
    withSystem(runtime.db, seeded.brandId, async (tx) => {
      const [found] = await tx
        .select()
        .from(externalConnections)
        .where(eq(externalConnections.id, id));
      return found;
    });

  const addPerson = async (db: Db, name: string): Promise<Person> => {
    const masterKey = decodeMasterKey(MASTER_KEY) as Buffer;
    const id = uuidv7();
    const email = `${name}-${id}@helpdock.test`;
    await db.insert(users).values({
      id,
      email,
      name,
      status: 'active',
      passwordHash: await new PasswordHasher(masterKey).hash(AGENT_PASSWORD),
    });
    return { id, email, token: '' };
  };

  const seed = async (db: Db): Promise<void> => {
    ada = { id: seeded.userId, email: seeded.email, token: '' };
    sam = await addPerson(db, 'sam');
    ola = await addPerson(db, 'ola');
    otherBrand = uuidv7();
    await db.insert(brands).values({ id: otherBrand, name: 'Globex', prefix: 'GLX' });
    await withSystem(db, seeded.brandId, async (tx) => {
      const created = await tx
        .insert(departments)
        .values([
          { brandId: seeded.brandId, name: 'Support' },
          { brandId: seeded.brandId, name: 'Billing' },
        ])
        .returning({ id: departments.id, name: departments.name });
      support = created.find((entry) => entry.name === 'Support')?.id ?? '';
      billing = created.find((entry) => entry.name === 'Billing')?.id ?? '';
      await tx.insert(userBrandRoles).values({
        userId: sam.id,
        brandId: seeded.brandId,
        role: 'agent',
        departmentIds: [support],
      });
    });
    await withSystem(db, otherBrand, (tx) =>
      tx
        .insert(userBrandRoles)
        .values({ userId: ola.id, brandId: otherBrand, role: 'admin', departmentIds: null }),
    );
    ada.token = await signInForTest(app, { email: seeded.email, password: seeded.password });
    sam.token = await signInForTest(app, { email: sam.email, password: AGENT_PASSWORD });
    ola.token = await signInForTest(app, { email: ola.email, password: AGENT_PASSWORD });

    const contact = await call<ContactDetail>('POST', `${base()}/contacts`, ada, {
      name: 'Sara',
      externalId: 'u_42',
      identities: [{ kind: 'email', value: EMAIL }],
    });
    expect(contact.status).toBe(201);
    contactId = contact.body.id;

    const ticketIn = async (departmentId: string) => {
      const ticket = await call<TicketDetail>('POST', `${base()}/tickets`, ada, {
        subject: 'Where is my order?',
        bodyHtml: '<p>Where is it?</p>',
        departmentId,
        contactId,
      });
      expect(ticket.status).toBe(201);
      return ticket.body.ticket.id;
    };
    supportTicket = await ticketIn(support);
    billingTicket = await ticketIn(billing);
  };

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
      new RedisContainer(REDIS_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
    ]);
    owner = createDb({ url: postgres.getConnectionUri(), max: 2 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));
    runtime = await createRuntime({
      env: envFor(),
      logger: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
    });
    app = await createApiApp({ runtime, connections: { transport: { fetch: system } } });
    redis = new Redis(redisContainer.getConnectionUrl());
    ignoreAuthEmailInThisSuite();
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });
    await seed(runtime.db);
  }, 300_000);

  beforeEach(async () => {
    asked.length = 0;
    reply = { status: 200, records: [order('2041')] };
    await redis?.flushdb();
    await withSystem(runtime.db, seeded.brandId, (tx) => tx.delete(externalConnections));
    // Sessions live in Redis too.
    ada.token = await signInForTest(app, { email: seeded.email, password: seeded.password });
    sam.token = await signInForTest(app, { email: sam.email, password: AGENT_PASSWORD });
    ola.token = await signInForTest(app, { email: ola.email, password: AGENT_PASSWORD });
  });

  afterAll(async () => {
    await redis?.quit();
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('setting one up', () => {
    it('shows the signing secret once and keeps it sealed, with an audit row', async () => {
      const created = await create();

      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ status: 'pending', showToAgents: true });
      expect(created.body.signingSecret).toMatch(/^whsec_/);
      const list = await call<ConnectionList>('GET', `${base()}/connections`, ada);
      expect(JSON.stringify(list.body)).not.toContain(created.body.signingSecret);
      expect((await row(created.body.id))?.secretEncrypted).toMatch(/^v1\./);
      const audits = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.select().from(auditLog).where(eq(auditLog.targetId, created.body.id)),
      );
      expect(audits.map((entry) => entry.action)).toEqual(['connection.created']);
      expect(JSON.stringify(audits)).not.toContain(created.body.signingSecret);
    });

    it.each([
      ['http', { baseUrl: 'http://api.example.com/x' }, 'connection-https-required'],
      ['a private address', { baseUrl: 'https://10.1.2.3/x' }, 'connection-destination-blocked'],
      ['a stranger’s department', { departmentIds: [uuidv7()] }, 'connection-department-unknown'],
    ])('refuses %s', async (_name, body, reason) => {
      const refused = await create(body);

      expect(refused.status).toBe(400);
      expect(refused.body.error.connections?.reason).toBe(reason);
    });

    it('refuses a password in the address', async () => {
      expect((await create({ baseUrl: 'https://u:p@api.example.com/x' })).status).toBe(400);
    });

    it('keeps a brand at five when many are added at once', async () => {
      const results = await Promise.all(Array.from({ length: 9 }, () => create()));

      expect(results.filter((result) => result.status === 201)).toHaveLength(5);
      expect(
        results.filter((result) => result.body.error?.connections?.reason === 'connection-limit'),
      ).toHaveLength(4);
    });

    it('is for the brand’s Admin alone', async () => {
      const { id } = await connected();
      const path = `${base()}/connections`;

      expect((await call('GET', path, sam)).status).toBe(403);
      expect((await call('DELETE', `${path}/${id}`, sam)).status).toBe(403);
      // Another brand's Admin neither reaches this brand nor its row by id.
      expect((await call('GET', path, ola)).status).toBe(403);
      const theirs = `/api/brands/${otherBrand}/connections/${id}`;
      expect((await call('DELETE', theirs, ola)).status).toBe(404);
      expect((await row(id))?.status).toBe('connected');
    });

    it('takes a new address only with the secret, and goes back to pending', async () => {
      const { id } = await connected();
      const baseUrl = 'https://new.example.com/helpdock';

      const refused = await patch(id, { baseUrl });
      expect(refused.body.error.connections?.reason).toBe('connection-secret-required');
      expect((await row(id))?.baseUrl).toBe('https://api.example.com/helpdock');

      const moved = await patch(id, { baseUrl, secret: 'x'.repeat(32), confirm: true });
      expect(moved.body).toMatchObject({ baseUrl, status: 'pending' });
    });

    it('tests an address the admin types, and leaves a pending one pending', async () => {
      const { id } = (await create()).body;

      const ok = await call<ConnectionTestResult>('POST', `${base()}/connections/${id}/test`, ada, {
        email: EMAIL,
      });
      expect(ok.body).toMatchObject({ outcome: 'ok', records: 1, code: null });
      expect((await row(id))?.status).toBe('pending');

      reply = { status: 401, records: [] };
      const refused = await call<ConnectionTestResult>(
        'POST',
        `${base()}/connections/${id}/test`,
        ada,
        { email: EMAIL },
      );
      expect(refused.body).toMatchObject({ outcome: 'error', code: 'auth_failed' });
      expect(await row(id)).toMatchObject({ status: 'pending', lastErrorCode: 'auth_failed' });
    });
  });

  describe('a slow answer', () => {
    it('does not put back the status the Admin changed while it was on its way', async () => {
      const { id } = (await create()).body;
      reply = { status: 401, records: [] };
      whileAsked = () => patch(id, { confirm: true });

      await call('POST', `${base()}/connections/${id}/test`, ada, { email: EMAIL });

      expect((await row(id))?.status).toBe('connected');
    });
  });

  describe('records on a ticket', () => {
    it('looks the requester up, signed, with no transaction open', async () => {
      const { id, signingSecret } = await connected();

      const { status, body } = await recordsOf(supportTicket, sam);

      expect(status).toBe(200);
      expect(body.customer.email).toEqual({ value: EMAIL, verified: false });
      expect(body.results).toEqual([
        expect.objectContaining({ connectionId: id, status: 'records' }),
      ]);
      expect(body.results[0]).toMatchObject({ records: [{ id: '2041', verified: false }] });
      const [request] = asked;
      expect(
        verifyRequestSignature({
          secret: signingSecret,
          header: request?.signature ?? '',
          body: request?.raw ?? '',
        }),
      ).toBe(true);
      expect(request?.idleTransactions).toBe(0);
      // The flag is off, so the external id is not sent.
      expect(Object.keys(request?.body.customer ?? {})).toEqual(['email']);
    });

    it('sends the external id, unproved, when the brand says it is its customer id', async () => {
      await connected({ externalIdIsCustomerId: true });

      await recordsOf(supportTicket);

      expect(asked[0]?.body.customer.externalId).toEqual({ value: 'u_42', verified: false });
    });

    it('drops a record the system says is somebody else’s', async () => {
      await connected();
      reply = { status: 200, records: [order('1', 'other@example.com')] };

      const { body } = await recordsOf(supportTicket);

      expect(body.results[0]?.status).toBe('empty');
    });

    it('looks a number up, and shows another address’s record as unproved', async () => {
      await connected();
      reply = { status: 200, records: [order('77', 'other@example.com')] };

      const { body } = await recordsOf(supportTicket, ada, '?number=%2377');

      expect(asked[0]?.body.recordNumber).toBe('#77');
      expect(body.results[0]).toMatchObject({ records: [{ id: '77', verified: false }] });
    });

    it('leaves out a connection that is pending, hidden from agents or for another department', async () => {
      await create();
      await connected({ showToAgents: false });
      await connected({ departmentIds: [billing] });

      expect((await recordsOf(supportTicket)).body.results).toEqual([]);
      expect((await recordsOf(billingTicket)).body.results).toHaveLength(1);
      expect(asked).toHaveLength(1);
    });

    it('does not let an agent of one department reach another’s ticket', async () => {
      await connected();

      expect((await recordsOf(billingTicket, sam)).status).toBe(404);
      expect(asked).toHaveLength(0);
    });

    it('gives the contact page only connections open to every department', async () => {
      const open = await connected();
      await connected({ departmentIds: [support] });

      const { body } = await call<CustomerRecords>(
        'GET',
        `${base()}/contacts/${contactId}/records`,
        sam,
      );

      expect(body.results.map((result) => result.connectionId)).toEqual([open.id]);
    });

    it('says a system is down, never that there are no records', async () => {
      const { id } = await connected();
      reply = { status: 500, records: [] };

      const { body } = await recordsOf(supportTicket);

      expect(body.results[0]).toMatchObject({ status: 'error', code: 'server_error' });
      expect((await row(id))?.status).toBe('connected');
      // A failure is not cached.
      await recordsOf(supportTicket);
      expect(asked).toHaveLength(2);
    });

    it('gives up on a slow system after five seconds', async () => {
      await connected();
      reply = 'silent';
      const started = Date.now();

      const { body } = await recordsOf(supportTicket);

      expect(body.results[0]).toMatchObject({ status: 'error', code: 'timeout' });
      expect(Date.now() - started).toBeLessThan(8000);
    });

    it('refuses a name that resolves to a private address at request time', async () => {
      await connected({ baseUrl: 'https://rebound.example.com/helpdock' });

      const { body } = await recordsOf(supportTicket);

      expect(body.results[0]).toMatchObject({ status: 'error', code: 'blocked_destination' });
    });

    it('marks a refused key as needing attention, and clears it when it works again', async () => {
      const { id } = await connected();
      reply = { status: 401, records: [] };
      await recordsOf(supportTicket);
      expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });

      reply = { status: 200, records: [] };
      await recordsOf(supportTicket);
      expect(await row(id)).toMatchObject({ status: 'connected', lastErrorCode: null });
    });

    it('caches for two minutes, sealed, and forgets on delete', async () => {
      const { id } = await connected();

      await recordsOf(supportTicket);
      const again = await recordsOf(supportTicket);

      expect(asked).toHaveLength(1);
      expect(again.body.results[0]).toMatchObject({ records: [{ id: '2041' }] });
      const keys = await redis.keys('conn:records:*');
      expect(keys).toHaveLength(1);
      expect(keys[0]).not.toContain('sara');
      expect(await redis.get(keys[0] ?? '')).not.toContain('Aramex');
      expect(await redis.ttl(keys[0] ?? '')).toBeLessThanOrEqual(120);

      expect((await call('DELETE', `${base()}/connections/${id}`, ada)).status).toBe(204);
      expect(await redis.keys('conn:*')).toEqual([]);
    });

    it('stops asking a system after sixty uncached look-ups in a minute', async () => {
      await connected();

      for (let number = 0; number < 60; number += 1) {
        await recordsOf(supportTicket, ada, `?number=${String(number)}`);
      }
      const over = await recordsOf(supportTicket, ada, '?number=60');

      expect(over.body.results[0]).toMatchObject({ status: 'error', code: 'rate_limited' });
      expect(asked).toHaveLength(60);
    });
  });
});
