import { SafeFetchError } from '@helpdock/net';
import type { CustomerIdentifiers } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { LookupQuery } from './connector.js';
import type { CredentialStore, Credentials } from './credentials.js';
import type { ConnectionFetch } from './http.js';
import { lookUpRecords } from './lookup.js';
import {
  createSallaConnector,
  readSallaShop,
  renewSalla,
  SALLA_ASSUMED_LIFETIME_MS,
  SALLA_RENEW_BEFORE_MS,
  SALLA_TOKEN_URL,
  type SallaSecret,
  sallaExpiry,
  sallaSecret,
} from './salla.js';

/**
 * A stand-in written from Salla's documentation, not from a real store. Its
 * lists are deliberately loose: they answer everything whatever was asked, so
 * only Helpdock's own comparison keeps another customer's order out.
 */

const EMAIL = 'sara@example.com';
const PHONE = '+966501234567';
const DAY = 24 * 60 * 60 * 1000;

const CUSTOMERS = [
  { id: 7, email: 'Sara@Example.com', mobile: 501234567, mobile_code: '+966' },
  // The search matches parts of values and names too.
  { id: 8, email: 'sara@example.com.evil.test', mobile: '5012345678', mobile_code: '+966' },
  // A number without its country code is not guessed at.
  { id: 9, email: '', mobile: '0501234567', mobile_code: null },
];

const order = (id: number, customer: (typeof CUSTOMERS)[number], over = {}) => ({
  id,
  reference_id: 5000 + id,
  date: { date: '2026-12-10 13:00:00.000000', timezone_type: 3, timezone: 'Asia/Riyadh' },
  status: { name: 'Under review', slug: 'under_review', customized: { name: 'With us' } },
  amounts: { total: { amount: 49.5, currency: 'SAR' } },
  items: [{ name: 'Dates', quantity: 2 }],
  customer,
  ...over,
});

const ORDERS = CUSTOMERS.map((customer, index) => order(100 + index, customer));

const SECRET: SallaSecret = {
  clientId: 'client-id-1',
  clientSecret: 'client-secret',
  webhookSecret: 'webhook-secret',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  scope: 'orders.read customers.read offline_access',
  merchantId: 42,
};

const answer = (url: string, body: unknown, status = 200) => ({
  status,
  headers: {},
  body: Buffer.from(JSON.stringify(body)),
  url,
  redirects: [],
});

interface Sent {
  readonly url: URL;
  readonly method: string | undefined;
  readonly authorization: string;
  readonly body: string;
  readonly maxRedirects: number | undefined;
}

interface StoreOptions {
  orders?: unknown[];
  token?: { status: number; body?: unknown };
  api?: (url: URL, authorization: string) => { status: number; body: unknown } | undefined;
}

const stubStore = ({ orders = ORDERS, token, api }: StoreOptions = {}) => {
  const sent: Sent[] = [];
  const fetch: ConnectionFetch = async (href, init, policy) => {
    const url = new URL(href);
    const authorization = init.headers?.authorization ?? '';
    sent.push({
      url,
      method: init.method,
      authorization,
      body: String(init.body ?? ''),
      maxRedirects: policy.maxRedirects,
    });
    if (url.pathname === '/oauth2/token') {
      return answer(
        href,
        token?.body ?? {
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          expires_in: 1_209_600,
          token_type: 'bearer',
        },
        token?.status ?? 200,
      );
    }
    const override = api?.(url, authorization);
    if (override) {
      return answer(href, override.body, override.status);
    }
    if (url.pathname === '/oauth2/user/info') {
      return answer(href, { data: { merchant: { id: 42, name: 'Acme Dates' } } });
    }
    return answer(href, {
      status: 200,
      data: url.pathname.endsWith('/customers') ? CUSTOMERS : orders,
    });
  };
  const refreshes = () => sent.filter(({ url }) => url.pathname === '/oauth2/token');
  return { sent, transport: { fetch }, refreshes };
};

const credentialStore = (
  secret: Partial<SallaSecret> = {},
  over: Partial<Credentials> = {},
  /** What a renewal elsewhere has stored since these were read. */
  stored?: Partial<SallaSecret>,
): CredentialStore & { held(): Credentials } => {
  let held: Credentials = {
    secret: sallaSecret({ ...SECRET, ...secret }),
    expiresAt: new Date(Date.now() + 14 * DAY),
    ...over,
  };
  return {
    held: () => held,
    read: async () => held,
    latest: async () => {
      if (stored !== undefined) {
        held = { ...held, secret: sallaSecret({ ...SECRET, ...stored }) };
      }
      return held;
    },
    refresh: async (stale, rotate) => {
      if (stale.secret === held.secret) {
        held = await rotate(held, new AbortController().signal);
      }
      return held;
    },
  };
};

const byEmail = { email: { value: EMAIL, verified: true } };
const byPhone = { phone: { value: PHONE, verified: true } };

const query = (customer: CustomerIdentifiers, over: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer,
  recordNumber: null,
  limit: 20,
  ...over,
});

const signal = () => AbortSignal.timeout(2000);

const connect = (stub: ReturnType<typeof stubStore>, credentials = credentialStore()) =>
  createSallaConnector({ credentials, transport: stub.transport });

const found = async (
  stub: ReturnType<typeof stubStore>,
  asked: LookupQuery,
  credentials = credentialStore(),
) => (await lookUpRecords(connect(stub, credentials), asked, signal())).map((record) => record.id);

const expired = (_url: URL, authorization: string) =>
  authorization === 'Bearer access-1'
    ? { status: 401, body: { error: { message: 'Unauthorized' } } }
    : undefined;

describe('whose order it is', () => {
  it.each([
    ['the whole email address', byEmail],
    ['the whole E.164 number', byPhone],
    ['the customer id', { externalId: { value: '7', verified: true } }],
  ])('matches only by %s', async (_name, customer) => {
    expect(await found(stubStore(), query(customer))).toEqual(['100']);
  });

  it.each([
    ['email', byEmail],
    ['phone', byPhone],
  ])('itself keeps only the account that holds the %s, and its orders', async (_name, customer) => {
    // The stand-in answers every customer and every order, whatever was asked.
    const { resolved, records } = await connect(stubStore()).find(query(customer), signal());

    expect(resolved?.map(({ value }) => value)).toEqual(['7']);
    expect(records.map(({ record }) => record.id)).toEqual(['100']);
  });

  it('finds an order by the number the customer knows, not Salla’s key', async () => {
    const stub = stubStore();

    expect(await found(stub, query(byEmail, { recordNumber: '#5100' }))).toEqual(['100']);
    expect(await found(stub, query(byEmail, { recordNumber: '100' }))).toEqual([]);
  });

  it('gives the assistant no other customer’s order by its number', async () => {
    const stub = stubStore();

    const records = await found(
      stub,
      query(byEmail, { purpose: 'assistant', recordNumber: '5101' }),
    );

    expect(records).toEqual([]);
    expect(stub.sent.some(({ url }) => url.searchParams.has('reference_id'))).toBe(false);
  });

  it('sends the phone as digits, and each value as one parameter', async () => {
    const stub = stubStore();

    await found(stub, query({ ...byPhone, email: { value: 'a+b@example.com', verified: true } }));

    const keywords = stub.sent.flatMap(({ url }) => url.searchParams.get('keyword') ?? []);
    expect(keywords.sort()).toEqual(['966501234567', 'a+b@example.com']);
  });

  it('says so when there is nothing to search by', async () => {
    const stub = stubStore();

    await expect(connect(stub).find(query({}), signal())).rejects.toMatchObject({
      code: 'no_identifier',
    });
    expect(stub.sent).toEqual([]);
  });
});

describe('a customer with more orders than one page', () => {
  const sara = CUSTOMERS[0] as (typeof CUSTOMERS)[number];
  const other = { id: 8, email: 'other@example.com', mobile: '1', mobile_code: '+966' };
  const page = (data: unknown[], pagination: unknown) => ({ status: 200, data, pagination });
  /** The newest page lacks order 5999; Salla's number filter answers `byNumber`. */
  const paged = (byNumber: unknown[]) =>
    stubStore({
      api: (url) => {
        if (!url.pathname.endsWith('/orders')) {
          return undefined;
        }
        return {
          status: 200,
          body: url.searchParams.has('reference_id')
            ? page(byNumber, { currentPage: 1, totalPages: 1 })
            : page([order(100, sara)], { currentPage: 1, totalPages: 3 }),
        };
      },
    });
  const named = (purpose: LookupQuery['purpose']) =>
    query(byEmail, { purpose, recordNumber: '5999' });

  it('asks for the newest first, in a page size either documented limit takes', async () => {
    const stub = stubStore();

    await found(stub, query(byEmail));

    const asked = stub.sent.find(({ url }) => url.pathname.endsWith('/orders'));
    expect(asked?.url.searchParams.get('sort_by')).toBe('created_at-desc');
    expect(asked?.url.searchParams.get('per_page')).toBe('30');
  });

  it.each(['agent', 'assistant'] as const)(
    'finds an older order by its number for the %s',
    async (purpose) => {
      expect(await found(paged([order(999, sara)]), named(purpose))).toEqual(['999']);
    },
  );

  it.each([
    ['Salla finds none by the number', 'agent', []],
    ['the number is another customer’s', 'assistant', [order(999, other)]],
  ] as const)('never says there is no such order when %s', async (_name, purpose, byNumber) => {
    await expect(found(paged([...byNumber]), named(purpose))).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
  });

  it('never says there is no such order when the number’s own answer has more pages', async () => {
    const stub = stubStore({
      api: (url) => {
        if (!url.pathname.endsWith('/orders')) {
          return undefined;
        }
        const pages = url.searchParams.has('reference_id') ? 2 : 1;
        return {
          status: 200,
          body: page([order(100, sara)], { currentPage: 1, totalPages: pages }),
        };
      },
    });

    await expect(found(stub, named('agent'))).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
  });

  it.each([
    ['the customer’s orders', query(byEmail)],
    ['a number Salla cannot be asked for', query(byEmail, { recordNumber: 'INV-9' })],
  ])('never says nothing is there when the newest page held none of %s', async (_name, asked) => {
    const stub = stubStore({
      api: (url) =>
        url.pathname.endsWith('/orders')
          ? { status: 200, body: page([order(101, other)], { currentPage: 1, totalPages: 3 }) }
          : undefined,
    });

    await expect(found(stub, asked)).rejects.toMatchObject({ code: 'too_many_to_search' });
  });

  it.each([
    ['`pagination`', { pagination: { currentPage: 1, totalPages: 2 } }],
    ['`cursor`', { cursor: { next: 2 } }],
    ['a full page and neither', {}],
  ])('sees there are more from %s', async (_name, paging) => {
    const full = Array.from({ length: 30 }, (_, index) => order(200 + index, sara));
    const stub = stubStore({
      api: (url) =>
        url.pathname.endsWith('/orders') && !url.searchParams.has('reference_id')
          ? { status: 200, body: { data: full, ...paging } }
          : url.pathname.endsWith('/orders')
            ? { status: 200, body: { data: [] } }
            : undefined,
    });

    await expect(found(stub, named('assistant'))).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
  });

  it.each([
    ['`pagination`', { pagination: { current_page: 1 } }],
    ['`cursor`', { cursor: [] }],
  ])('goes by the page size when %s is written another way', async (_name, paging) => {
    const stub = stubStore({
      api: (url) =>
        url.pathname.endsWith('/orders')
          ? { status: 200, body: { data: [order(100, sara)], ...paging } }
          : undefined,
    });

    expect(await found(stub, query(byEmail))).toEqual(['100']);
  });

  it('follows the customer search past similar addresses on the first page', async () => {
    const stub = stubStore({
      api: (url) => {
        if (!url.pathname.endsWith('/customers')) {
          return undefined;
        }
        const first = url.searchParams.get('page') === null;
        return {
          status: 200,
          body: page(first ? CUSTOMERS.slice(1) : [sara], {
            currentPage: first ? 1 : 2,
            totalPages: 2,
          }),
        };
      },
    });

    expect(await found(stub, query(byEmail))).toEqual(['100']);
  });

  it('never says there are no orders when the customer search was cut short', async () => {
    const stub = stubStore({
      api: (url) =>
        url.pathname.endsWith('/customers')
          ? { status: 200, body: page(CUSTOMERS.slice(1), { currentPage: 1, totalPages: 9 }) }
          : undefined,
    });

    await expect(found(stub, query(byEmail))).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
  });

  it('is an unreadable answer when no order says whose it is', async () => {
    const stub = stubStore({ orders: [order(100, sara, { customer: undefined })] });

    await expect(found(stub, query(byEmail))).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('leaves out items written another way, and keeps the order', async () => {
    const stub = stubStore({ orders: [order(100, sara, { items: [{ title: 'Dates' }] })] });

    const [record] = await lookUpRecords(connect(stub), query(byEmail), signal());

    expect(record?.fields.map(({ key }) => key)).toEqual(['total']);
  });
});

describe('the record', () => {
  it('has the customer’s number, the store’s status label and the time in UTC', async () => {
    const [record] = await lookUpRecords(connect(stubStore()), query(byEmail), signal());

    expect(record).toMatchObject({
      title: '#5100',
      status: 'With us',
      date: '2026-12-10T10:00:00.000Z',
      url: null,
      fields: [
        { key: 'items', value: 'Dates × 2' },
        { key: 'total', value: 'SAR 49.50' },
      ],
    });
  });

  it('is an unreadable answer when the time zone is unknown', async () => {
    const stub = stubStore({
      orders: [
        order(100, CUSTOMERS[0] as (typeof CUSTOMERS)[number], {
          date: { date: '2026-12-10 13:00:00', timezone: 'Mars/Base' },
        }),
      ],
    });

    await expect(found(stub, query(byEmail))).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('what leaves Helpdock', () => {
  it('only reads, only from Salla, with the token, and follows no redirect', async () => {
    const stub = stubStore();

    await found(stub, query(byEmail));

    expect(stub.sent.every(({ method }) => method === 'GET')).toBe(true);
    expect(stub.sent.every(({ url }) => url.origin === 'https://api.salla.dev')).toBe(true);
    expect(stub.sent.every(({ maxRedirects }) => maxRedirects === 0)).toBe(true);
    expect(stub.sent.every(({ authorization }) => authorization === 'Bearer access-1')).toBe(true);
  });
});

describe('the tokens', () => {
  it('are refreshed once when the requests under way are all refused', async () => {
    const stub = stubStore({ api: expired });
    const credentials = credentialStore();

    const records = await found(stub, query({ ...byEmail, ...byPhone }), credentials);

    expect(records).toEqual(['100']);
    expect(stub.refreshes()).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(stub.refreshes()[0]?.body))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: 'client-id-1',
      client_secret: 'client-secret',
    });
  });

  it('are read again, not refreshed, when a renewal elsewhere replaced them', async () => {
    const stub = stubStore({ api: expired });
    const credentials = credentialStore({}, {}, { accessToken: 'access-9' });

    expect(await found(stub, query(byEmail), credentials)).toEqual(['100']);
    expect(stub.refreshes()).toEqual([]);
  });

  it.each([
    [
      'a missing scope',
      {},
      'The access token should have access to one of those scopes: orders.read',
      'missing_access',
    ],
    ['a refresh token already refused', { refused: true }, 'Unauthorized', 'auth_failed'],
  ])('are not refreshed for %s', async (_name, over, message, code) => {
    const stub = stubStore({ api: () => ({ status: 401, body: { error: { message } } }) });

    await expect(found(stub, query(byEmail), credentialStore({}, over))).rejects.toMatchObject({
      code,
    });
    expect(stub.refreshes()).toEqual([]);
  });

  it.each([500, 400, 200])(
    'ask the admin to connect again when a refresh answered %s gives nothing to keep',
    async (status) => {
      const stub = stubStore({ api: expired, token: { status, body: {} } });

      await expect(found(stub, query(byEmail))).rejects.toMatchObject({ code: 'auth_failed' });
    },
  );

  it('keep their refresh token when the request never left', async () => {
    const stub = stubStore({ api: expired });
    const transport: typeof stub.transport = {
      fetch: async (href, init, policy) => {
        if (href === SALLA_TOKEN_URL) {
          throw new SafeFetchError('network-error', 'refused', { unsent: true });
        }
        return stub.transport.fetch(href, init, policy);
      },
    };
    const credentials = credentialStore();

    await expect(
      lookUpRecords(createSallaConnector({ credentials, transport }), query(byEmail), signal()),
    ).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('ask the admin to connect again when the request may have left', async () => {
    const stub = stubStore();
    const transport: typeof stub.transport = {
      fetch: async () => {
        throw new SafeFetchError('timeout', 'no answer');
      },
    };

    await expect(
      renewSalla({ credentials: credentialStore({}, { expiresAt: null }), transport }),
    ).rejects.toMatchObject({ code: 'auth_failed' });
  });

  it('keep their refresh token when the renewal is given up while the name is still resolving', async () => {
    const stored = credentialStore({}, { expiresAt: null });
    const credentials: CredentialStore = {
      ...stored,
      refresh: (stale, rotate) => rotate(stale, AbortSignal.timeout(30)),
    };
    const unresolved = () => new Promise<never>(() => {});

    await expect(
      renewSalla({ credentials, transport: { policy: { lookup: unresolved } } }),
    ).rejects.toMatchObject({ code: 'timeout', unsent: true });
  });

  it('keep their refresh token when Salla says to wait', async () => {
    const stub = stubStore({ api: expired, token: { status: 429 } });

    await expect(found(stub, query(byEmail))).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it.each([
    ['orders.read_write customers.read', 'key_can_write'],
    ['orders.read', 'missing_access'],
    ['customers.read', 'missing_access'],
  ])('are not used when granted “%s”', async (scope, code) => {
    const stub = stubStore();

    await expect(found(stub, query(byEmail), credentialStore({ scope }))).rejects.toMatchObject({
      code,
    });
    expect(stub.sent).toEqual([]);
  });

  it.each([
    [1_900_000_000, '2030-03-17T17:46:40.000Z'],
    [1_209_599, '2027-01-12T11:59:59.000Z'],
  ])('end when `expires` %s says, as a time or a duration', (expires, iso) => {
    expect(sallaExpiry(expires, Date.parse('2026-12-29T12:00:00Z')).toISOString()).toBe(iso);
  });
});

describe('the daily renewal', () => {
  const soon = { expiresAt: new Date(Date.now() + SALLA_RENEW_BEFORE_MS - DAY) };
  const renew = (stub: ReturnType<typeof stubStore>, credentials: CredentialStore) =>
    renewSalla({ credentials, transport: stub.transport });

  it('replaces tokens a few days before they end, and keeps what it is not sent', async () => {
    const stub = stubStore();
    const credentials = credentialStore({}, soon);

    expect(await renew(stub, credentials)).toBe(true);

    expect(JSON.parse(credentials.held().secret)).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      webhookSecret: 'webhook-secret',
      merchantId: 42,
      scope: SECRET.scope,
    });
  });

  it.each([
    ['as digits', { expires_in: '1209600' }, 14 * DAY],
    ['missing', {}, SALLA_ASSUMED_LIFETIME_MS],
    ['unreadable', { expires: 'in a fortnight', scope: 7 }, SALLA_ASSUMED_LIFETIME_MS],
    ['in milliseconds', { expires: Date.now() }, SALLA_ASSUMED_LIFETIME_MS],
  ])('keeps the new tokens when their lifetime is %s', async (_name, lifetime, expected) => {
    const stub = stubStore({
      token: {
        status: 200,
        body: { access_token: 'access-2', refresh_token: 'refresh-2', ...lifetime },
      },
    });
    const credentials = credentialStore({}, soon);

    await renew(stub, credentials);

    expect(JSON.parse(credentials.held().secret)).toMatchObject({
      accessToken: 'access-2',
      scope: SECRET.scope,
    });
    const left = (credentials.held().expiresAt?.getTime() ?? 0) - Date.now();
    expect(Math.abs(left - expected)).toBeLessThan(60_000);
  });

  it.each([
    ['with days left', credentialStore()],
    ['whose refresh token was refused', credentialStore({}, { ...soon, refused: true })],
    ['with no refresh token yet', credentialStore({ refreshToken: undefined }, soon)],
  ])('leaves tokens %s alone', async (_name, credentials) => {
    const stub = stubStore();

    expect(await renew(stub, credentials)).toBe(false);
    expect(stub.sent).toEqual([]);
  });
});

describe('the store’s name at set-up', () => {
  const read = (stub: ReturnType<typeof stubStore>, credentials = credentialStore()) =>
    readSallaShop({ credentials, transport: stub.transport }, signal());

  it.each([
    ['inside `data`', { data: { merchant: { id: 42, name: ' Acme Dates ' } } }],
    ['at the top', { merchant: { id: 42, name: 'Acme Dates' } }],
  ])('is read %s', async (_name, body) => {
    const stub = stubStore({
      api: (url) => (url.pathname.endsWith('/info') ? { status: 200, body } : undefined),
    });

    expect(await read(stub)).toEqual({ name: 'Acme Dates' });
  });

  it('is refused when it is not the store the keys were sent for', async () => {
    await expect(read(stubStore(), credentialStore({ merchantId: 43 }))).rejects.toMatchObject({
      code: 'auth_failed',
    });
  });

  it('says so when what the tokens can do could not be checked', async () => {
    expect(await read(stubStore(), credentialStore({ scope: undefined }))).toMatchObject({
      accessUnchecked: true,
    });
  });

  it('spends no refresh token', async () => {
    const stub = stubStore({ api: expired });

    await expect(read(stub)).rejects.toMatchObject({ code: 'auth_failed' });
    expect(stub.refreshes()).toEqual([]);
  });
});
