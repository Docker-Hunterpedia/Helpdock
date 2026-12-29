import { SafeFetchError, type SafeFetchErrorCode } from '@helpdock/net';
import type { CustomerIdentifiers } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { LookupQuery } from './connector.js';
import type { ConnectionFetch } from './http.js';
import { lookUpRecords, queryFor } from './lookup.js';
import {
  createWooCommerceConnector,
  readWooCommerceShop,
  wooCommerceSecret,
} from './woocommerce.js';

/**
 * A stand-in shop that answers as WooCommerce 11.4 was seen to: `search` is a
 * loose substring match, `include` and lists leave trashed orders out,
 * `customer=0` is every guest, and `customers` finds only the role `customer`
 * unless asked for every role. The same connector runs against a real shop in
 * `scripts/woocommerce/shop.live.ts`.
 */

const BASE = 'https://shop.example.com/store';
const KEY = `ck_${'a'.repeat(40)}`;
const SECRET = `cs_${'b'.repeat(40)}`;
const EMAIL = 'sara@example.com';

interface StubOrder {
  id: number;
  number?: string;
  status?: string;
  date: string;
  customer_id?: number;
  email?: string;
  currency?: string;
  total?: string;
  items?: { name: string; quantity: number }[];
  refunds?: string[];
  meta?: { key: string; value: unknown }[];
}

const order = (o: StubOrder) => ({
  id: o.id,
  number: o.number ?? String(o.id),
  status: o.status ?? 'processing',
  date_created_gmt: o.date,
  customer_id: o.customer_id ?? 0,
  billing: { email: o.email ?? '' },
  currency: o.currency ?? 'USD',
  total: o.total ?? '49.00',
  line_items: o.items ?? [{ name: 'Canvas backpack', quantity: 1 }],
  refunds: (o.refunds ?? []).map((total) => ({ total, reason: 'PRIVATE refund reason' })),
  meta_data: o.meta ?? [],
});

const ORDERS: StubOrder[] = [
  { id: 10, date: '2026-12-10T10:00:00', customer_id: 2, email: EMAIL },
  { id: 12, date: '2026-12-11T10:00:00', customer_id: 2, email: 'gift@example.com' },
  { id: 14, date: '2026-12-12T10:00:00', email: 'Sara@Example.com' },
  { id: 18, date: '2026-12-13T10:00:00', email: 'xsara@example.com' },
  { id: 20, date: '2026-12-14T10:00:00', customer_id: 3, email: EMAIL },
  { id: 22, date: '2026-12-15T10:00:00', status: 'awaiting-pickup', email: EMAIL },
  { id: 38, number: '34', date: '2026-12-16T10:00:00', email: 'other@example.com' },
  { id: 40, date: '2026-12-17T10:00:00', status: 'checkout-draft', email: EMAIL },
];

interface Sent {
  readonly url: URL;
  readonly method: string | undefined;
  readonly headers: Record<string, string>;
  readonly maxRedirects: number | undefined;
}

const answer = (url: string, body: unknown, status = 200) => ({
  status,
  headers: {},
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  url,
  redirects: [],
});

const shop = (orders: StubOrder[] = ORDERS, { statuses = true } = {}) => {
  const sent: Sent[] = [];
  const fetch: ConnectionFetch = async (href, init, policy) => {
    const url = new URL(href);
    sent.push({
      url,
      method: init.method,
      headers: (init.headers ?? {}) as Record<string, string>,
      maxRedirects: policy.maxRedirects,
    });
    const params = url.searchParams;
    const path = url.pathname.replace('/store/wp-json/', '');
    if (path === '') {
      return answer(href, { name: 'Sara&#039;s &amp; Co' });
    }
    if (path === 'wc/v3/customers') {
      // The address belongs to an account that is not of the role `customer`.
      const found = params.get('email')?.toLowerCase() === EMAIL && params.get('role') === 'all';
      return answer(href, found ? [{ id: 2, email: EMAIL }] : []);
    }
    if (path === 'wc/v3/orders/statuses') {
      return statuses
        ? answer(href, [
            { slug: 'processing', name: 'Processing' },
            { slug: 'awaiting-pickup', name: 'Awaiting &amp; pickup' },
          ])
        : answer(href, { code: 'rest_no_route' }, 404);
    }
    const include = params.get('include')?.split(',').map(Number);
    const customer = params.get('customer');
    const search = params.get('search')?.toLowerCase();
    const found = orders
      .filter((o) => include === undefined || include.includes(o.id))
      .filter((o) => customer === null || (o.customer_id ?? 0) === Number(customer))
      .filter((o) => search === undefined || (o.email ?? '').toLowerCase().includes(search))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, Number(params.get('per_page') ?? 10));
    return answer(href, found.map(order));
  };
  return { fetch, sent };
};

const credentials = {
  read: async () => ({ secret: wooCommerceSecret(KEY, SECRET), expiresAt: null }),
};

const connector = (fetch: ConnectionFetch) =>
  createWooCommerceConnector({ baseUrl: `${BASE}/`, credentials, transport: { fetch } });

const lookUp = async (
  customer: CustomerIdentifiers,
  changes: Partial<LookupQuery> = {},
  { fetch } = shop(),
) => {
  const woo = connector(fetch);
  const query = queryFor(
    woo,
    { externalIdIsCustomerId: true },
    { purpose: 'agent', customer, recordNumber: null, limit: 20, ...changes },
  );
  return lookUpRecords(woo, query, AbortSignal.timeout(2000));
};

const byEmail = { email: { value: EMAIL, verified: true } };
const ids = (records: { id: string }[]) => records.map((record) => record.id);

describe('finding a customer’s orders', () => {
  it('by email takes the account’s orders and the guest orders billed to exactly that address', async () => {
    // Not 18 (another address that contains it), not 20 (another account), not 40 (a draft).
    expect(ids(await lookUp(byEmail))).toEqual(['22', '14', '12', '10']);
  });

  it('by customer id takes that account only, and asks nothing by address', async () => {
    const stand = shop();

    const records = await lookUp({ externalId: { value: '2', verified: true } }, {}, stand);

    expect(ids(records)).toEqual(['12', '10']);
    expect(stand.sent.some((s) => s.url.searchParams.has('search'))).toBe(false);
    expect(records.every((record) => record.verified)).toBe(true);
  });

  it.each(['0', 'u_42', '-1', '2.5', '02'])(
    'never sends the customer id %s, which could mean every guest',
    async (value) => {
      const stand = shop();

      await expect(
        lookUp({ externalId: { value, verified: true } }, {}, stand),
      ).rejects.toMatchObject({ code: 'no_identifier' });
      await expect(
        lookUp(
          { externalId: { value, verified: true } },
          { purpose: 'assistant', recordNumber: '10' },
          stand,
        ),
      ).rejects.toMatchObject({ code: 'no_identifier' });
      expect(stand.sent).toEqual([]);
    },
  );

  it('keeps an unverified address unverified', async () => {
    const records = await lookUp({ email: { value: EMAIL, verified: false } });

    expect(records.map((record) => record.verified)).toEqual([false, false, false, false]);
  });

  it('returns at most the newest `limit`', async () => {
    expect(ids(await lookUp(byEmail, { limit: 2 }))).toEqual(['22', '14']);
  });

  it('says nothing is there for an address the shop does not know', async () => {
    expect(await lookUp({ email: { value: 'nobody@example.com', verified: true } })).toEqual([]);
  });
});

describe('finding an order by its shown number', () => {
  const mine: StubOrder[] = [
    { id: 90, number: 'HD-7', date: '2026-12-01T00:00:00', email: EMAIL },
    { id: 91, date: '2026-12-02T00:00:00', email: EMAIL },
  ];

  it('finds the customer’s own order whose number differs from its id', async () => {
    const records = await lookUp(
      byEmail,
      { purpose: 'assistant', recordNumber: '#hd-7' },
      shop(mine),
    );

    expect(records).toMatchObject([{ id: 'HD-7', title: '#HD-7', matched: true }]);
  });

  it('lets a member of staff open another’s order, marked as not matched', async () => {
    const records = await lookUp(byEmail, { recordNumber: '34' });

    expect(records).toMatchObject([{ id: '34', matched: false, verified: false }]);
  });

  it('finds another’s order by number with nothing to identify the customer', async () => {
    expect(await lookUp({}, { recordNumber: '12' })).toMatchObject([{ id: '12', matched: false }]);
  });

  it('never gives the assistant another’s order, nor asks the shop for it', async () => {
    const stand = shop();

    const records = await lookUp(byEmail, { purpose: 'assistant', recordNumber: '34' }, stand);

    expect(records).toEqual([]);
    expect(stand.sent.some((s) => s.url.searchParams.get('include') === '34')).toBe(false);
    expect(stand.sent.some((s) => s.url.searchParams.get('search') === '34')).toBe(false);
  });

  it('does not take the order with that id for the order with that number', async () => {
    // Order 38 is shown as 34; nothing is shown as 38.
    expect(await lookUp({}, { recordNumber: '38' })).toEqual([]);
  });
});

describe('finding guest orders', () => {
  it('is not crowded out by a full page of account orders billed to the address', async () => {
    const accounts = Array.from({ length: 101 }, (_, i) => ({
      id: 100 + i,
      date: '2026-12-20T10:00:00',
      customer_id: 9,
      email: EMAIL,
    }));
    const stand = shop([...accounts, { id: 7, date: '2026-12-01T10:00:00', email: EMAIL }]);

    const records = await lookUp(byEmail, {}, stand);

    expect(records.map((record) => record.id)).toEqual(['7']);
  });
});

describe('a search that stops at a full page', () => {
  const filled = (changes: Partial<StubOrder>): StubOrder[] =>
    Array.from({ length: 100 }, (_, index) => ({
      id: 100 + index,
      date: '2026-12-10T10:00:00',
      ...changes,
    }));
  const unknown = { email: { value: 'sara@example.com', verified: true } };

  it('does not say there are no orders when a page of guest orders matched nobody', async () => {
    const lookalikes = shop(filled({ email: 'xsara@example.com' }));

    await expect(lookUp(unknown, {}, lookalikes)).rejects.toMatchObject({
      code: 'too_many_to_search',
    });
  });

  it.each([
    ['the assistant, among the customer’s own', 'assistant', { customer_id: 2 }],
    ['staff, anywhere in the shop', 'agent', {}],
  ] as const)('does not say there is no such order to %s', async (_name, purpose, changes) => {
    await expect(
      lookUp(unknown, { purpose, recordNumber: '999' }, shop(filled(changes))),
    ).rejects.toMatchObject({ code: 'too_many_to_search' });
  });
});

describe('what a record says', () => {
  const one = async (o: Partial<StubOrder>, purpose: 'agent' | 'assistant' = 'agent') => {
    const [record] = await lookUp(
      byEmail,
      { purpose },
      shop([{ id: 5, date: '2026-12-21T09:30:00', email: EMAIL, ...o }]),
    );
    return record;
  };

  it('is items, total and tracking for the customer, with a staff link to the order', async () => {
    const record = await one({
      items: [
        { name: 'حقيبة قماشية', quantity: 2 },
        { name: 'Mug', quantity: 1 },
      ],
      meta: [
        { key: '_secret_note', value: 'never shown' },
        {
          key: '_wc_shipment_tracking_items',
          value: [
            {
              tracking_provider: 'Aramex',
              tracking_number: '3401772590',
              custom_tracking_link: 'javascript:alert(1)',
            },
            {
              custom_tracking_provider: 'Local post',
              tracking_number: 'LP1',
              custom_tracking_link: 'https://post.example.com/LP1',
            },
          ],
        },
      ],
    });

    expect(record).toMatchObject({
      type: 'Order',
      title: '#5',
      status: 'Processing',
      date: '2026-12-21T09:30:00Z',
      url: 'https://shop.example.com/store/wp-admin/admin.php?page=wc-orders&action=edit&id=5',
    });
    expect(record?.fields).toEqual(
      [
        { key: 'items', label: 'Items', value: 'حقيبة قماشية × 2, Mug × 1' },
        { key: 'total', label: 'Total', value: 'USD 49.00' },
        { label: 'Aramex', value: '3401772590' },
        { label: 'Local post', value: 'LP1' },
        { key: 'trackingLink', label: 'Tracking link', value: 'https://post.example.com/LP1' },
      ].map((expected) => ({ ...expected, audience: 'customer' })),
    );
  });

  it('names a tracking number with no carrier so the card can translate it', async () => {
    const record = await one({
      meta: [{ key: '_wc_shipment_tracking_items', value: [{ tracking_number: 'LP2' }] }],
    });

    expect(record?.fields).toContainEqual(
      expect.objectContaining({ key: 'tracking', value: 'LP2' }),
    );
  });

  it('lets nothing but the tracking entry of what else arrives leave the connector', async () => {
    const stand = shop([
      {
        id: 5,
        date: '2026-12-21T09:30:00',
        email: EMAIL,
        refunds: ['-1.00'],
        items: [
          {
            name: 'Ring',
            quantity: 1,
            meta_data: [{ key: 'engraving', value: 'PRIVATE engraving' }],
          } as { name: string; quantity: number },
        ],
        meta: [
          { key: '_billing_phone', value: 'PRIVATE phone' },
          { key: '_wc_shipment_tracking_items', value: [{ tracking_number: 'LP3' }] },
        ],
      },
    ]);

    const records = await lookUp(byEmail, {}, stand);

    expect(JSON.stringify(records)).toContain('LP3');
    expect(JSON.stringify(records)).not.toContain('PRIVATE');
    const details = stand.sent.find((s) => s.url.searchParams.has('include'));
    expect(details?.url.searchParams.get('include_meta')).toBe('_wc_shipment_tracking_items');
  });

  it('gives the assistant no link into the shop’s admin', async () => {
    expect((await one({}, 'assistant'))?.url).toBeNull();
  });

  it.each([
    ['JPY', '4900.00', 'JPY 4,900'],
    ['KWD', '12.50', 'KWD 12.500'],
    ['points', '7', '7 points'],
  ])('writes a total in %s in that currency’s way', async (currency, total, written) => {
    const record = await one({ currency, total });

    expect(record?.fields).toContainEqual(expect.objectContaining({ value: written }));
  });

  it('says what was refunded', async () => {
    const record = await one({ status: 'refunded', refunds: ['-40.00', '-9.00'] });

    expect(record?.status).toBe('Refunded');
    expect(record?.fields).toContainEqual(
      expect.objectContaining({ key: 'refunded', value: 'USD 49.00' }),
    );
  });

  it('uses the shop’s own label for a status it added', async () => {
    expect((await one({ status: 'awaiting-pickup' }))?.status).toBe('Awaiting & pickup');
  });

  it('still shows an order when the shop lists no labels', async () => {
    const stand = shop([{ id: 5, date: '2026-12-21T09:30:00', email: EMAIL, status: 'on-hold' }], {
      statuses: false,
    });

    expect(await lookUp(byEmail, {}, stand)).toMatchObject([{ status: 'On hold' }]);
  });

  it('cuts a very long list of items to the field’s size', async () => {
    const record = await one({ items: [{ name: 'x'.repeat(900), quantity: 1 }] });

    expect(record?.fields[0]?.value).toHaveLength(500);
  });
});

describe('what is sent', () => {
  it('is only GET, to the shop’s own path, the key in the header and never in the address', async () => {
    const stand = shop();
    await lookUp(byEmail, {}, stand);
    await lookUp({ externalId: { value: '2', verified: true } }, {}, stand);
    await lookUp(byEmail, { recordNumber: '999' }, stand);
    await readWooCommerceShop(
      { baseUrl: BASE, credentials, transport: { fetch: stand.fetch } },
      AbortSignal.timeout(2000),
    );

    expect(stand.sent.length).toBeGreaterThan(8);
    for (const { url, method, headers, maxRedirects } of stand.sent) {
      expect(method).toBe('GET');
      expect(url.href.startsWith(`${BASE}/wp-json/`)).toBe(true);
      expect(url.href).not.toMatch(/c[ks]_/);
      expect(headers.authorization).toBe(
        `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`,
      );
      expect(maxRedirects).toBe(0);
    }
  });

  it('asks only for the fields it reads, so no address, phone, payment or note arrives', async () => {
    const stand = shop();

    await lookUp(byEmail, {}, stand);

    const orderRequests = stand.sent.filter((s) => s.url.pathname.endsWith('/wc/v3/orders'));
    expect(orderRequests.length).toBeGreaterThan(0);
    for (const { url } of orderRequests) {
      expect(url.searchParams.get('_fields')).not.toMatch(
        /phone|address|payment|note|billing(?!\.email)|shipping/,
      );
    }
  });

  it('refuses a shop address without https', async () => {
    const stand = shop();
    const woo = createWooCommerceConnector({
      baseUrl: 'http://shop.example.com',
      credentials,
      transport: { fetch: stand.fetch },
    });

    await expect(
      woo.find(
        { purpose: 'agent', customer: byEmail, recordNumber: null, limit: 5 },
        AbortSignal.timeout(1000),
      ),
    ).rejects.toMatchObject({ code: 'blocked_destination' });
    expect(stand.sent).toEqual([]);
  });
});

describe('when the shop does not answer as a shop', () => {
  const failing = (body: unknown, status: number) => ({
    fetch: (async (url) => answer(url, body, status)) as ConnectionFetch,
    sent: [],
  });
  const throwing = (code: SafeFetchErrorCode) => ({
    fetch: (async () => {
      throw new SafeFetchError(code, 'refused', {});
    }) as ConnectionFetch,
    sent: [],
  });

  it.each([
    ['a wrong key', failing({ code: 'woocommerce_rest_cannot_view' }, 401), 'auth_failed'],
    ['a security plugin’s block page', failing('<h1>Forbidden</h1>', 403), 'auth_failed'],
    ['too many requests', failing('', 429), 'rate_limited'],
    ['permalinks off', failing('<!DOCTYPE html>', 404), 'server_error'],
    ['a page instead of JSON', failing('<!DOCTYPE html>', 200), 'invalid_response'],
    ['JSON of another shape', failing({ message: 'maintenance' }, 200), 'invalid_response'],
    ['a redirect to www or http', throwing('too-many-redirects'), 'invalid_response'],
    ['an enormous answer', throwing('body-too-large'), 'response_too_large'],
  ])('%s is an error, never "no records"', async (_name, stand, code) => {
    await expect(lookUp(byEmail, {}, stand)).rejects.toMatchObject({ code });
  });
});

describe('reading the shop’s name', () => {
  it('reads it with the key and undoes WordPress’s escaping', async () => {
    const stand = shop();

    await expect(
      readWooCommerceShop(
        { baseUrl: BASE, credentials, transport: { fetch: stand.fetch } },
        AbortSignal.timeout(1000),
      ),
    ).resolves.toEqual({ name: "Sara's & Co" });
  });

  it('refuses a key that cannot read before it shows a name', async () => {
    const fetch: ConnectionFetch = async (url) =>
      url.includes('/orders') ? answer(url, {}, 401) : answer(url, { name: 'Shop' });

    await expect(
      readWooCommerceShop(
        { baseUrl: BASE, credentials, transport: { fetch } },
        AbortSignal.timeout(1000),
      ),
    ).rejects.toMatchObject({ code: 'auth_failed' });
  });
});
