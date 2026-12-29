import { SafeFetchError, type SafeFetchErrorCode } from '@helpdock/net';
import type { CustomerIdentifiers } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { LookupQuery } from './connector.js';
import type { CredentialStore, Credentials } from './credentials.js';
import type { ConnectionFetch } from './http.js';
import { lookUpRecords } from './lookup.js';
import { createConnector } from './registry.js';
import { createZidConnector, readZidShop, renewZid, ZID_TRACKED_ORDERS, zidSecret } from './zid.js';

/**
 * A stand-in written from Zid's documentation, not from a real store. Its order
 * list is deliberately loose: it answers every order whatever was asked, so only
 * Helpdock's own comparison keeps another customer's order out.
 */

const PHONE = '+966501234567';

/** As Zid's pages name them: `id` is Zid's key, `code` what the merchant quotes. */
interface StubOrder {
  id: number;
  code: string;
  date: string;
  customer: { id: number; mobile: string | null };
}

const ORDERS: StubOrder[] = [
  {
    id: 100,
    code: 'A7K100',
    date: '2026-12-10 10:00:00',
    customer: { id: 7, mobile: '966501234567' },
  },
  {
    id: 101,
    code: 'A7K101',
    date: '2026-12-11 10:00:00',
    customer: { id: 8, mobile: '+966501234567' },
  },
  // A number without its country code is not guessed at.
  {
    id: 102,
    code: 'A7K102',
    date: '2026-12-12 10:00:00',
    customer: { id: 9, mobile: '0501234567' },
  },
  // The same digits in another country.
  {
    id: 103,
    code: 'A7K103',
    date: '2026-12-13 10:00:00',
    customer: { id: 10, mobile: '963501234567' },
  },
  {
    id: 104,
    code: 'A7K104',
    date: '2026-12-14 10:00:00',
    customer: { id: 11, mobile: '9665012345678' },
  },
];

const node = (order: StubOrder) => ({
  id: order.id,
  code: order.code,
  invoice_number: order.id,
  created_at: order.date,
  currency_code: 'SAR',
  order_total: '49.50',
  order_status: { code: 'indelivery', name: 'In delivery' },
  display_status: { code: 'custom', name: 'With the courier' },
  customer: { ...order.customer, id: String(order.customer.id), name: 'Sara', email: '' },
  products: [{ name: 'Oud', quantity: '2' }],
});

const jwt = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

const READ = ['third_order_read', 'third_store_details_read'];

const TOKENS = {
  clientId: '42',
  clientSecret: 'client-secret-value',
  authorization: jwt({ scopes: READ }),
  managerToken: 'manager-1',
  refreshToken: 'refresh-1',
};

const answer = (url: string, body: unknown, status = 200) => ({
  status,
  headers: {},
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  url,
  redirects: [],
});

interface Sent {
  readonly url: URL;
  readonly method: string | undefined;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly maxRedirects: number | undefined;
}

interface StoreOptions {
  orders?: StubOrder[];
  refreshStatus?: number;
  refreshBody?: unknown;
  api?:
    | ((
        url: URL,
        headers: Record<string, string>,
      ) => { status?: number; body: unknown } | undefined)
    | undefined;
}

const stubStore = ({
  orders = ORDERS,
  refreshStatus = 200,
  refreshBody,
  api,
}: StoreOptions = {}) => {
  const sent: Sent[] = [];
  let refreshes = 0;
  const fetch: ConnectionFetch = async (href, init, policy) => {
    const url = new URL(href);
    const headers = (init.headers ?? {}) as Record<string, string>;
    sent.push({
      url,
      method: init.method,
      headers,
      body: String(init.body ?? ''),
      maxRedirects: policy.maxRedirects,
    });
    if (url.host === 'oauth.zid.sa') {
      refreshes += 1;
      return answer(
        href,
        refreshBody ?? {
          token_type: 'Bearer',
          expires_in: 94_608_000,
          authorization: jwt({ scopes: READ, n: refreshes }),
          access_token: `manager-${refreshes + 1}`,
          refresh_token: `refresh-${refreshes + 1}`,
        },
        refreshStatus,
      );
    }
    const override = api?.(url, headers);
    if (override) {
      return answer(href, override.body, override.status);
    }
    if (url.pathname === '/v1/managers/account/store') {
      return answer(href, { status: 'object', store: { id: 5, title: 'Acme Perfumes' } });
    }
    const view = /\/orders\/(\d+)\/view$/.exec(url.pathname);
    if (view) {
      return answer(href, {
        status: 'object',
        order: {
          shipping: {
            method: {
              name: 'Aramex',
              tracking: { number: `AX-${view[1]}`, url: 'https://aramex.example/t' },
            },
          },
        },
      });
    }
    return answer(href, { status: 'object', orders: orders.map(node) });
  };
  return { sent, transport: { fetch }, refreshes: () => refreshes };
};

const DAY = 24 * 60 * 60 * 1000;
/** Stored long enough ago that a `401` may mean the tokens ended. */
const aged = (days = 2, tokens = TOKENS) => zidSecret(tokens, Date.now() - days * DAY);

const credentialStore = (
  secret = zidSecret(TOKENS),
  refused = false,
  /** What a renewal elsewhere has stored since these were read. */
  stored?: string,
): CredentialStore & { held(): Credentials } => {
  let held: Credentials = { secret, expiresAt: null, ...(refused ? { refused } : {}) };
  return {
    held: () => held,
    read: async () => held,
    latest: async () => {
      held = stored === undefined ? held : { ...held, secret: stored };
      return held;
    },
    refresh: async (stale, rotate) => {
      // As the api's store does: somebody else's new tokens are used, not spent again.
      if (stale.secret === held.secret) {
        held = await rotate(held, new AbortController().signal);
      }
      return held;
    },
  };
};

const byPhone = { phone: { value: PHONE, verified: true } };

/** A full page of another customer's orders. */
const othersPage: StubOrder[] = Array.from({ length: 100 }, (_, index) => ({
  id: 200 + index,
  code: `B${String(index)}`,
  date: '2026-12-10 10:00:00',
  customer: { id: 10, mobile: '963501234567' },
}));

const query = (customer: CustomerIdentifiers, over: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer,
  recordNumber: null,
  limit: 20,
  ...over,
});

const signal = () => AbortSignal.timeout(2000);

const connect = (stub: ReturnType<typeof stubStore>, credentials = credentialStore()) =>
  createZidConnector({ credentials, transport: stub.transport });

const found = async (stub: ReturnType<typeof stubStore>, asked: LookupQuery) =>
  (await lookUpRecords(connect(stub), asked, signal())).map((record) => record.id);

describe('a search that stops at a full page', () => {
  it.each([
    ['the customer’s orders', { recordNumber: null }],
    ['an order by its number, for the assistant', { purpose: 'assistant', recordNumber: 'A7K999' }],
    ['an order by its number, for staff', { recordNumber: 'A7K999' }],
  ] as const)('does not say nothing is there when asked for %s', async (_name, over) => {
    const stub = stubStore({ orders: othersPage });

    await expect(
      lookUpRecords(connect(stub), query(byPhone, { limit: 100, ...over }), signal()),
    ).rejects.toMatchObject({ code: 'too_many_to_search' });
  });
});

describe('whose order it is', () => {
  it('matches a phone only to the whole E.164 number', async () => {
    expect(await found(stubStore(), query(byPhone))).toEqual(['101', '100']);
  });

  it('matches a customer id exactly', async () => {
    const asked = query({ externalId: { value: '9', verified: true } });

    expect(await found(stubStore(), asked)).toEqual(['102']);
  });

  it('asks by phone and customer id, never by email', async () => {
    const stub = stubStore();
    const asked = query({
      ...byPhone,
      externalId: { value: '7', verified: true },
      email: { value: 'sara@example.com', verified: true },
    });

    await connect(stub).find(asked, signal());

    const lists = stub.sent.filter(({ url }) => url.pathname.endsWith('/store/orders'));
    expect(lists.map(({ url }) => [...url.searchParams.keys()].sort())).toEqual([
      ['customer_id', 'payload_type', 'per_page'],
      ['customer_phone', 'payload_type', 'per_page'],
    ]);
    expect(stub.sent.some(({ url }) => url.href.includes('sara'))).toBe(false);
  });

  it('has nothing to search by with an email alone', async () => {
    const stub = stubStore();
    const asked = query({ email: { value: 'sara@example.com', verified: true } });

    await expect(connect(stub).find(asked, signal())).rejects.toMatchObject({
      code: 'no_identifier',
    });
    expect(stub.sent).toEqual([]);
    expect(
      createConnector('zid', { baseUrl: '', credentials: credentialStore(), transport: {} }),
    ).toMatchObject({ searchesBy: ['externalId', 'phone'] });
  });

  it('opens another customer’s order by number for staff only, marked as not theirs', async () => {
    const stub = stubStore();
    const asked = query(byPhone, { recordNumber: '#A7K103' });

    const staff = await lookUpRecords(connect(stubStore()), asked, signal());
    const assistant = await found(stub, { ...asked, purpose: 'assistant' });

    expect(staff).toMatchObject([{ id: '103', matched: false }]);
    expect(assistant).toEqual([]);
    expect(stub.sent.some(({ url }) => url.searchParams.has('search_term'))).toBe(false);
  });

  it('returns nothing else from its own loose search, before the shared filter', async () => {
    const own = await connect(stubStore()).find(query(byPhone), signal());
    const byId = await connect(stubStore()).find(
      query(byPhone, { recordNumber: 'A7K103' }),
      signal(),
    );

    expect(own.records.map(({ record }) => record.id)).toEqual(['101', '100']);
    expect(byId.records.map(({ record }) => record.id)).toEqual(['103']);
  });

  it('never takes a typed number for Zid’s order id', async () => {
    const stub = stubStore();

    expect(await found(stub, query(byPhone, { recordNumber: '100' }))).toEqual([]);
    expect(stub.sent.some(({ url }) => url.searchParams.has('order_id'))).toBe(false);
  });

  it.each(['1 OR 1', '../account/store', 'A7K103&per_page=500', 'x'.repeat(41)])(
    'sends nothing of the number %s to the store',
    async (recordNumber) => {
      const stub = stubStore();

      expect(await found(stub, query(byPhone, { recordNumber }))).toEqual([]);
      expect(stub.sent.every(({ url }) => !url.searchParams.has('search_term'))).toBe(true);
    },
  );

  it.each([0, ''])('reads a guest’s customer id %j as no id', async (id) => {
    const guest = { ...node(ORDERS[0] as StubOrder), customer: { id, mobile: '966501234567' } };
    const stub = stubStore({ api: () => ({ body: { orders: [guest] } }) });

    expect(await found(stub, query(byPhone, { recordNumber: 'A7K100' }))).toEqual(['100']);
  });
});

describe('the record', () => {
  it('has the order code, the status label, UTC time and tracking from the order page', async () => {
    const records = await lookUpRecords(
      connect(stubStore()),
      query(byPhone, { recordNumber: 'a7k100' }),
      signal(),
    );

    expect(records[0]).toMatchObject({
      title: '#A7K100',
      status: 'With the courier',
      date: '2026-12-10T10:00:00.000Z',
      url: null,
      fields: [
        { key: 'items', value: 'Oud × 2' },
        { key: 'total', value: 'SAR 49.50' },
        { label: 'Aramex', value: 'AX-100' },
        { key: 'trackingLink', value: 'https://aramex.example/t' },
      ],
    });
  });

  it('reads the order page of the newest few only, within Zid’s request limit', async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      id: 200 + index,
      code: `B${200 + index}`,
      date: `2026-12-${10 + index} 10:00:00`,
      customer: { id: 7, mobile: '966501234567' },
    }));
    const stub = stubStore({ orders: many });

    await lookUpRecords(connect(stub), query(byPhone), signal());

    const views = stub.sent.filter(({ url }) => url.pathname.endsWith('/view'));
    expect(views.map(({ url }) => url.pathname.split('/').at(-2))).toEqual(['209', '208', '207']);
    expect(views).toHaveLength(ZID_TRACKED_ORDERS);
  });
});

describe('tracking', () => {
  it.each([
    ['fails', () => ({ status: 500, body: {} })],
    ['has a shape Helpdock does not know', () => ({ body: { order: 1 } })],
  ])('is left out when the order’s own page %s, and the order stays', async (_name, answered) => {
    const stub = stubStore({
      api: (url) => (url.pathname.endsWith('/view') ? answered() : undefined),
    });

    const records = await lookUpRecords(connect(stub), query(byPhone), signal());

    expect(records.map(({ id }) => id)).toEqual(['101', '100']);
    expect(records[0]?.fields.map(({ key }) => key)).toEqual(['items', 'total']);
  });
});

describe('what leaves Helpdock', () => {
  it('only reads, only from Zid, with both tokens, and follows no redirect', async () => {
    const stub = stubStore();

    await lookUpRecords(connect(stub), query(byPhone), signal());

    expect(stub.sent.every(({ method }) => method === 'GET')).toBe(true);
    expect(stub.sent.every(({ url }) => url.origin === 'https://api.zid.sa')).toBe(true);
    expect(stub.sent.every(({ maxRedirects }) => maxRedirects === 0)).toBe(true);
    expect(stub.sent[0]?.headers).toMatchObject({
      authorization: `Bearer ${TOKENS.authorization}`,
      'x-manager-token': 'manager-1',
      accept: 'application/json',
    });
  });
});

/** Zid's error envelope, with the description its pages give. */
const envelope = (description: string) => ({
  status: 'error',
  message: { type: 'error', code: null, name: null, description },
});

describe('the tokens', () => {
  /** Stored long enough ago to be replaced. */
  const due = (refused = false) => credentialStore(aged(31), refused);
  const renew = (stub: ReturnType<typeof stubStore>, credentials = due()) =>
    renewZid({ credentials, transport: stub.transport });
  const expired = () => ({ status: 401, body: envelope('Login session expired.') });
  /** Refuses the first tokens only. */
  const ended = (headers: Record<string, string>) =>
    headers['x-manager-token'] === 'manager-1' ? expired() : undefined;

  it('are not replaced by a look-up that was not refused, however old', async () => {
    const stub = stubStore();

    await connect(stub, due()).find(query(byPhone), signal());

    expect(stub.refreshes()).toBe(0);
  });

  it('are replaced by the daily renewal once a month old, and kept', async () => {
    const stub = stubStore();
    const credentials = due();

    expect(await renew(stub, credentials)).toBe(true);

    expect(JSON.parse(credentials.held().secret)).toMatchObject({
      managerToken: 'manager-2',
      refreshToken: 'refresh-2',
    });
    expect(Object.fromEntries(new URLSearchParams(stub.sent[0]?.body))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: '42',
      client_secret: 'client-secret-value',
    });
  });

  it.each([
    ['not yet due', credentialStore(aged(29))],
    ['whose refresh token was refused', due(true)],
  ])('are left alone by the daily renewal when %s', async (_name, credentials) => {
    const stub = stubStore();

    expect(await renew(stub, credentials)).toBe(false);
    expect(stub.refreshes()).toBe(0);
  });

  it('are read again when a renewal elsewhere has revoked the ones held', async () => {
    const revoked = (headers: Record<string, string>) =>
      headers['x-manager-token'] === 'manager-1'
        ? { status: 401, body: envelope('The authentication token has been revoked') }
        : undefined;
    const stub = stubStore({ api: (_url, headers) => revoked(headers) });
    const renewed = zidSecret({ ...TOKENS, managerToken: 'manager-9', refreshToken: 'refresh-9' });

    const records = await lookUpRecords(
      connect(stub, credentialStore(aged(), false, renewed)),
      query(byPhone),
      signal(),
    );

    expect(records).toHaveLength(2);
    expect(stub.refreshes()).toBe(0);
  });

  it('counts the month from when the token was issued', () => {
    const iat = Math.floor((Date.now() - 40 * DAY) / 1000);
    const secret = zidSecret({ ...TOKENS, authorization: jwt({ scopes: READ, iat }) });

    expect(Date.parse(JSON.parse(secret).renewAfter)).toBe((iat + 30 * 24 * 60 * 60) * 1000);
  });

  it('spends no refresh token of tokens stored just now', async () => {
    const stub = stubStore({ api: expired });

    await expect(connect(stub).find(query(byPhone), signal())).rejects.toMatchObject({
      code: 'auth_failed',
    });
    expect(stub.refreshes()).toBe(0);
  });

  it('refreshes once when the requests under way are all refused', async () => {
    const stub = stubStore({ api: (_url, headers) => ended(headers) });
    const asked = query({ ...byPhone, externalId: { value: '7', verified: true } });

    const records = await lookUpRecords(connect(stub, credentialStore(aged())), asked, signal());

    expect(records).toHaveLength(2);
    expect(stub.refreshes()).toBe(1);
  });

  it.each([
    ['a missing scope', 401, envelope('Invalid scope(s) provided.'), 'missing_access'],
    ['a revoked token', 401, envelope('The authentication token has been revoked'), 'auth_failed'],
    ['a plan or permission', 403, {}, 'missing_access'],
  ])('spends no refresh token on %s', async (_name, status, body, code) => {
    const stub = stubStore({ api: () => ({ status, body }) });

    await expect(
      connect(stub, credentialStore(aged())).find(query(byPhone), signal()),
    ).rejects.toMatchObject({ code });
    expect(stub.refreshes()).toBe(0);
  });

  it('spends no refresh token once it was refused', async () => {
    const stub = stubStore({ api: expired });

    await expect(connect(stub, due(true)).find(query(byPhone), signal())).rejects.toMatchObject({
      code: 'auth_failed',
    });
    await connect(stubStore(), due(true)).find(query(byPhone), signal());
    expect(stub.refreshes()).toBe(0);
  });

  it.each([
    ['The refresh token is invalid.', 'auth_failed'],
    ['Client authentication failed', 'auth_failed'],
    ['The authorization server encountered an unexpected condition', 'server_error'],
  ])('reads a refresh answered 400 “%s” as %s', async (description, code) => {
    const stub = stubStore({
      refreshStatus: 400,
      refreshBody: envelope(description),
      api: expired,
    });

    await expect(
      connect(stub, credentialStore(aged())).find(query(byPhone), signal()),
    ).rejects.toMatchObject({ code });
  });

  it.each([
    [[...READ, 'third_order_write'], 'key_can_write'],
    [[...READ, 'third_create_order'], 'key_can_write'],
    [[...READ, 'embedded_apps_tokens_write'], 'key_can_write'],
    [['*'], 'key_can_write'],
    [['third_order_read'], 'missing_access'],
    [['third_store_details_read'], 'missing_access'],
  ])('refuses a token naming %o as %s before asking anything', async (scopes, code) => {
    const stub = stubStore();
    const credentials = credentialStore(zidSecret({ ...TOKENS, authorization: jwt({ scopes }) }));

    await expect(connect(stub, credentials).find(query(byPhone), signal())).rejects.toMatchObject({
      code,
    });
    expect(stub.sent).toEqual([]);
  });

  it.each(['not-a-jwt', jwt({ sub: '1' }), jwt({ scopes: [] })])(
    'uses a token that names no scopes (%s), and says it could not check',
    async (authorization) => {
      const credentials = credentialStore(zidSecret({ ...TOKENS, authorization }));

      await expect(
        readZidShop({ credentials, transport: stubStore().transport }, signal()),
      ).resolves.toEqual({ name: 'Acme Perfumes', accessUnchecked: true });
    },
  );
});

describe('answers that are not to be used', () => {
  const failing = (status: number, body: unknown) =>
    lookUpRecords(connect(stubStore({ api: () => ({ status, body }) })), query(byPhone), signal());

  it.each([
    [429, {}, 'rate_limited'],
    [500, {}, 'server_error'],
    [200, '<html>', 'invalid_response'],
    [200, { status: 'object' }, 'invalid_response'],
    [200, { orders: [{ id: 'x' }] }, 'invalid_response'],
  ])('reads %i %o as %s', async (status, body, code) => {
    await expect(failing(status, body)).rejects.toMatchObject({ code });
  });

  it.each([
    ['body-too-large', 'response_too_large'],
    ['timeout', 'timeout'],
    ['network-error', 'unreachable'],
  ] as const)('reads a fetch failing with %s as %s', async (failure: SafeFetchErrorCode, code) => {
    const connector = createZidConnector({
      credentials: credentialStore(),
      transport: {
        fetch: async () => {
          throw new SafeFetchError(failure, 'nothing about the customer');
        },
      },
    });

    await expect(connector.find(query(byPhone), signal())).rejects.toMatchObject({ code });
  });
});

describe('checking the store at setup', () => {
  it('spends no refresh token, however old the pasted tokens are', async () => {
    const stub = stubStore({ api: () => ({ status: 401, body: {} }) });

    await expect(
      readZidShop({ credentials: credentialStore(aged(400)), transport: stub.transport }, signal()),
    ).rejects.toMatchObject({ code: 'auth_failed' });
    expect(stub.refreshes()).toBe(0);
  });

  it('gives the store’s name after reading an order', async () => {
    const stub = stubStore();

    const identity = await readZidShop(
      { credentials: credentialStore(), transport: stub.transport },
      signal(),
    );

    expect(identity).toEqual({ name: 'Acme Perfumes' });
    expect(stub.sent.map(({ url }) => url.pathname)).toEqual([
      '/v1/managers/account/store',
      '/v1/managers/store/orders',
    ]);
  });
});
