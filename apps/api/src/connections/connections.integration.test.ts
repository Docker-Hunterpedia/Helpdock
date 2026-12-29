import { createHmac } from 'node:crypto';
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
  type ConnectionApprovalLink,
  type ConnectionApprovalState,
  type ConnectionCreated,
  type ConnectionList,
  type ConnectionShop,
  type ConnectionTestResult,
  type ContactDetail,
  type CustomerRecords,
  type ErrorResponse,
  type SallaAddress,
  type SallaState,
  type TicketDetail,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { Job } from 'bullmq';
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
import { createConnectionRenewalProcessor } from './renewal.job.js';
import { WooCommerceApprovals } from './woocommerce-approvals.js';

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
  /** Every line the api logged, at every level. */
  const logLines: string[] = [];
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

  const SHOP_HOST = 'shop.example.com';
  const KEY = (fill: string) => ({ key: `ck_${fill.repeat(40)}`, secret: `cs_${fill.repeat(40)}` });
  const shopKey = KEY('a');
  /** Every request the stand-in shop got, and the keys it knows. */
  const shopAsked: { url: URL; authorization: string }[] = [];
  let shopKeys = new Set<string>();
  const basic = ({ key, secret }: { key: string; secret: string }) =>
    `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`;

  const shop: ConnectionFetch = async (href, init) => {
    const url = new URL(href);
    const authorization = init.headers?.authorization ?? '';
    shopAsked.push({ url, authorization });
    const json = (body: unknown, status = 200) => ({
      status,
      headers: {},
      body: Buffer.from(JSON.stringify(body)),
      url: href,
      redirects: [],
    });
    if (url.pathname === '/wp-json/') {
      return json({ name: 'Sara&#039;s Shop' });
    }
    if (!shopKeys.has(authorization)) {
      return json({ code: 'woocommerce_rest_cannot_view' }, 401);
    }
    if (url.pathname.endsWith('/customers')) {
      return json([]);
    }
    if (url.pathname.endsWith('/statuses')) {
      return json([{ slug: 'processing', name: 'Processing' }]);
    }
    return json([
      {
        id: 7,
        number: '7',
        status: 'processing',
        date_created_gmt: '2026-12-21T09:30:00',
        customer_id: 0,
        billing: { email: EMAIL },
        currency: 'USD',
        total: '49.00',
        line_items: [{ name: 'Mug', quantity: 1 }],
      },
    ]);
  };

  const SHOPIFY_HOST = 'acme.myshopify.com';
  const APP = { clientId: 'client-id-0123456789', clientSecret: 'shpss_0123456789abcdef' };
  /** The stand-in Shopify: what it grants, and every request it got. */
  let granted = 'read_customers,read_orders';
  let refusing = false;
  let tokens: string[] = [];
  const shopifyAsked: { path: string; body: string; token: string }[] = [];

  const shopify: ConnectionFetch = async (href, init) => {
    const { pathname } = new URL(href);
    const token = init.headers?.['x-shopify-access-token'] ?? '';
    shopifyAsked.push({ path: pathname, body: String(init.body), token });
    const json = (body: unknown, status = 200) => ({
      status,
      headers: {},
      body: Buffer.from(JSON.stringify(body)),
      url: href,
      redirects: [],
    });
    if (pathname === '/admin/oauth/access_token') {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (
        refusing ||
        new URLSearchParams(String(init.body)).get('client_secret') !== APP.clientSecret
      ) {
        return json({ error: 'invalid_request' }, 400);
      }
      tokens.push(`shpat_token-${tokens.length + 1}`);
      return json({ access_token: tokens.at(-1), scope: granted, expires_in: 86_399 });
    }
    if (!tokens.includes(token)) {
      return json({}, 401);
    }
    const operation = (JSON.parse(String(init.body)) as { query: string }).query.split(/[\s(]+/)[1];
    if (operation === 'Customer') {
      return json({ data: { customerByIdentifier: null } });
    }
    if (operation === 'Check') {
      return json({ data: { shop: { name: 'Acme Outlet' } } });
    }
    if (operation === 'Orders') {
      return json({
        data: { orders: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      });
    }
    return json({ data: { nodes: [] } });
  };

  const ZID = {
    clientId: '42',
    clientSecret: 'zid-client-secret-value',
    authorizationToken: 'zid-authorization-1',
    managerToken: 'zid-manager-1',
    refreshToken: 'zid-refresh-1',
  };
  /** The stand-in Zid: the one refresh token it takes, and every request it got. */
  let zidRefreshToken = ZID.refreshToken;
  let zidManagerToken = ZID.managerToken;
  let zidScopeMissing = false;
  const zidAsked: { url: URL; body: string }[] = [];

  const zid: ConnectionFetch = async (href, init) => {
    const url = new URL(href);
    zidAsked.push({ url, body: String(init.body ?? '') });
    const json = (body: unknown, status = 200) => ({
      status,
      headers: {},
      body: Buffer.from(JSON.stringify(body)),
      url: href,
      redirects: [],
    });
    if (url.hostname === 'oauth.zid.sa') {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const form = new URLSearchParams(String(init.body));
      // A refresh token works once.
      if (form.get('refresh_token') !== zidRefreshToken) {
        return json(
          { status: 'error', message: { description: 'The refresh token is invalid.' } },
          400,
        );
      }
      const next = Number(zidRefreshToken.split('-').at(-1)) + 1;
      zidRefreshToken = `zid-refresh-${next}`;
      zidManagerToken = `zid-manager-${next}`;
      return json({
        authorization: `zid-authorization-${next}`,
        access_token: zidManagerToken,
        refresh_token: zidRefreshToken,
      });
    }
    const refused = (description: string) =>
      json({ status: 'error', message: { code: null, description } }, 401);
    if (init.headers?.['x-manager-token'] !== zidManagerToken) {
      return refused('Login session expired. Please login again.');
    }
    if (zidScopeMissing) {
      return refused('Invalid scope(s) provided.');
    }
    return url.pathname.endsWith('/account/store')
      ? json({ store: { title: 'Acme Perfumes' } })
      : json({ orders: [] });
  };

  const SALLA_APP = {
    clientId: 'salla-client-id-1',
    clientSecret: 'salla-client-secret-value',
    webhookSecret: 'salla-webhook-secret-value',
  };
  const MERCHANT = 4242;
  /** The stand-in Salla: the tokens it takes now, and every request it got. */
  let sallaAccess = 'salla-access-1';
  let sallaRefresh = 'salla-refresh-1';
  let sallaRefreshLost = false;
  const sallaAsked: { url: URL; body: string }[] = [];

  const salla: ConnectionFetch = async (href, init) => {
    const url = new URL(href);
    sallaAsked.push({ url, body: String(init.body ?? '') });
    const json = (body: unknown, status = 200) => ({
      status,
      headers: {},
      body: Buffer.from(JSON.stringify(body)),
      url: href,
      redirects: [],
    });
    if (url.pathname === '/oauth2/token') {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const form = new URLSearchParams(String(init.body));
      // A refresh token works once.
      if (form.get('refresh_token') !== sallaRefresh) {
        return json({ error: 'invalid_grant' }, 400);
      }
      const next = Number(sallaRefresh.split('-').at(-1)) + 1;
      sallaAccess = `salla-access-${next}`;
      sallaRefresh = `salla-refresh-${next}`;
      if (sallaRefreshLost) {
        return json({}, 500);
      }
      return json({
        access_token: sallaAccess,
        refresh_token: sallaRefresh,
        expires_in: 1_209_600,
        scope: 'orders.read customers.read offline_access',
        token_type: 'bearer',
      });
    }
    if (init.headers?.authorization !== `Bearer ${sallaAccess}`) {
      return json({ status: 401, success: false, error: { message: 'Unauthorized' } }, 401);
    }
    if (url.pathname === '/oauth2/user/info') {
      return json({ data: { merchant: { id: MERCHANT, name: 'Acme Dates' } } });
    }
    return json({ status: 200, success: true, data: [] });
  };

  const system: ConnectionFetch = async (url, init, policy) => {
    if (['api.salla.dev', 'accounts.salla.sa'].includes(new URL(url).hostname)) {
      return salla(url, init, policy);
    }
    if (['api.zid.sa', 'oauth.zid.sa'].includes(new URL(url).hostname)) {
      return zid(url, init, policy);
    }
    if (new URL(url).hostname === SHOPIFY_HOST) {
      return shopify(url, init, policy);
    }
    if (new URL(url).hostname === SHOP_HOST) {
      return shop(url, init, policy);
    }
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
    call<ConnectionCreated & ErrorResponse>('POST', `${base()}/connections`, ada, {
      kind: 'custom',
      name: 'Booking system',
      baseUrl: 'https://api.example.com/helpdock',
      ...body,
    });

  const patch = (id: string, body: Record<string, unknown>) =>
    call<Connection & ErrorResponse>('PATCH', `${base()}/connections/${id}`, ada, body);

  const connected = async (body: Record<string, unknown> = {}): Promise<ConnectionCreated> => {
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
      logger: createLogger({
        env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
        level: 'trace',
        destination: { write: (line: string) => void logLines.push(line) },
      }),
    });
    app = await createApiApp({ runtime, connections: { transport: { fetch: system } } });
    redis = new Redis(redisContainer.getConnectionUrl());
    ignoreAuthEmailInThisSuite();
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });
    await seed(runtime.db);
  }, 300_000);

  beforeEach(async () => {
    asked.length = 0;
    shopAsked.length = 0;
    shopifyAsked.length = 0;
    zidAsked.length = 0;
    zidRefreshToken = ZID.refreshToken;
    zidManagerToken = ZID.managerToken;
    zidScopeMissing = false;
    sallaAsked.length = 0;
    sallaAccess = 'salla-access-1';
    sallaRefresh = 'salla-refresh-1';
    sallaRefreshLost = false;
    granted = 'read_customers,read_orders';
    refusing = false;
    tokens = [];
    shopKeys = new Set([basic(shopKey)]);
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

    it('does not rotate for a holder of the tokens from before a refusal', async () => {
      const connection = { ...(await lapsed()), kind: 'salla' };
      const storeOf = () =>
        createCredentialStore({
          db: runtime.db,
          keyring: keyring(),
          repository: new ConnectionsRepository(),
          brandId: seeded.brandId,
          connection,
        });
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ kind: 'salla' })
          .where(eq(externalConnections.id, connection.id)),
      );
      const held = await storeOf().read();
      const refused: Rotate = async () => {
        throw new ConnectionError('auth_failed');
      };
      await expect(storeOf().refresh(held, refused)).rejects.toThrow();

      const late: Rotate = async () => {
        rotations += 1;
        return { secret: 'token-3', expiresAt: null };
      };
      await expect(storeOf().refresh(held, late)).rejects.toMatchObject({ code: 'auth_failed' });
      expect(rotations).toBe(0);
    });

    it('never reuses a Salla token whose holder vanished without giving up the lease', async () => {
      const connection = await lapsed();
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({
            kind: 'salla',
            refreshClaim: uuidv7(),
            refreshClaimedUntil: new Date(Date.now() - 1000),
          })
          .where(eq(externalConnections.id, connection.id)),
      );
      const store = createCredentialStore({
        db: runtime.db,
        keyring: keyring(),
        repository: new ConnectionsRepository(),
        brandId: seeded.brandId,
        connection: { ...connection, kind: 'salla' },
      });
      const rotate: Rotate = async () => {
        rotations += 1;
        return { secret: 'token-2', expiresAt: null };
      };

      await expect(store.refresh(await store.read(), rotate)).rejects.toMatchObject({
        code: 'auth_failed',
      });

      expect(rotations).toBe(0);
      expect(await row(connection.id)).toMatchObject({ status: 'needs_auth', refreshClaim: null });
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
          secret: signingSecret ?? '',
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

    it('shows each system’s own records under its name, and one failing hides none', async () => {
      const own = await connected({ name: 'Booking system' });
      const shop = await call<ConnectionCreated>('POST', `${base()}/connections`, ada, {
        kind: 'woocommerce',
        baseUrl: `https://${SHOP_HOST}`,
        consumerKey: shopKey.key,
        consumerSecret: shopKey.secret,
      });
      const read = await call<ConnectionShop>(
        'POST',
        `${base()}/connections/${shop.body.id}/shop`,
        ada,
      );
      const revision = read.body.outcome === 'ok' ? read.body.revision : -1;
      expect(
        (await patch(shop.body.id, { confirm: true, revision, name: 'Main shop' })).status,
      ).toBe(200);
      const resultsByName = async () =>
        Object.fromEntries(
          (await recordsOf(supportTicket, sam)).body.results.map((result) => [result.name, result]),
        );
      const ownResult = {
        connectionId: own.id,
        kind: 'custom',
        status: 'records',
        records: [{ title: '#2041' }],
      };

      const both = await resultsByName();

      expect(both).toMatchObject({
        'Booking system': ownResult,
        'Main shop': {
          connectionId: shop.body.id,
          kind: 'woocommerce',
          status: 'records',
          records: [{ title: '#7' }],
        },
      });
      expect(both['Booking system']).toHaveProperty('records.length', 1);
      expect(both['Main shop']).toHaveProperty('records.length', 1);

      // The shop stops taking its key, with nothing left in the cache.
      shopKeys = new Set();
      await redis.del(...(await redis.keys('conn:*')));

      expect(await resultsByName()).toMatchObject({
        'Booking system': ownResult,
        'Main shop': { kind: 'woocommerce', status: 'error', code: 'auth_failed' },
      });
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

  describe('a WooCommerce shop', () => {
    const connections = () => `${base()}/connections`;

    const addShop = async (body: Record<string, unknown> = {}) => {
      const created = await call<ConnectionCreated & ErrorResponse>('POST', connections(), ada, {
        kind: 'woocommerce',
        baseUrl: `https://${SHOP_HOST}`,
        ...body,
      });
      expect(created.status).toBe(201);
      return created.body;
    };

    const stateIn = (approvalUrl: string): string => {
      const callback = new URL(approvalUrl).searchParams.get('callback_url') ?? '';
      return new URL(callback).searchParams.get('state') ?? '';
    };

    /** What the shop posts after its owner pressed Approve. */
    const post = async (
      state: string,
      connectionId: string,
      {
        keys = shopKey,
        permissions = 'read',
        ip = '203.0.113.9',
        extra = {},
      }: {
        keys?: { key: string; secret: string };
        permissions?: string;
        ip?: string;
        extra?: Record<string, unknown>;
      } = {},
    ) => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/connections/woocommerce/callback?state=${state}`,
        remoteAddress: ip,
        headers: { 'content-type': 'application/json;charset=UTF-8' },
        payload: JSON.stringify({
          key_id: 4,
          user_id: connectionId,
          consumer_key: keys.key,
          consumer_secret: keys.secret,
          key_permissions: permissions,
          ...extra,
        }),
      });
      return { status: response.statusCode, body: response.json() as ErrorResponse };
    };

    const readShop = (id: string) =>
      call<ConnectionShop>('POST', `${connections()}/${id}/shop`, ada);
    const approvalOf = async (id: string) =>
      (await call<ConnectionApprovalState>('GET', `${connections()}/${id}/approval`, ada)).body
        .state;
    const newApproval = async (id: string) =>
      (await call<ConnectionApprovalLink>('POST', `${connections()}/${id}/approval`, ada)).body;
    const secretOf = async (id: string) => {
      const sealed = (await row(id))?.secretEncrypted;
      return sealed == null ? sealed : decryptSecret(sealed, createKeyring(envFor()));
    };
    const revisionOf = async (id: string): Promise<number> => {
      const shown = await readShop(id);
      expect(shown.body.outcome).toBe('ok');
      return shown.body.outcome === 'ok' ? shown.body.revision : -1;
    };
    const waitingShop = async () => {
      const created = await addShop();
      const approval = created.approval as ConnectionApprovalLink;
      return { id: created.id, state: stateIn(approval.url), approval };
    };

    it('answers a new shop with the address to approve read access at, in its subfolder', async () => {
      const created = await addShop({ baseUrl: `https://${SHOP_HOST}/store/` });

      expect(created).toMatchObject({ status: 'pending', name: SHOP_HOST, useInAutoReply: false });
      expect(created.signingSecret).toBeUndefined();
      const url = new URL(created.approval?.url ?? '');
      expect(url.origin + url.pathname).toBe(`https://${SHOP_HOST}/store/wc-auth/v1/authorize`);
      expect(url.searchParams.get('scope')).toBe('read');
      expect(url.searchParams.get('user_id')).toBe(created.id);
      // Only the callback's address carries the state: `return_url` reaches a browser.
      const state = stateIn(url.href);
      expect(state).toMatch(/^[0-9a-f]{64}$/);
      expect(url.searchParams.get('return_url')).not.toContain(state);
      const keys = await redis.keys('conn:woo:*');
      expect(keys.join()).not.toContain(state);
      for (const key of keys) {
        expect(await redis.get(key)).not.toContain(state);
        expect(await redis.ttl(key)).toBeGreaterThan(14 * 60);
        expect(await redis.ttl(key)).toBeLessThanOrEqual(15 * 60);
      }
      expect(await approvalOf(created.id)).toBe('waiting');
    });

    it('stores the key the shop posts, looks nothing up and leaves the connection pending', async () => {
      const { id, state } = await waitingShop();

      expect((await post(state, id)).status).toBe(200);

      expect(await secretOf(id)).toBe(`${shopKey.key}:${shopKey.secret}`);
      expect((await row(id))?.status).toBe('pending');
      expect(await approvalOf(id)).toBe('received');
      expect(shopAsked).toEqual([]);
      const audits = await auditsOf(id);
      expect(audits.map((entry) => entry.action).sort()).toEqual([
        'connection.created',
        'connection.keys_received',
      ]);
      expect(JSON.stringify(audits)).not.toContain(shopKey.secret);
    });

    it('refuses a reused, an unknown and an expired state with one same answer', async () => {
      const used = await waitingShop();
      await post(used.state, used.id);
      const late = await waitingShop();
      for (const key of await redis.keys('conn:woo:*')) {
        await redis.pexpire(key, 1);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));

      const answers = await Promise.all([
        post(used.state, used.id, { keys: KEY('b') }),
        post('f'.repeat(64), used.id),
        post(late.state, late.id),
        post('not-a-state', used.id),
      ]);

      expect(answers.map((answer) => answer.status)).toEqual([400, 400, 400, 400]);
      expect(new Set(answers.map((answer) => answer.body.error.message)).size).toBe(1);
      expect(await secretOf(used.id)).toBe(`${shopKey.key}:${shopKey.secret}`);
      expect(await secretOf(late.id)).toBeNull();
      // Redis forgot the late approval, so the admin is asked to start again.
      expect(await approvalOf(late.id)).toBe('expired');
    });

    it.each([
      ['a key that can also write', { permissions: 'read_write' }],
      ['a key that can only write', { permissions: 'write' }],
      ['a field the shop does not send', { extra: { note: 'x' } }],
      ['a key of another shape', { keys: { key: 'ck_1', secret: 'cs_1' } }],
    ])('refuses %s, and spends the state', async (_name, options) => {
      const { id, state } = await waitingShop();

      expect((await post(state, id, options)).status).toBe(400);
      expect((await post(state, id)).status).toBe(400);
      expect(await secretOf(id)).toBeNull();
    });

    it('binds a state to its own connection and brand', async () => {
      const first = await waitingShop();
      const theirs = `/api/brands/${otherBrand}/connections`;
      const second = await call<ConnectionCreated>('POST', theirs, ola, {
        kind: 'woocommerce',
        baseUrl: `https://${SHOP_HOST}`,
      });
      const state = stateIn(second.body.approval?.url ?? '');

      // The other brand's state names this brand's connection: refused.
      expect((await post(state, first.id)).status).toBe(400);
      expect(await secretOf(first.id)).toBeNull();
      // And neither brand's Admin reaches the other's approval or shop.
      expect((await call('GET', `${connections()}/${first.id}/approval`, ola)).status).toBe(403);
      expect((await call('POST', `${theirs}/${first.id}/shop`, ola)).status).toBe(404);
      expect((await call('POST', `${theirs}/${first.id}/approval`, ola)).status).toBe(404);
    });

    it.each(['deleting', 'deleted'] as const)(
      'refuses a callback for a brand that is %s',
      async (status) => {
        const { id, state } = await waitingShop();
        await runtime.db.update(brands).set({ status }).where(eq(brands.id, seeded.brandId));
        try {
          expect((await post(state, id)).status).toBe(400);
        } finally {
          await runtime.db
            .update(brands)
            .set({ status: 'active' })
            .where(eq(brands.id, seeded.brandId));
        }
        expect(await secretOf(id)).toBeNull();
      },
    );

    it('takes one of two callbacks that arrive at once', async () => {
      const { id, state } = await waitingShop();

      const answers = await Promise.all([
        post(state, id, { keys: KEY('b') }),
        post(state, id, { keys: KEY('c') }),
      ]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
      const winner = answers[0]?.status === 200 ? KEY('b') : KEY('c');
      expect(await secretOf(id)).toBe(`${winner.key}:${winner.secret}`);
      expect(
        (await auditsOf(id)).filter((a) => a.action === 'connection.keys_received'),
      ).toHaveLength(1);
    });

    it('ends the earlier approval when another is asked for', async () => {
      const { id, state } = await waitingShop();
      const next = stateIn((await newApproval(id)).url);

      expect((await post(state, id)).status).toBe(400);
      expect((await post(next, id)).status).toBe(200);
    });

    it('limits one address’s callbacks, and takes only a small body', async () => {
      const answers: number[] = [];
      for (let i = 0; i < 21; i += 1) {
        answers.push((await post('e'.repeat(64), uuidv7(), { ip: '198.51.100.7' })).status);
      }
      expect(answers.slice(0, 20).every((status) => status === 400)).toBe(true);
      expect(answers[20]).toBe(429);

      const huge = await post('e'.repeat(64), uuidv7(), { extra: { padding: 'x'.repeat(4096) } });
      expect(huge.status).toBe(413);
    });

    it('puts no state, key or secret in any log line', async () => {
      const ok = await waitingShop();
      const bad = await waitingShop();
      const tooBig = await waitingShop();
      logLines.length = 0;

      const statuses = [
        (await post(ok.state, ok.id)).status,
        (await post(bad.state, bad.id, { permissions: 'read_write' })).status,
        (await post(tooBig.state, tooBig.id, { extra: { padding: 'x'.repeat(4096) } })).status,
      ];
      for (let i = 0; i < 20; i += 1) {
        statuses.push((await post(ok.state, ok.id, { ip: '198.51.100.9' })).status);
      }
      statuses.push((await post(ok.state, ok.id, { ip: '198.51.100.9' })).status);

      expect(statuses.slice(0, 3)).toEqual([200, 400, 413]);
      expect(statuses.at(-1)).toBe(429);
      const logged = logLines.join('');
      expect(logged).toContain('request refused');
      for (const secret of [ok.state, bad.state, tooBig.state, shopKey.key, shopKey.secret]) {
        expect(logged).not.toContain(secret);
      }
      expect(logged).not.toMatch(/c[ks]_[0-9a-f]{8}/);
    });

    it('reads as waiting until the callback has finished, and keeps a newer approval', async () => {
      const approvals = new WooCommerceApprovals(redis, 'https://support.example.com');
      const binding = { brandId: seeded.brandId, connectionId: uuidv7() };
      const shopUrl = `https://${SHOP_HOST}`;
      const first = stateIn((await approvals.issue(binding, shopUrl)).url);

      const consumed = await approvals.consume(first);
      expect(await approvals.waiting(binding.brandId, binding.connectionId)).toBe(true);

      const second = stateIn((await approvals.issue(binding, shopUrl)).url);
      await consumed?.release();
      expect(await approvals.waiting(binding.brandId, binding.connectionId)).toBe(true);

      await (await approvals.consume(second))?.release();
      expect(await approvals.waiting(binding.brandId, binding.connectionId)).toBe(false);
    });

    it('shows the shop’s own name, read with the key, and connects what was shown', async () => {
      const { id, state } = await waitingShop();
      await post(state, id);

      const shown = await readShop(id);
      expect(shown.body).toMatchObject({ outcome: 'ok', name: "Sara's Shop" });
      expect(shopAsked.map((sent) => sent.authorization)).toEqual([basic(shopKey), basic(shopKey)]);
      const unseen = await patch(id, { confirm: true });
      expect(unseen.body.error.connections?.reason).toBe('connection-changed');
      expect((await row(id))?.status).toBe('pending');

      const revision = shown.body.outcome === 'ok' ? shown.body.revision : -1;
      const confirmed = await patch(id, { confirm: true, revision, name: 'Main shop' });
      expect(confirmed.body).toMatchObject({ status: 'connected', name: 'Main shop' });
    });

    it('does not confirm a key that arrived after the shop was shown', async () => {
      const { id, state } = await waitingShop();
      await post(state, id);
      const revision = await revisionOf(id);
      const next = stateIn((await newApproval(id)).url);
      await post(next, id, { keys: KEY('b') });

      const refused = await patch(id, { confirm: true, revision });

      expect(refused.body.error.connections?.reason).toBe('connection-changed');
      expect((await row(id))?.status).toBe('pending');
    });

    it('never connects a key nobody was shown, however a confirm and a callback race', async () => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await withSystem(runtime.db, seeded.brandId, (tx) => tx.delete(externalConnections));
        const { id, state } = await waitingShop();
        await post(state, id);
        const revision = await revisionOf(id);
        const next = stateIn((await newApproval(id)).url);

        const [confirmed, posted] = await Promise.all([
          patch(id, { confirm: true, revision }),
          post(next, id, { keys: KEY('b'), ip: `203.0.113.${attempt + 20}` }),
        ]);

        const connected = (await row(id))?.status === 'connected';
        expect(connected).toBe(confirmed.status === 200);
        // One of the two wins, never both.
        expect([confirmed.status === 200, posted.status === 200].filter(Boolean)).toHaveLength(1);
        const shownKey = connected ? shopKey : KEY('b');
        expect(await secretOf(id)).toBe(`${shownKey.key}:${shownKey.secret}`);
      }
    });

    it('takes a pasted key, and says when the shop refuses it', async () => {
      const wrong = KEY('d');
      const refused = await addShop({ consumerKey: wrong.key, consumerSecret: wrong.secret });
      expect(refused.approval).toBeUndefined();
      expect((await readShop(refused.id)).body).toEqual({ outcome: 'error', code: 'auth_failed' });
      expect((await row(refused.id))?.status).toBe('pending');

      const good = await addShop({ consumerKey: shopKey.key, consumerSecret: shopKey.secret });
      expect(await secretOf(good.id)).toBe(`${shopKey.key}:${shopKey.secret}`);
      expect(JSON.stringify(good)).not.toContain(shopKey.secret);
      expect((await readShop(good.id)).body.outcome).toBe('ok');
    });

    it('sets the address and key by connecting again, never by editing', async () => {
      const { id } = await waitingShop();

      for (const change of [
        { secret: 's'.repeat(40) },
        { baseUrl: 'https://other.example.com', secret: 's'.repeat(40) },
      ]) {
        const refused = await patch(id, change);
        expect(refused.body.error.connections?.reason).toBe('connection-reconnect');
      }
      expect((await row(id))?.baseUrl).toBe(`https://${SHOP_HOST}`);
    });

    it('forgets the approval of a shop that is removed', async () => {
      const { id, state } = await waitingShop();

      await call('DELETE', `${connections()}/${id}`, ada);

      expect(await redis.keys('conn:woo:*')).toEqual([]);
      expect((await post(state, id)).status).toBe(400);
    });

    it('is for the brand’s Admin alone', async () => {
      const { id } = await waitingShop();

      for (const [method, path] of [
        ['GET', 'approval'],
        ['POST', 'approval'],
        ['POST', 'shop'],
      ] as const) {
        expect((await call(method, `${connections()}/${id}/${path}`, sam)).status).toBe(403);
      }
    });

    it('shows a connected shop’s orders on a ticket', async () => {
      const { id, state } = await waitingShop();
      await post(state, id);
      await patch(id, { confirm: true, revision: await revisionOf(id) });

      const records = await recordsOf(supportTicket);

      expect(records.body.results).toMatchObject([
        { kind: 'woocommerce', status: 'records', records: [{ title: '#7', verified: false }] },
      ]);
    });
  });

  describe('a Shopify shop', () => {
    const connections = () => `${base()}/connections`;
    const addShopify = async (body: Record<string, unknown> = {}) => {
      const created = await call<ConnectionCreated & ErrorResponse>('POST', connections(), ada, {
        kind: 'shopify',
        baseUrl: 'Acme.myshopify.com',
        ...APP,
        ...body,
      });
      expect(created.status).toBe(201);
      return created.body;
    };
    const readShop = async (id: string) =>
      (await call<ConnectionShop>('POST', `${connections()}/${id}/shop`, ada)).body;
    const tokenRequests = () =>
      shopifyAsked.filter(({ path }) => path === '/admin/oauth/access_token').length;
    const sealed = async (id: string) =>
      decryptSecret((await row(id))?.secretEncrypted ?? '', createKeyring(envFor()));
    const connectedShopify = async () => {
      const { id } = await addShopify();
      const shown = await readShop(id);
      expect(shown.outcome).toBe('ok');
      const revision = shown.outcome === 'ok' ? shown.revision : -1;
      expect((await patch(id, { confirm: true, revision })).status).toBe(200);
      return id;
    };
    /** As a day later: the held token is over. */
    const lapse = (id: string) =>
      withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ tokenExpiresAt: new Date(Date.now() - 1000) })
          .where(eq(externalConnections.id, id)),
      );

    it('stores the app’s secret sealed, returns it to nobody and asks nothing yet', async () => {
      const created = await addShopify();

      expect(created).toMatchObject({
        status: 'pending',
        baseUrl: `https://${SHOPIFY_HOST}`,
        searchesBy: ['externalId', 'email'],
      });
      expect(JSON.stringify(created)).not.toContain(APP.clientSecret);
      expect((await row(created.id))?.secretEncrypted).not.toContain(APP.clientSecret);
      expect(shopifyAsked).toEqual([]);
    });

    it.each(['shop.example.com', 'acme.myshopify.com.evil.example', 'http://acme.myshopify.com'])(
      'refuses the address %s',
      async (baseUrl) => {
        const refused = await call('POST', connections(), ada, {
          kind: 'shopify',
          baseUrl,
          ...APP,
        });

        expect(refused.status).toBe(400);
      },
    );

    it('shows the shop’s name and its 60 days, then connects and looks a ticket’s customer up', async () => {
      const { id } = await addShopify();

      const shown = await readShop(id);
      expect(shown).toMatchObject({ outcome: 'ok', name: 'Acme Outlet', recentOnlyDays: 60 });
      expect(JSON.parse(await sealed(id))).toMatchObject({ accessToken: 'shpat_token-1' });
      expect((await row(id))?.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 80_000_000);

      const revision = shown.outcome === 'ok' ? shown.revision : -1;
      expect((await patch(id, { confirm: true, revision })).status).toBe(200);
      const records = await recordsOf(supportTicket);

      expect(records.body.results).toEqual([
        {
          connectionId: id,
          name: SHOPIFY_HOST,
          kind: 'shopify',
          status: 'empty',
          recentOnlyDays: 60,
        },
      ]);
      // The cached answer says it too.
      expect((await recordsOf(supportTicket)).body.results).toMatchObject([{ recentOnlyDays: 60 }]);
      expect(tokenRequests()).toBe(1);
    });

    it('asks for one new token when two look-ups find it lapsed', async () => {
      const id = await connectedShopify();
      await lapse(id);
      await redis.flushdb();
      ada.token = await signInForTest(app, { email: seeded.email, password: seeded.password });

      const [first, second] = await Promise.all([
        recordsOf(supportTicket),
        recordsOf(billingTicket),
      ]);

      expect([first, second].map((answer) => answer.body.results[0]?.status)).toEqual([
        'empty',
        'empty',
      ]);
      expect(tokenRequests()).toBe(2);
      expect(JSON.parse(await sealed(id))).toMatchObject({ accessToken: 'shpat_token-2' });
    });

    it('asks the admin to connect again when the secret is refused at a renewal', async () => {
      const id = await connectedShopify();
      await lapse(id);
      refusing = true;

      const records = await recordsOf(supportTicket);

      expect(records.body.results).toMatchObject([{ status: 'error', code: 'auth_failed' }]);
      expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });
    });

    it.each([
      ['read_customers,read_orders,write_orders', 'key_can_write'],
      ['read_customers', 'missing_access'],
    ])('does not use an app granted %s', async (scope, code) => {
      granted = scope;
      const { id } = await addShopify();

      expect(await readShop(id)).toEqual({ outcome: 'error', code });
      expect((await row(id))?.status).toBe('pending');
      expect(await sealed(id)).not.toContain('shpat_');
      expect((await call('DELETE', `${connections()}/${id}`, ada)).status).toBe(204);
      expect(await row(id)).toBeUndefined();
    });

    it('marks a connected shop that was given a write scope since', async () => {
      const id = await connectedShopify();
      await lapse(id);
      granted = 'read_customers,read_orders,write_orders';

      const records = await recordsOf(supportTicket);

      expect(records.body.results).toMatchObject([{ status: 'error', code: 'key_can_write' }]);
      expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'key_can_write' });
    });

    it('takes no new address or secret, and only the admin may check it', async () => {
      const id = await connectedShopify();

      const moved = await patch(id, {
        baseUrl: 'https://other.myshopify.com',
        secret: 'x'.repeat(40),
      });
      const agent = await call('POST', `${connections()}/${id}/shop`, sam);

      expect(moved.body.error.connections?.reason).toBe('connection-reconnect');
      expect(agent.status).toBe(403);
    });

    it('writes neither the secret nor a token to a log line or the audit', async () => {
      const id = await connectedShopify();
      await recordsOf(supportTicket);

      const written = logLines.join('') + JSON.stringify(await auditsOf(id));

      expect(written).not.toContain(APP.clientSecret);
      expect(written).not.toContain('shpat_');
      expect(written).not.toContain(EMAIL);
    });
  });

  describe('a Zid store', () => {
    const connections = () => `${base()}/connections`;
    const addZid = async () => {
      const created = await call<ConnectionCreated & ErrorResponse>('POST', connections(), ada, {
        kind: 'zid',
        ...ZID,
      });
      expect(created.status).toBe(201);
      return created.body;
    };
    const readShop = async (id: string) =>
      (await call<ConnectionShop>('POST', `${connections()}/${id}/shop`, ada)).body;
    const refreshes = () => zidAsked.filter(({ url }) => url.hostname === 'oauth.zid.sa').length;
    const sealed = async (id: string) =>
      decryptSecret((await row(id))?.secretEncrypted ?? '', createKeyring(envFor()));
    const connectedZid = async () => {
      const { id } = await addZid();
      const shown = await readShop(id);
      expect(shown.outcome).toBe('ok');
      const revision = shown.outcome === 'ok' ? shown.revision : -1;
      expect((await patch(id, { confirm: true, revision })).status).toBe(200);
      return id;
    };
    /** As if the tokens had been stored some days ago, so a `401` may mean they ended. */
    const age = async (id: string) => {
      const held = JSON.parse(await sealed(id)) as Record<string, string>;
      const storedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const secretEncrypted = encryptSecret(
        JSON.stringify({ ...held, storedAt }),
        createKeyring(envFor()),
      );
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ secretEncrypted })
          .where(eq(externalConnections.id, id)),
      );
    };
    const byNumber = (ticketId: string) => recordsOf(ticketId, ada, '?number=A7K1');
    /** Zid no longer takes the held tokens, as before they end. */
    const revoke = () => {
      zidManagerToken = 'no-longer';
    };

    it('stores the pasted values sealed, returns none and asks nothing yet', async () => {
      const created = await addZid();

      expect(created).toMatchObject({
        status: 'pending',
        baseUrl: 'https://api.zid.sa',
        searchesBy: ['externalId', 'phone'],
      });
      for (const value of [ZID.clientSecret, ZID.managerToken, ZID.refreshToken]) {
        expect(JSON.stringify(created)).not.toContain(value);
        expect((await row(created.id))?.secretEncrypted).not.toContain(value);
      }
      expect(zidAsked).toEqual([]);
    });

    it('shows the store’s name, then connects and has no email to search by', async () => {
      const { id } = await addZid();

      const shown = await readShop(id);
      expect(shown).toMatchObject({ outcome: 'ok', name: 'Acme Perfumes' });
      const revision = shown.outcome === 'ok' ? shown.revision : -1;
      expect((await patch(id, { confirm: true, revision })).status).toBe(200);
      zidAsked.length = 0;

      const records = await recordsOf(supportTicket);

      // Sara has an email address and no phone number.
      expect(records.body.results).toMatchObject([
        { kind: 'zid', status: 'error', code: 'no_identifier' },
      ]);
      expect(zidAsked).toEqual([]);
    });

    it('spends the refresh token once when two look-ups are refused together', async () => {
      const id = await connectedZid();
      await age(id);
      revoke();

      const answers = await Promise.all([byNumber(supportTicket), byNumber(billingTicket)]);

      expect(answers.map(({ body }) => body.results[0]?.status)).toEqual(['empty', 'empty']);
      expect(refreshes()).toBe(1);
      expect(JSON.parse(await sealed(id))).toMatchObject({ refreshToken: 'zid-refresh-2' });
      expect((await row(id))?.status).toBe('connected');
    });

    it('asks to connect again once, and then leaves the refresh token alone', async () => {
      const id = await connectedZid();
      await age(id);
      revoke();
      zidRefreshToken = 'spent-elsewhere';

      expect((await byNumber(supportTicket)).body.results).toMatchObject([{ code: 'auth_failed' }]);
      expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });
      await redis.flushdb();
      ada.token = await signInForTest(app, { email: seeded.email, password: seeded.password });
      await byNumber(supportTicket);

      expect(refreshes()).toBe(1);
    });

    it('does not spend the refresh token on a missing scope', async () => {
      const id = await connectedZid();
      await age(id);
      zidScopeMissing = true;

      expect((await byNumber(supportTicket)).body.results).toMatchObject([
        { code: 'missing_access' },
      ]);
      expect(refreshes()).toBe(0);
    });

    it('never refreshes while a store is being set up, and leaves nothing behind', async () => {
      revoke();
      const { id } = await addZid();

      expect(await readShop(id)).toEqual({ outcome: 'error', code: 'auth_failed' });
      expect(refreshes()).toBe(0);
      expect((await call('DELETE', `${connections()}/${id}`, ada)).status).toBe(204);
      expect(await row(id)).toBeUndefined();
    });

    it('writes no secret or token to a log line or the audit', async () => {
      const id = await connectedZid();
      await age(id);
      revoke();
      await byNumber(supportTicket);

      const written = logLines.join('') + JSON.stringify(await auditsOf(id));

      expect(written).not.toContain(ZID.clientSecret);
      expect(written).not.toMatch(/zid-(authorization|manager|refresh)-/);
    });
  });

  /** The daily job as a worker runs it, against the same stand-ins. */
  const renewalWorker = () => {
    const queued: { brandId: string; runDate: string; delayMs: number }[] = [];
    const process = createConnectionRenewalProcessor({
      db: runtime.db,
      keyring: createKeyring(envFor()),
      transport: { fetch: system },
      log: createLogger({
        env: { APP_ROLE: 'worker', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
        level: 'trace',
        destination: { write: (line: string) => void logLines.push(line) },
      }),
      queue: {
        add: async (payload, _jobId, delayMs) => void queued.push({ ...payload, delayMs }),
      },
    });
    const run = (name: string, data: unknown) => process({ name, data } as Job);
    return {
      queued,
      schedule: () => run('connections.renew.schedule', {}),
      renew: (brandId = seeded.brandId) =>
        run('connections.renew', { brandId, runDate: '2026-12-29' }),
    };
  };

  const openedSecret = async (id: string) =>
    JSON.parse(
      decryptSecret((await row(id))?.secretEncrypted ?? '', createKeyring(envFor())),
    ) as Record<string, unknown>;

  const rewriteSecret = async (id: string, change: Record<string, unknown>) => {
    const secretEncrypted = encryptSecret(
      JSON.stringify({ ...(await openedSecret(id)), ...change }),
      createKeyring(envFor()),
    );
    await withSystem(runtime.db, seeded.brandId, (tx) =>
      tx.update(externalConnections).set({ secretEncrypted }).where(eq(externalConnections.id, id)),
    );
  };

  describe('a Salla store', () => {
    const connections = () => `${base()}/connections`;
    const later = (minutes: number) =>
      new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');

    const addSalla = async () => {
      const address = await call<SallaAddress>('POST', `${connections()}/salla-address`, ada);
      const created = await call<ConnectionCreated & ErrorResponse>('POST', connections(), ada, {
        kind: 'salla',
        id: address.body.connectionId,
        ...SALLA_APP,
      });
      expect(created.status).toBe(201);
      return { id: created.body.id, url: new URL(address.body.webhookUrl).pathname };
    };

    const event = ({
      merchant = MERCHANT,
      createdAt = later(0),
      access = 'salla-access-1',
      refresh = 'salla-refresh-1',
      name = 'app.store.authorize',
      scope = 'orders.read customers.read offline_access',
    } = {}) =>
      JSON.stringify({
        event: name,
        merchant,
        created_at: createdAt,
        data: {
          access_token: access,
          refresh_token: refresh,
          expires: Math.floor(Date.now() / 1000) + 14 * 86_400,
          scope,
          token_type: 'bearer',
        },
      });

    const deliver = async (
      url: string,
      payload: string,
      { secret = SALLA_APP.webhookSecret, ip = '203.0.113.20' } = {},
    ) => {
      const response = await app.inject({
        method: 'POST',
        url,
        remoteAddress: ip,
        headers: {
          'content-type': 'application/json',
          'x-salla-signature': createHmac('sha256', secret).update(payload).digest('hex'),
        },
        payload,
      });
      return { status: response.statusCode, body: response.json() as ErrorResponse };
    };

    const stateOf = async (id: string) =>
      (await call<SallaState>('GET', `${connections()}/${id}/salla`, ada)).body.state;
    const readShop = async (id: string) =>
      (await call<ConnectionShop>('POST', `${connections()}/${id}/shop`, ada)).body;
    const connectedSalla = async () => {
      const added = await addSalla();
      expect((await deliver(added.url, event())).status).toBe(200);
      const shown = await readShop(added.id);
      expect(shown).toMatchObject({ outcome: 'ok', name: 'Acme Dates' });
      const revision = shown.outcome === 'ok' ? shown.revision : -1;
      expect((await patch(added.id, { confirm: true, revision })).status).toBe(200);
      return added;
    };
    const refreshes = () => sallaAsked.filter(({ url }) => url.pathname === '/oauth2/token').length;

    it('gives an address, then waits, and keeps the three values sealed', async () => {
      const { id, url } = await addSalla();

      expect(url).toBe(`/api/connections/salla/${id}/webhook`);
      expect(await stateOf(id)).toBe('waiting');
      for (const value of [SALLA_APP.clientSecret, SALLA_APP.webhookSecret]) {
        expect((await row(id))?.secretEncrypted).not.toContain(value);
      }
      expect(sallaAsked).toEqual([]);
    });

    it('takes an address once, and keeps the first connection', async () => {
      const { id } = await addSalla();
      const sealed = (await row(id))?.secretEncrypted;

      const again = await call<ErrorResponse>('POST', connections(), ada, {
        kind: 'salla',
        id,
        ...SALLA_APP,
      });

      expect(again.body.error.connections?.reason).toBe('connection-changed');
      expect((await row(id))?.secretEncrypted).toBe(sealed);
    });

    it('will not confirm a store whose keys have not arrived', async () => {
      const { id } = await addSalla();
      const revision = (await row(id))?.configVersion;

      const refused = await patch(id, { confirm: true, revision });

      expect(refused.body.error.connections?.reason).toBe('connection-changed');
      expect((await row(id))?.status).toBe('pending');
    });

    it('takes the signed tokens, seals them and confirms the store by name', async () => {
      const { id } = await connectedSalla();

      expect(await stateOf(id)).toBe('received');
      expect((await row(id))?.status).toBe('connected');
      expect((await row(id))?.secretEncrypted).not.toContain('salla-access-1');
      expect((await auditsOf(id)).map(({ action }) => action)).toContain(
        'connection.keys_received',
      );
    });

    it('answers a forged delivery, an unknown id and an unreadable one alike', async () => {
      const { id, url } = await addSalla();

      const answers = [
        await deliver(url, event(), { secret: 'guessed-webhook-secret' }),
        await deliver(`/api/connections/salla/${uuidv7()}/webhook`, event()),
        await deliver('/api/connections/salla/not-an-id/webhook', event()),
        await deliver(url, '{not json'),
      ];

      expect(answers.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
      expect(new Set(answers.map(({ body }) => body.error.message)).size).toBe(1);
      expect(await stateOf(id)).toBe('waiting');
    });

    it('accepts and ignores another event, so that Salla does not send it again', async () => {
      const waiting = await addSalla();
      const pending = await deliver(waiting.url, event({ name: 'app.installed', merchant: 7 }));
      const bound = await connectedSalla();
      const { configVersion } = (await row(bound.id)) ?? {};

      const updated = await deliver(bound.url, event({ name: 'app.updated' }));
      const stranger = await deliver(bound.url, event({ name: 'app.updated', merchant: 9999 }));
      const forged = await deliver(bound.url, event({ name: 'app.updated' }), { secret: 'guess' });

      expect([pending, updated, stranger, forged].map(({ status }) => status)).toEqual([
        200, 200, 401, 401,
      ]);
      expect(await stateOf(waiting.id)).toBe('waiting');
      expect((await row(bound.id))?.configVersion).toBe(configVersion);
    });

    it('needs attention once the store removes the app, and recovers on a reinstall', async () => {
      const { id, url } = await connectedSalla();

      const removed = await deliver(url, event({ name: 'app.uninstalled', createdAt: later(5) }));
      // The old token may answer a little longer.
      await recordsOf(supportTicket);
      const after = await row(id);
      await deliver(url, event({ createdAt: later(1) }));
      const lateTokens = (await row(id))?.status;
      await deliver(url, event({ createdAt: later(10) }));

      expect(removed.status).toBe(200);
      expect(after).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });
      expect(after?.refreshRefusedAt).not.toBeNull();
      expect(lateTokens).toBe('needs_auth');
      expect((await row(id))?.status).toBe('connected');
    });

    it('keeps neither token of a store that removed the app, and asks Salla nothing', async () => {
      const { id, url } = await connectedSalla();
      await deliver(url, event({ name: 'app.uninstalled', createdAt: later(5) }));
      sallaAsked.length = 0;

      await recordsOf(supportTicket);

      const held = await openedSecret(id);
      expect([held.accessToken, held.refreshToken]).toEqual([undefined, undefined]);
      expect(held).toMatchObject({ merchantId: MERCHANT });
      expect(held.eventAt).toBeDefined();
      expect(sallaAsked).toEqual([]);
    });

    /** The same instant as `later`, written in Riyadh time with its offset. */
    const zoned = (minutes: number, suffix = ' +03:00') => `${later(minutes + 180)}${suffix}`;

    it.each([' +03:00', ' +0300', ' GMT+0300'])(
      'reads a delivery whose time ends with “%s”',
      async (suffix) => {
        const { id, url } = await addSalla();

        const taken = await deliver(url, event({ createdAt: zoned(0, suffix) }));

        expect(taken.status).toBe(200);
        expect(await stateOf(id)).toBe('received');
      },
    );

    /** The long form Salla's store events show: `Tue Aug 03 2021 09:35:16 GMT+0300`. */
    const spelled = (minutes: number) => {
      const riyadh = new Date(Date.now() + (minutes + 180) * 60_000).toUTCString();
      const [weekday, day, month, year, time] = riyadh.replace(',', '').split(' ');
      return `${weekday} ${month} ${day} ${year} ${time} GMT+0300`;
    };

    it('reads a time written out in words, and orders it by the instant it names', async () => {
      const { id, url } = await addSalla();

      const taken = await deliver(url, event({ createdAt: spelled(0) }));
      await deliver(url, event({ createdAt: zoned(-1), access: 'salla-access-0' }));

      expect(taken.status).toBe(200);
      expect(await openedSecret(id)).toMatchObject({ accessToken: 'salla-access-1' });
    });

    it('orders two times that both carry an offset by the instant they name', async () => {
      const { id, url } = await addSalla();
      await deliver(url, event({ createdAt: zoned(0) }));

      await deliver(url, event({ createdAt: zoned(-1), access: 'salla-access-0' }));

      expect(await openedSecret(id)).toMatchObject({ accessToken: 'salla-access-1' });
    });

    it.each([
      ['with an offset after one without', later(0), zoned(-60)],
      ['without an offset after one with', zoned(0), later(-60)],
    ])('takes an install %s, whatever their order looks like', async (_name, first, second) => {
      const { id, url } = await addSalla();
      await deliver(url, event({ createdAt: first }));

      await deliver(url, event({ createdAt: second, access: 'salla-access-2' }));

      expect(await openedSecret(id)).toMatchObject({ accessToken: 'salla-access-2' });
    });

    it.each([
      ['applies', 'an hour older', -60, 'needs_auth'],
      ['ignores', 'two days older', -2 * 24 * 60, 'connected'],
    ])('%s a removal written the other way that looks %s', async (_verb, _age, minutes, status) => {
      const { id, url } = await connectedSalla();

      await deliver(url, event({ name: 'app.uninstalled', createdAt: zoned(minutes) }));

      expect((await row(id))?.status).toBe(status);
    });

    it('will not confirm a pending store that removed the app, until it installs it again', async () => {
      const { id, url } = await addSalla();
      await deliver(url, event());
      await deliver(url, event({ name: 'app.uninstalled', createdAt: later(5) }));
      const removed = await stateOf(id);
      const refused = await patch(id, { confirm: true, revision: (await row(id))?.configVersion });

      await deliver(url, event({ createdAt: later(10) }));

      expect(removed).toBe('waiting');
      expect(refused.body.error.connections?.reason).toBe('connection-changed');
      expect((await row(id))?.status).toBe('pending');
      expect(await stateOf(id)).toBe('received');
    });

    it('takes no notice of a removal older than its tokens, or by another store', async () => {
      const { id, url } = await connectedSalla();

      const old = await deliver(url, event({ name: 'app.uninstalled', createdAt: later(-60) }));
      const other = await deliver(
        url,
        event({ name: 'app.uninstalled', merchant: 9999, createdAt: later(5) }),
      );

      expect([old.status, other.status]).toEqual([200, 401]);
      expect((await row(id))?.status).toBe('connected');
    });

    it.each(['deleting', 'deleted'] as const)(
      'refuses a delivery for a brand that is %s, like any other refusal',
      async (status) => {
        const { id, url } = await addSalla();
        await runtime.db.update(brands).set({ status }).where(eq(brands.id, seeded.brandId));
        try {
          const refused = await deliver(url, event());

          expect(refused.status).toBe(401);
        } finally {
          await runtime.db
            .update(brands)
            .set({ status: 'active' })
            .where(eq(brands.id, seeded.brandId));
        }
        expect(await stateOf(id)).toBe('waiting');
      },
    );

    it('refuses a forged delivery without waiting for the connection’s row', async () => {
      const { id, url } = await addSalla();
      let forged: number | 'blocked' = 'blocked';

      await withSystem(runtime.db, seeded.brandId, async (tx) => {
        await new ConnectionsRepository().find(tx, id, { lock: true });
        forged = await Promise.race([
          deliver(url, event(), { secret: 'guess' }).then(({ status }) => status),
          new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 3_000)),
        ]);
      });

      expect(forged).toBe(401);
    });

    it('refuses a body that was changed after it was signed', async () => {
      const { id, url } = await addSalla();
      const signed = event();

      const response = await app.inject({
        method: 'POST',
        url,
        headers: {
          'content-type': 'application/json',
          'x-salla-signature': createHmac('sha256', SALLA_APP.webhookSecret)
            .update(signed)
            .digest('hex'),
        },
        payload: signed.replace('salla-access-1', 'salla-access-9'),
      });

      expect(response.statusCode).toBe(401);
      expect(await stateOf(id)).toBe('waiting');
    });

    it('refuses an oversized body before reading it', async () => {
      const { url } = await addSalla();

      const huge = await deliver(url, event({ scope: 'x'.repeat(70 * 1024) }));

      expect(huge.status).toBe(413);
    });

    it('stops an address that keeps being guessed at', async () => {
      const { url } = await addSalla();
      const statuses: number[] = [];

      for (let index = 0; index < 62; index += 1) {
        statuses.push(
          (await deliver(url, event(), { secret: 'guess', ip: '198.51.100.7' })).status,
        );
      }

      expect(statuses.filter((status) => status === 429)).toHaveLength(2);
    });

    it('never lets a second store replace the first', async () => {
      const { id, url } = await connectedSalla();

      const other = await deliver(url, event({ merchant: 9999, createdAt: later(5) }));

      expect(other.status).toBe(401);
      expect(await openedSecret(id)).toMatchObject({ merchantId: MERCHANT });
    });

    it('ignores a repeat and a delivery older than what it holds', async () => {
      const { id, url } = await addSalla();
      const first = event({ createdAt: later(0) });
      await deliver(url, first);
      const { configVersion } = (await row(id)) ?? {};

      const repeated = await deliver(url, first);
      const late = await deliver(url, event({ createdAt: later(-60), access: 'salla-access-0' }));

      expect([repeated.status, late.status]).toEqual([200, 200]);
      expect(await openedSecret(id)).toMatchObject({ accessToken: 'salla-access-1' });
      expect((await row(id))?.configVersion).toBe(configVersion);
    });

    it('takes newer tokens from the same store, which ends a refusal', async () => {
      const { id, url } = await connectedSalla();
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ status: 'needs_auth', refreshRefusedAt: new Date() })
          .where(eq(externalConnections.id, id)),
      );

      const again = await deliver(url, event({ createdAt: later(5), access: 'salla-access-7' }));

      expect(again.status).toBe(200);
      expect(await openedSecret(id)).toMatchObject({ accessToken: 'salla-access-7' });
      expect(await row(id)).toMatchObject({ status: 'connected', refreshRefusedAt: null });
    });

    it('binds one of two stores that deliver at the same moment', async () => {
      const { id, url } = await addSalla();

      const answers = await Promise.all([
        deliver(url, event({ merchant: 1, access: 'salla-access-one' })),
        deliver(url, event({ merchant: 2, access: 'salla-access-two' })),
      ]);

      expect(answers.map(({ status }) => status).sort()).toEqual([200, 401]);
      const held = await openedSecret(id);
      expect(held.accessToken).toBe(
        held.merchantId === 1 ? 'salla-access-one' : 'salla-access-two',
      );
    });

    it('refuses a store whose own name endpoint says another merchant', async () => {
      const { id, url } = await addSalla();
      await deliver(url, event({ merchant: 9999 }));

      expect(await readShop(id)).toEqual({ outcome: 'error', code: 'auth_failed' });
    });

    it('does not use an app that may write, and removes nothing it did not add', async () => {
      const { id, url } = await addSalla();
      await deliver(url, event({ scope: 'orders.read_write customers.read' }));

      expect(await readShop(id)).toEqual({ outcome: 'error', code: 'key_can_write' });
      expect((await row(id))?.status).toBe('pending');
    });

    it('writes no token, secret or body to a log line or the audit', async () => {
      const { id, url } = await connectedSalla();
      await deliver(url, event(), { secret: 'guess' });
      await recordsOf(supportTicket);

      const written = logLines.join('') + JSON.stringify(await auditsOf(id));

      expect(written).not.toContain(SALLA_APP.clientSecret);
      expect(written).not.toContain(SALLA_APP.webhookSecret);
      expect(written).not.toMatch(/salla-(access|refresh)-/);
      expect(written).not.toContain('app.store.authorize');
    });

    describe('renewal', () => {
      const endingSoon = (id: string) =>
        withSystem(runtime.db, seeded.brandId, (tx) =>
          tx
            .update(externalConnections)
            .set({ tokenExpiresAt: new Date(Date.now() + 86_400_000) })
            .where(eq(externalConnections.id, id)),
        );

      it('spends the refresh token once when two workers run at once', async () => {
        const { id } = await connectedSalla();
        await endingSoon(id);

        await Promise.all([renewalWorker().renew(), renewalWorker().renew()]);

        expect(refreshes()).toBe(1);
        expect(await openedSecret(id)).toMatchObject({ refreshToken: 'salla-refresh-2' });
        expect((await row(id))?.status).toBe('connected');
      });

      it('leaves tokens with more than a few days left, and pending connections', async () => {
        await connectedSalla();
        await addSalla();

        await renewalWorker().renew();

        expect(refreshes()).toBe(0);
      });

      it('does not try again after an answer that was lost, and says so', async () => {
        const { id } = await connectedSalla();
        await endingSoon(id);
        sallaRefreshLost = true;

        await renewalWorker().renew();
        await renewalWorker().renew();

        expect(refreshes()).toBe(1);
        expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });
        const written = logLines.join('');
        expect(written).toContain('connected system tokens not renewed');
        expect(written).not.toMatch(/salla-(access|refresh)-/);
      });

      it('does not spend a refused token again from a second worker', async () => {
        const { id } = await connectedSalla();
        await endingSoon(id);
        sallaRefresh = 'spent-elsewhere';

        await Promise.all([renewalWorker().renew(), renewalWorker().renew()]);

        expect(refreshes()).toBe(1);
        expect((await row(id))?.status).toBe('needs_auth');
      });

      it('renews nothing for a brand whose deletion was asked since its job was queued', async () => {
        const { id } = await connectedSalla();
        await endingSoon(id);
        await runtime.db
          .update(brands)
          .set({ status: 'deleting' })
          .where(eq(brands.id, seeded.brandId));
        try {
          await renewalWorker().renew();
        } finally {
          await runtime.db
            .update(brands)
            .set({ status: 'active' })
            .where(eq(brands.id, seeded.brandId));
        }

        expect(refreshes()).toBe(0);
      });

      it('spreads the brands’ jobs over an hour, the same way each day', async () => {
        const first = renewalWorker();
        const second = renewalWorker();

        await first.schedule();
        await second.schedule();

        const delays = first.queued.map(({ delayMs }) => delayMs);
        expect(delays.every((delay) => delay >= 0 && delay < 3_600_000)).toBe(true);
        expect(new Set(delays).size).toBe(delays.length);
        expect(second.queued).toEqual(first.queued);
      });

      it('adds one job for each active brand each day', async () => {
        const worker = renewalWorker();

        await worker.schedule();

        expect(worker.queued.map(({ brandId }) => brandId).sort()).toEqual(
          [seeded.brandId, otherBrand].sort(),
        );
      });
    });

    it('reads the stored tokens again when a renewal revoked the ones a look-up held', async () => {
      const { id } = await connectedSalla();
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(externalConnections)
          .set({ tokenExpiresAt: new Date(Date.now() + 86_400_000) })
          .where(eq(externalConnections.id, id)),
      );

      const [records] = await Promise.all([recordsOf(supportTicket), renewalWorker().renew()]);

      expect(records.body.results).toMatchObject([{ status: 'empty' }]);
      expect(refreshes()).toBe(1);
    });
  });

  describe('a renewal that was refused', () => {
    it('stays “needs attention” through later look-ups that work, and is not repeated', async () => {
      const created = await call<ConnectionCreated>('POST', `${base()}/connections`, ada, {
        kind: 'zid',
        ...ZID,
      });
      const { id } = created.body;
      const shown = await call<ConnectionShop>('POST', `${base()}/connections/${id}/shop`, ada);
      const revision = shown.body.outcome === 'ok' ? shown.body.revision : -1;
      expect((await patch(id, { confirm: true, revision })).status).toBe(200);
      await rewriteSecret(id, { renewAfter: new Date(Date.now() - 1000).toISOString() });
      zidRefreshToken = 'spent-elsewhere';
      const worker = renewalWorker();

      await worker.renew();
      expect((await row(id))?.status).toBe('needs_auth');

      const records = await recordsOf(supportTicket, ada, '?number=A7K1');
      expect(records.body.results).toMatchObject([{ status: 'empty' }]);
      await worker.renew();
      expect(await row(id)).toMatchObject({ status: 'needs_auth', lastErrorCode: 'auth_failed' });
      expect(zidAsked.filter(({ url }) => url.hostname === 'oauth.zid.sa')).toHaveLength(1);
    });
  });
});
