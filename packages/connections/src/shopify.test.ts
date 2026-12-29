import { SafeFetchError, type SafeFetchErrorCode } from '@helpdock/net';
import type { CustomerIdentifiers } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { LookupQuery } from './connector.js';
import type { CredentialStore, Credentials } from './credentials.js';
import type { ConnectionFetch } from './http.js';
import { lookUpRecords } from './lookup.js';
import { createShopifyConnector, readShopifyShop, shopifySecret } from './shopify.js';

/**
 * A stand-in written from Shopify's documentation, not from a real shop. It is
 * deliberately loose: an order search answers every order, as Shopify does when
 * it does not know a filter, so only Helpdock's own comparison keeps another
 * customer's order out.
 */

const BASE = 'https://acme.myshopify.com';
const EMAIL = 'sara@example.com';
const HOUR = 3_600_000;

interface StubOrder {
  number: number;
  name?: string;
  date: string;
  email?: string | null;
  customer?: { id: string; email: string | null } | null;
  cancelled?: boolean;
  lines?: { name: string; currentQuantity: number }[];
  fulfillments?: { status: string; company?: string; number?: string; url?: string }[];
}

const ORDERS: StubOrder[] = [
  {
    number: 1001,
    date: '2026-12-10T10:00:00Z',
    email: EMAIL,
    customer: { id: '2', email: EMAIL },
    fulfillments: [
      { status: 'CANCELLED', company: 'Old', number: 'DEAD', url: 'https://old.example/t' },
      { status: 'SUCCESS', company: 'DHL', number: 'JD01', url: 'https://dhl.example/JD01' },
    ],
  },
  // Sent to another address, but the customer's account placed it.
  {
    number: 1002,
    date: '2026-12-11T10:00:00Z',
    email: 'gift@example.com',
    customer: { id: '2', email: EMAIL },
  },
  // A guest order.
  { number: 1003, date: '2026-12-12T10:00:00Z', email: 'Sara@Example.com', customer: null },
  { number: 1004, date: '2026-12-13T10:00:00Z', email: 'xsara@example.com', customer: null },
  // Another account, billed to this address.
  {
    number: 1005,
    date: '2026-12-14T10:00:00Z',
    email: EMAIL,
    customer: { id: '3', email: 'other@example.com' },
  },
  {
    number: 34,
    name: 'EN34-A',
    date: '2026-12-15T10:00:00Z',
    email: 'other@example.com',
    customer: null,
    cancelled: true,
  },
];

const gid = (number: number) => `gid://shopify/Order/${9000 + number}`;

const customerNode = (customer: { id: string; email: string | null }) => ({
  legacyResourceId: customer.id,
  defaultEmailAddress: customer.email === null ? null : { emailAddress: customer.email },
});

const node = (order: StubOrder) => ({
  id: gid(order.number),
  legacyResourceId: String(9000 + order.number),
  name: order.name ?? `#${order.number}`,
  number: order.number,
  createdAt: order.date,
  email: order.email ?? null,
  customer: order.customer ? customerNode(order.customer) : null,
  cancelledAt: order.cancelled ? order.date : null,
  displayFulfillmentStatus: 'IN_PROGRESS',
  currentTotalPriceSet: { presentmentMoney: { amount: '12.5', currencyCode: 'KWD' } },
  totalRefundedSet: { presentmentMoney: { amount: '0.0', currencyCode: 'KWD' } },
  lineItems: {
    nodes: order.lines ?? [{ name: 'Canvas backpack', currentQuantity: 2 }],
    pageInfo: { hasNextPage: false },
  },
  fulfillments: (order.fulfillments ?? []).map(({ status, company, number, url }) => ({
    status,
    trackingInfo: [{ company: company ?? null, number: number ?? null, url: url ?? null }],
  })),
});

interface Sent {
  readonly url: URL;
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly maxRedirects: number | undefined;
}

interface GraphQl {
  readonly query: string;
  readonly variables: {
    search?: string | null;
    after?: string | null;
    email?: string;
    ids?: string[];
  };
}

interface ShopOptions {
  orders?: StubOrder[];
  scope?: string;
  tokenStatus?: number;
  /** Answers instead of the GraphQL stand-in. */
  graphql?:
    | ((request: GraphQl, token: string) => { status?: number; body: unknown } | undefined)
    | undefined;
}

const answer = (url: string, body: unknown, status = 200) => ({
  status,
  headers: {},
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  url,
  redirects: [],
});

const shop = ({
  orders = ORDERS,
  scope = 'read_customers,read_orders',
  tokenStatus = 200,
  graphql,
}: ShopOptions = {}) => {
  const sent: Sent[] = [];
  let tokens = 0;
  const fetch: ConnectionFetch = async (href, init, policy) => {
    const url = new URL(href);
    sent.push({
      url,
      body: String(init.body),
      headers: (init.headers ?? {}) as Record<string, string>,
      maxRedirects: policy.maxRedirects,
    });
    if (url.pathname === '/admin/oauth/access_token') {
      tokens += 1;
      return answer(
        href,
        { access_token: `token-${tokens}`, scope, expires_in: 86_399 },
        tokenStatus,
      );
    }
    const request = JSON.parse(String(init.body)) as GraphQl;
    const token = (init.headers as Record<string, string>)['x-shopify-access-token'] ?? '';
    const override = graphql?.(request, token);
    if (override) {
      return answer(href, override.body, override.status);
    }
    const operation = request.query.split(/[\s(]+/)[1];
    if (operation === 'Customer') {
      const found = orders.find((order) => order.customer?.email === request.variables.email);
      return answer(href, {
        data: { customerByIdentifier: found?.customer ? customerNode(found.customer) : null },
      });
    }
    if (operation === 'Orders') {
      const pageInfo = { hasNextPage: false, endCursor: null };
      return answer(href, { data: { orders: { nodes: orders.map(node), pageInfo } } });
    }
    if (operation === 'Details') {
      const wanted = request.variables.ids ?? [];
      return answer(href, {
        data: { nodes: orders.filter((order) => wanted.includes(gid(order.number))).map(node) },
      });
    }
    return answer(href, { data: { shop: { name: 'Acme Outlet' } } });
  };
  return { sent, transport: { fetch }, tokenRequests: () => tokens };
};

const APP = { clientId: 'client-id-0123456789', clientSecret: 'client-secret-0123456789' };

/** The api's store keeps one row; this keeps one value. */
const store = (
  start: Credentials = {
    secret: shopifySecret({ ...APP, accessToken: 'held', allOrders: false }),
    expiresAt: new Date(Date.now() + HOUR),
  },
): CredentialStore & { held(): Credentials } => {
  let held = start;
  return {
    held: () => held,
    read: async () => held,
    latest: async () => held,
    refresh: async (_stale, rotate) => {
      held = await rotate(held, new AbortController().signal);
      return held;
    },
  };
};

const fresh = () => store({ secret: shopifySecret(APP), expiresAt: null });

const query = (customer: CustomerIdentifiers, over: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer,
  recordNumber: null,
  limit: 20,
  ...over,
});

const byEmail = { email: { value: EMAIL, verified: true } };

const connect = (stub: ReturnType<typeof shop>, credentials = store()) =>
  createShopifyConnector({ baseUrl: BASE, credentials, transport: stub.transport });

const signal = () => AbortSignal.timeout(2000);

const numbers = async (stub: ReturnType<typeof shop>, asked: LookupQuery) =>
  // The stand-in's `legacyResourceId` is 9000 more than the order's number.
  (await lookUpRecords(connect(stub), asked, signal())).map((record) =>
    String(Number(record.id) - 9000),
  );

describe('whose order it is', () => {
  it('keeps the orders of the account and the guest orders of exactly that address', async () => {
    expect(await numbers(shop(), query(byEmail))).toEqual(['1003', '1002', '1001']);
  });

  it('finds an account’s orders by its Shopify customer id alone', async () => {
    const asked = query({ externalId: { value: '3', verified: true } });

    expect(await numbers(shop(), asked)).toEqual(['1005']);
  });

  it('opens another customer’s order by number for staff only, marked as not theirs', async () => {
    const asked = query(byEmail, { recordNumber: '#34' });

    const [staff] = await lookUpRecords(connect(shop()), asked, signal());
    const stub = shop();
    const assistant = await numbers(stub, { ...asked, purpose: 'assistant' });

    expect(staff).toMatchObject({ title: 'EN34-A', matched: false, status: 'Cancelled' });
    expect(assistant).toEqual([]);
    // It never even asks the shop for a number outside the customer's own orders.
    expect(stub.sent.filter(({ body }) => body.includes('name:'))).toEqual([]);
  });

  it.each(['EN34-A', 'en34-a', '34'])('finds the order named EN34-A by %s', async (number) => {
    expect(await numbers(shop(), query({}, { recordNumber: number }))).toEqual(['34']);
  });
});

describe('the record', () => {
  it('takes tracking from fulfilments that stand, and links into the admin for staff', async () => {
    const records = await lookUpRecords(
      connect(shop()),
      query(byEmail, { recordNumber: '1001' }),
      signal(),
    );

    expect(records[0]).toMatchObject({
      id: '10001',
      title: '#1001',
      status: 'In progress',
      url: 'https://acme.myshopify.com/admin/orders/10001',
      verified: true,
      fields: [
        { key: 'items', value: 'Canvas backpack × 2' },
        { key: 'total', value: 'KWD 12.500' },
        { label: 'DHL', value: 'JD01' },
        { key: 'trackingLink', value: 'https://dhl.example/JD01' },
      ],
    });
  });

  it('lists what is left of an edited or refunded order, without the removed lines', async () => {
    const lines = [
      { name: 'Canvas backpack', currentQuantity: 1 },
      { name: 'Returned mug', currentQuantity: 0 },
    ];
    const stub = shop({ orders: [{ ...(ORDERS[0] as StubOrder), lines }] });

    const [record] = await lookUpRecords(connect(stub), query(byEmail), signal());

    expect(record?.fields.find(({ key }) => key === 'items')?.value).toBe('Canvas backpack × 1');
    const asked = stub.sent.find(({ body }) => body.includes('query Details'))?.body;
    expect(asked).toContain('currentTotalPriceSet');
    expect(asked).toContain('currentQuantity');
  });

  it('keeps two orders that share a number apart', async () => {
    const [first, second] = ORDERS as [StubOrder, StubOrder];
    const stub = shop({
      orders: [first, { ...second, number: 1001 }],
      graphql: (request) =>
        request.query.startsWith('query Details')
          ? {
              body: {
                data: {
                  nodes: [node(first), { ...node(second), number: 1001, name: '#1001' }],
                },
              },
            }
          : undefined,
    });

    const records = await lookUpRecords(connect(stub), query(byEmail), signal());

    expect(new Set(records.map(({ id }) => id)).size).toBe(2);
  });

  it('says it only saw 60 days, and not when the app may read every order', async () => {
    const limited = await connect(shop()).find(query(byEmail), signal());
    const all = await connect(
      shop({ scope: 'read_customers,read_orders,read_all_orders' }),
      fresh(),
    ).find(query(byEmail), signal());

    expect(limited.windowDays).toBe(60);
    expect(all.windowDays).toBeUndefined();
  });
});

describe('a search by email that runs over many pages', () => {
  const [mine] = ORDERS as [StubOrder];
  const theirs: StubOrder = {
    number: 2000,
    date: '2026-12-20T10:00:00Z',
    email: 'xsara@example.com',
    customer: null,
  };
  /** Pages of somebody else's orders, with the customer's own on the page given, if any. */
  const paged = (ownPage: number | null) =>
    shop({
      orders: [mine, theirs],
      graphql: ({ query: document, variables }) => {
        if (document.startsWith('query Customer')) {
          return { body: { data: { customerByIdentifier: null } } };
        }
        if (!document.startsWith('query Orders')) {
          return undefined;
        }
        const page = Number(variables.after ?? 0);
        const nodes = [node(page === ownPage ? { ...mine, customer: null } : theirs)];
        const pageInfo = { hasNextPage: true, endCursor: String(page + 1) };
        return { body: { data: { orders: { nodes, pageInfo } } } };
      },
    });

  it('reads on past other people’s orders', async () => {
    expect(await numbers(paged(2), query(byEmail))).toEqual(['1001']);
  });

  it('never answers that there are none when it stopped before the end', async () => {
    const stub = paged(null);

    await expect(connect(stub).find(query(byEmail), signal())).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
    expect(stub.sent.filter(({ body }) => body.includes('query Orders'))).toHaveLength(3);
  });
});

describe('what leaves Helpdock', () => {
  it('sends only queries, only to the shop, and follows no redirect', async () => {
    const stub = shop();

    await lookUpRecords(connect(stub, fresh()), query(byEmail), signal());

    const graphql = stub.sent.filter(({ url }) => url.pathname.endsWith('graphql.json'));
    expect(graphql.length).toBeGreaterThan(2);
    expect(graphql.every(({ body }) => /^\{"query":"query /.test(body))).toBe(true);
    expect(
      stub.sent.every(
        ({ url, maxRedirects }) => url.host === 'acme.myshopify.com' && maxRedirects === 0,
      ),
    ).toBe(true);
    expect(graphql[0]?.url.pathname).toBe('/admin/api/2026-10/graphql.json');
  });

  it.each([
    'https://acme.example.com',
    'https://acme.myshopify.com.evil.example',
    'https://acme.myshopify.com/path',
    'https://user@acme.myshopify.com',
    'https://acme.myshopify.com:8443',
    'http://acme.myshopify.com',
  ])('sends nothing to %s', async (baseUrl) => {
    const stub = shop();
    const connector = createShopifyConnector({
      baseUrl,
      credentials: fresh(),
      transport: stub.transport,
    });

    await expect(connector.find(query(byEmail), signal())).rejects.toMatchObject({
      code: 'blocked_destination',
    });
    expect(stub.sent).toEqual([]);
  });

  it('keeps a hostile value inside its quoted search phrase', async () => {
    const stub = shop();
    const hostile = 'a\\" OR email:*@example.com';

    await lookUpRecords(connect(stub), query({}, { recordNumber: hostile }), signal());

    const [first] = stub.sent.map(({ body }) => (JSON.parse(body) as GraphQl).variables.search);
    expect(first).toBe('name:"a\\\\\\" or email:*@example.com"');
  });

  it.each(['0', '7 OR customer_id:*', '-1', 'abc'])(
    'searches nothing for the customer id %s',
    async (value) => {
      const stub = shop();
      const asked = query({ externalId: { value, verified: true } });

      await expect(connect(stub).find(asked, signal())).rejects.toMatchObject({
        code: 'no_identifier',
      });
      expect(stub.sent).toEqual([]);
    },
  );
});

describe('the token', () => {
  it('asks for one with the client credentials grant and keeps it', async () => {
    const stub = shop();
    const credentials = fresh();

    await connect(stub, credentials).find(query(byEmail), signal());

    const [token] = stub.sent;
    expect(Object.fromEntries(new URLSearchParams(token?.body))).toEqual({
      grant_type: 'client_credentials',
      client_id: APP.clientId,
      client_secret: APP.clientSecret,
    });
    expect(JSON.parse(credentials.held().secret)).toMatchObject({ accessToken: 'token-1' });
  });

  it('does not ask while the held one is good, and does shortly before it ends', async () => {
    const good = shop();
    const ending = shop();
    const nearlyOver = store({
      secret: shopifySecret({ ...APP, accessToken: 'old' }),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await connect(good).find(query(byEmail), signal());
    await connect(ending, nearlyOver).find(query(byEmail), signal());

    expect(good.tokenRequests()).toBe(0);
    expect(ending.tokenRequests()).toBe(1);
  });

  it('replaces a revoked token once', async () => {
    const stub = shop({
      graphql: (_request, token) => (token === 'held' ? { status: 401, body: {} } : undefined),
    });

    expect(await numbers(stub, query(byEmail))).toEqual(['1003', '1002', '1001']);
  });

  it('gives up when the new token is refused too', async () => {
    const stub = shop({ graphql: () => ({ status: 401, body: {} }) });

    await expect(connect(stub).find(query(byEmail), signal())).rejects.toMatchObject({
      code: 'auth_failed',
    });
  });

  it.each([
    [{ tokenStatus: 400 }, 'auth_failed'],
    [{ tokenStatus: 401 }, 'auth_failed'],
    [{ scope: 'read_customers,read_orders,write_products' }, 'key_can_write'],
    [{ scope: 'read_customers,write_orders' }, 'key_can_write'],
    [{ scope: 'read_customers,read_orders,unauthenticated_write_checkouts' }, 'key_can_write'],
    [{ scope: 'read_orders' }, 'missing_access'],
    [{ scope: 'read_customers' }, 'missing_access'],
  ] as const)('refuses %o as %s, and keeps no token', async (options, code) => {
    const credentials = fresh();

    await expect(
      connect(shop(options), credentials).find(query(byEmail), signal()),
    ).rejects.toMatchObject({ code });
    expect(credentials.held().secret).not.toContain('token-');
  });
});

describe('answers that are not to be used', () => {
  const failing = (graphql: ShopOptions['graphql']) =>
    lookUpRecords(connect(shop({ graphql })), query(byEmail), signal());

  const errors = (message: string, code?: string) => () => ({
    body: {
      data: { orders: { nodes: ORDERS.map(node) }, customerByIdentifier: null },
      errors: [{ message, ...(code === undefined ? {} : { extensions: { code } }) }],
    },
  });

  it.each([
    ['Throttled', 'THROTTLED', 'rate_limited'],
    ['Access denied for orders field.', 'ACCESS_DENIED', 'missing_access'],
    ['This app is not approved to use the email field.', undefined, 'missing_access'],
    ['Something broke', 'INTERNAL_SERVER_ERROR', 'server_error'],
  ])(
    'reads "%s" sent with HTTP 200 as %s %s, using none of the data',
    async (message, code, expected) => {
      await expect(failing(errors(message, code))).rejects.toMatchObject({ code: expected });
    },
  );

  it.each([
    [{ status: 429, body: {} }, 'rate_limited'],
    [{ status: 500, body: {} }, 'server_error'],
    [{ status: 200, body: '<html>' }, 'invalid_response'],
    [{ status: 200, body: { data: { orders: { nodes: [{ id: 'x' }] } } } }, 'invalid_response'],
  ])('reads %o as %s', async (response, code) => {
    await expect(failing(() => response)).rejects.toMatchObject({ code });
  });

  it.each([
    ['body-too-large', 'response_too_large'],
    ['timeout', 'timeout'],
    ['network-error', 'unreachable'],
    ['redirect-blocked', 'invalid_response'],
  ] as const)('reads a fetch failing with %s as %s', async (failure: SafeFetchErrorCode, code) => {
    const connector = createShopifyConnector({
      baseUrl: BASE,
      credentials: store(),
      transport: {
        fetch: async () => {
          throw new SafeFetchError(failure, 'nothing about the customer');
        },
      },
    });

    await expect(connector.find(query(byEmail), signal())).rejects.toMatchObject({ code });
  });
});

describe('a shop that is forbidden', () => {
  it('is not read as a refused secret, and asks for no new token', async () => {
    const stub = shop({ graphql: () => ({ status: 403, body: {} }) });

    await expect(connect(stub).find(query(byEmail), signal())).rejects.toMatchObject({
      code: 'server_error',
    });
    expect(stub.tokenRequests()).toBe(0);
  });
});

describe('checking the shop at setup', () => {
  it('gives the shop’s name and says how far back the key reads', async () => {
    const stub = shop();

    const identity = await readShopifyShop(
      { baseUrl: BASE, credentials: fresh(), transport: stub.transport },
      signal(),
    );

    expect(identity).toEqual({ name: 'Acme Outlet', recentOnlyDays: 60 });
    expect(stub.sent.at(-1)?.body).toContain('customers(first: 1)');
  });
});
