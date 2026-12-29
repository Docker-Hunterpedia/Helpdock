import {
  createKeyring,
  decodeMasterKey,
  decryptSecret,
  type Env,
  encryptSecret,
} from '@helpdock/config';
import {
  ConnectionError,
  type ConnectionFetch,
  type CredentialStore,
  type Credentials,
  type Rotate,
} from '@helpdock/connections';
import {
  auditLog,
  brands,
  contactIdentities,
  contacts,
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
import {
  API_SCOPES,
  type ApiKeyCreated,
  type Connection,
  type ConnectionList,
  type ConnectionTestResult,
  type ConnectionWithSecret,
  type ContactDetail,
  type CustomerRecords,
  type ErrorResponse,
  type TicketDetail,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../auth/password.js';
import { RateLimiter } from '../auth/rate-limit.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { ignoreAuthEmailInThisSuite, signInForTest } from '../testing/staff-sign-in.js';
import { ConnectionsRepository } from './connections.repository.js';
import { createCredentialStore } from './credential-store.js';
import { ConnectionLookupService } from './lookup.service.js';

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
  let vic: Person;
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
    vic = await addPerson(db, 'vic');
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
      await tx.insert(userBrandRoles).values({
        userId: vic.id,
        brandId: seeded.brandId,
        role: 'viewer',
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
    vic.token = await signInForTest(app, { email: vic.email, password: AGENT_PASSWORD });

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
    vic.token = await signInForTest(app, { email: vic.email, password: AGENT_PASSWORD });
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

    it('audits the new values of an update, never the secret', async () => {
      const { id } = await connected();

      await patch(id, { showToAgents: false, departmentIds: [billing], secret: 's'.repeat(32) });

      const [update] = (await auditsOf(id)).slice(-1);
      expect(update?.meta).toMatchObject({ showToAgents: false, departmentIds: [billing] });
      expect(JSON.stringify(update?.meta)).not.toContain('sss');
    });

    it('refuses a token in the address', async () => {
      expect((await create({ baseUrl: 'https://api.example.com/x?key=abc' })).status).toBe(400);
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
        kind: 'email',
        value: EMAIL,
      });
      expect(ok.body).toMatchObject({ outcome: 'ok', records: 1, code: null });
      expect((await row(id))?.status).toBe('pending');

      reply = { status: 401, records: [] };
      const refused = await call<ConnectionTestResult>(
        'POST',
        `${base()}/connections/${id}/test`,
        ada,
        { kind: 'email', value: EMAIL },
      );
      expect(refused.body).toMatchObject({ outcome: 'error', code: 'auth_failed' });
      expect(await row(id)).toMatchObject({ status: 'pending', lastErrorCode: 'auth_failed' });
    });
  });

  const newContact = async (name: string, email: string) => {
    const contact = await call<ContactDetail>('POST', `${base()}/contacts`, ada, {
      name,
      identities: [{ kind: 'email', value: email }],
    });
    expect(contact.status).toBe(201);
    const ticket = await call<TicketDetail>('POST', `${base()}/tickets`, ada, {
      subject: 'Hello',
      bodyHtml: '<p>Hello</p>',
      departmentId: support,
      contactId: contact.body.id,
    });
    expect(ticket.status).toBe(201);
    return { contactId: contact.body.id, ticketId: ticket.body.ticket.id };
  };

  const auditsOf = (connectionId: string) =>
    withSystem(runtime.db, seeded.brandId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.targetId, connectionId)),
    );

  describe('looking a number up', () => {
    const stranger = { status: 200, records: [order('77', 'other@example.com')] };

    it('takes the write permission, so a Viewer reads the customer’s own records only', async () => {
      await connected();

      expect((await recordsOf(supportTicket, vic)).status).toBe(200);
      expect((await recordsOf(supportTicket, vic, '?number=77')).status).toBe(403);
      expect(
        (await call('GET', `${base()}/contacts/${contactId}/records?number=77`, vic)).status,
      ).toBe(403);
      expect(asked).toHaveLength(1);
    });

    it('audits who opened a record that is not the customer’s, from the cache too', async () => {
      const { id } = await connected();
      reply = stranger;

      await recordsOf(supportTicket, sam, '?number=77');
      const { body } = await recordsOf(supportTicket, sam, '?number=77');

      expect(body.results[0]).toMatchObject({ records: [{ matched: false, verified: false }] });
      const audits = (await auditsOf(id)).filter(
        (entry) => entry.action === 'connection.unmatched_record_viewed',
      );
      expect(audits).toHaveLength(2);
      expect(audits[0]).toMatchObject({
        actorId: sam.id,
        meta: { recordNumber: '77', ticketId: supportTicket },
      });
    });

    it('audits nothing for the customer’s own record', async () => {
      const { id } = await connected();

      await recordsOf(supportTicket, sam, '?number=2041');

      expect((await auditsOf(id)).map((entry) => entry.action)).not.toContain(
        'connection.unmatched_record_viewed',
      );
    });

    it('allows one person twenty a minute', async () => {
      await connected();

      for (let number = 0; number < 20; number += 1) {
        expect((await recordsOf(supportTicket, sam, `?number=${String(number)}`)).status).toBe(200);
      }

      expect((await recordsOf(supportTicket, sam, '?number=20')).status).toBe(429);
      expect((await recordsOf(supportTicket, ada, '?number=20')).status).toBe(200);
      expect((await recordsOf(supportTicket, sam)).status).toBe(200);
    });
  });

  describe('who the customer is', () => {
    it('looks an anonymised contact up by nothing, and refuses a number', async () => {
      await connected();
      const erased = await newContact('Erased', 'erased@example.com');
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(contacts)
          .set({ anonymisedAt: new Date() })
          .where(eq(contacts.id, erased.contactId)),
      );

      const plain = await recordsOf(erased.ticketId);
      expect(plain.body.customer).toEqual({});
      expect(plain.body.results[0]).toMatchObject({ status: 'error', code: 'no_identifier' });

      for (const path of [`tickets/${erased.ticketId}`, `contacts/${erased.contactId}`]) {
        const refused = await call<ErrorResponse>(
          'GET',
          `${base()}/${path}/records?number=77`,
          ada,
        );
        expect(refused.body.error.connections?.reason).toBe('connection-contact-anonymised');
      }
      expect(asked).toHaveLength(0);
    });

    it('prefers a proven address over a newer unproved one, and says so', async () => {
      await connected();
      const two = await newContact('Two', 'newer@example.com');
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.insert(contactIdentities).values({
          brandId: seeded.brandId,
          contactId: two.contactId,
          kind: 'email',
          value: 'proven@example.com',
          verified: true,
          source: 'agent',
          createdAt: new Date('2020-01-01T00:00:00Z'),
        }),
      );
      reply = { status: 200, records: [order('5', 'proven@example.com')] };

      const { body } = await recordsOf(two.ticketId);

      expect(body.customer.email).toEqual({ value: 'proven@example.com', verified: true });
      expect(body.results[0]).toMatchObject({ records: [{ matched: true, verified: true }] });
    });

    it('gives another brand’s Admin nothing for this brand’s ticket or contact', async () => {
      await connected();
      const theirs = `/api/brands/${otherBrand}`;

      expect((await call('GET', `${theirs}/tickets/${supportTicket}/records`, ola)).status).toBe(
        404,
      );
      expect((await call('GET', `${theirs}/contacts/${contactId}/records`, ola)).status).toBe(404);
      expect(asked).toHaveLength(0);
    });

    it('refuses an API key with every scope on each of these routes', async () => {
      const { id } = await connected();
      const key = await call<ApiKeyCreated>('POST', `${base()}/api-keys`, ada, {
        name: 'All scopes',
        scopes: API_SCOPES,
      });
      expect(key.status).toBe(201);
      const holder: Person = { id: '', email: '', token: key.body.key };

      for (const [method, path] of [
        ['GET', 'connections'],
        ['POST', 'connections'],
        ['PATCH', `connections/${id}`],
        ['DELETE', `connections/${id}`],
        ['POST', `connections/${id}/test`],
        ['GET', `tickets/${supportTicket}/records`],
        ['GET', `contacts/${contactId}/records`],
      ] as const) {
        const body = method === 'POST' || method === 'PATCH' ? {} : undefined;
        expect((await call(method, `${base()}/${path}`, holder, body)).status, path).toBe(403);
      }
      expect(asked).toHaveLength(0);
    });
  });

  describe('rotating credentials', () => {
    const keyring = () => createKeyring(envFor());
    let rotations: number;
    /** What the vendor does with the next refresh. */
    let vendor: () => Promise<void>;

    /** A connector whose token `token-1` has lapsed and must be refreshed before it is used. */
    const rotating = (credentials: CredentialStore, seen: string[]) => ({
      searchesBy: ['email'] as const,
      attributesRecords: true,
      find: async () => {
        const rotate: Rotate = async (): Promise<Credentials> => {
          rotations += 1;
          await vendor();
          return { secret: 'token-2', expiresAt: new Date('2030-01-01T00:00:00Z') };
        };
        let current = await credentials.read();
        if (current.secret === 'token-1') {
          current = await credentials.refresh(current, rotate);
        }
        seen.push(current.secret);
        return { records: [] };
      },
    });

    const service = (seen: string[], timeoutMs?: number) =>
      new ConnectionLookupService({
        redis,
        keyring: keyring(),
        limiter: new RateLimiter(redis),
        log: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
        credentials: (brandId, connection) =>
          createCredentialStore({
            db: runtime.db,
            keyring: keyring(),
            repository: new ConnectionsRepository(),
            brandId,
            connection,
          }),
        createConnector: (_kind, { credentials }) => rotating(credentials, seen),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });

    const lapsed = async () => {
      const { id } = await connected();
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ secretEncrypted: encryptSecret('token-1', keyring()) })
          .where(eq(externalConnections.id, id)),
      );
      const found = await row(id);
      if (found === undefined) {
        throw new Error('no row');
      }
      return found;
    };

    const stored = async (id: string) =>
      decryptSecret((await row(id))?.secretEncrypted ?? '', keyring());

    const lookUp = (
      lookups: ConnectionLookupService,
      connection: Awaited<ReturnType<typeof lapsed>>,
      address = EMAIL,
    ) =>
      lookups.lookUp(seeded.brandId, [connection], {
        purpose: 'agent',
        customer: { email: { value: address, verified: true } },
        recordNumber: null,
        limit: 20,
      });

    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    beforeEach(() => {
      rotations = 0;
      vendor = () => pause(300);
    });

    it('refreshes once for two look-ups at the same time, and gives both the new token', async () => {
      const connection = await lapsed();
      const seen: string[] = [];
      const lookups = service(seen);

      const results = await Promise.all([
        lookUp(lookups, connection),
        lookUp(lookups, connection, 'other@example.com'),
      ]);

      expect(results.map(([result]) => result?.outcome.status)).toEqual(['empty', 'empty']);
      expect(rotations).toBe(1);
      expect(seen).toEqual(['token-2', 'token-2']);
      expect(await stored(connection.id)).toBe('token-2');
      expect(await row(connection.id)).toMatchObject({
        refreshClaim: null,
        configVersion: connection.configVersion,
      });
    });

    it('stores the new token when the look-up that asked for it gave up', async () => {
      const connection = await lapsed();

      const [result] = await lookUp(service([], 50), connection);

      expect(result?.outcome).toEqual({ status: 'error', code: 'timeout' });
      await expect.poll(() => stored(connection.id)).toBe('token-2');
      expect((await row(connection.id))?.refreshClaim).toBeNull();
    });

    it('drops a late token when the Admin replaced the secret meanwhile', async () => {
      const connection = await lapsed();
      const replaced = 'r'.repeat(32);
      vendor = async () => {
        await patch(connection.id, { secret: replaced });
      };

      await lookUp(service([]), connection);

      expect(await stored(connection.id)).toBe(replaced);
    });

    it('asks for the connection again when the vendor refuses, and recovers after', async () => {
      const connection = await lapsed();
      vendor = async () => {
        await pause(300);
        throw new ConnectionError('auth_failed');
      };
      const lookups = service([]);

      const results = await Promise.all([
        lookUp(lookups, connection),
        lookUp(lookups, connection, 'other@example.com'),
      ]);

      expect(results.map(([result]) => result?.outcome)).toEqual([
        { status: 'error', code: 'auth_failed' },
        { status: 'error', code: 'auth_failed' },
      ]);
      expect(rotations).toBe(1);
      expect(await row(connection.id)).toMatchObject({
        status: 'needs_auth',
        lastErrorCode: 'auth_failed',
        refreshClaim: null,
      });
    });

    it('lets a status be cleared after a refresh, which is not an Admin’s change', async () => {
      const connection = await lapsed();
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ status: 'needs_auth' })
          .where(eq(externalConnections.id, connection.id)),
      );
      vendor = () => Promise.resolve();
      await lookUp(service([]), connection);

      await withSystem(runtime.db, seeded.brandId, (tx) =>
        new ConnectionsRepository().recordOutcome(tx, connection, {
          status: 'connected',
          lastErrorCode: null,
        }),
      );

      expect((await row(connection.id))?.status).toBe('connected');
    });
  });

  describe('a slow answer', () => {
    it('does not put back the status the Admin changed while it was on its way', async () => {
      const { id } = (await create()).body;
      reply = { status: 401, records: [] };
      whileAsked = () => patch(id, { confirm: true });

      await call('POST', `${base()}/connections/${id}/test`, ada, { kind: 'email', value: EMAIL });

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
  });
});
