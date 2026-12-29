import {
  type CustomerRecord,
  normaliseEmail,
  type RecordField,
  type RecordFieldKey,
} from '@helpdock/schemas';
import { z } from 'zod';
import type {
  Connector,
  FoundRecord,
  LookupQuery,
  RecordOwner,
  ResolvedIdentifier,
} from './connector.js';
import type { CredentialStore } from './credentials.js';
import { ConnectionError } from './errors.js';
import { type ConnectionTransport, requestJson } from './http.js';
import { LOOKUP_TIMEOUT_MS } from './lookup.js';

/**
 * A WooCommerce shop through its REST API (M24-03), with a read-only key. The
 * facts this relies on were checked against a real shop; they are tabled in
 * `docs/in-development/M24-connected-systems.md` and re-checked by
 * `scripts/woocommerce/run.sh`.
 *
 * Only `GET` requests exist here, the key travels in the `Authorization` header
 * alone, and every answer is asked for with `_fields`, so a customer's address,
 * phone, payment details and order notes are not asked for.
 *
 * The API cannot narrow inside two lists, though: whole line items (with their
 * own meta, which can hold what a customer typed about a product) and refunds
 * (with their reason) arrive, and are discarded as they are read. Order meta is
 * narrowed to the tracking entry with `include_meta`; a shop too old to know it
 * sends the rest, which is discarded too.
 */

export const WOOCOMMERCE_SEARCHES_BY = ['externalId', 'email'] as const;
export const WOOCOMMERCE_MAX_BYTES = 1024 * 1024;
/** The most orders one page of the shop's API holds. */
const PAGE = 100;

/** How the key and secret are kept in `secret_encrypted`. */
export const wooCommerceSecret = (consumerKey: string, consumerSecret: string): string =>
  `${consumerKey}:${consumerSecret}`;

/** `baseUrl` may carry a path: WordPress installed in a subfolder. */
export const wooCommerceUrl = (baseUrl: string, path: string): URL =>
  new URL(`${baseUrl.replace(/\/+$/, '')}/${path}`);

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** WordPress stores the site's name, and some plugins their labels, HTML-escaped. */
const decodeEntities = (text: string): string =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (!entity.startsWith('#')) {
      return ENTITIES[entity.toLowerCase()] ?? whole;
    }
    const code =
      entity[1]?.toLowerCase() === 'x'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const idSchema = z.number().int().positive();
const summarySchema = z.object({
  id: idSchema,
  number: z.coerce.string(),
  status: z.string(),
  date_created_gmt: z.string(),
  customer_id: z.number().int().min(0),
  billing: z.object({ email: z.string() }).partial().optional(),
});
type Summary = z.infer<typeof summarySchema>;

const orderSchema = summarySchema.extend({
  currency: z.string(),
  total: z.string(),
  line_items: z.array(z.object({ name: z.string(), quantity: z.number() })),
  refunds: z.array(z.object({ total: z.string() })).default([]),
  meta_data: z.array(z.object({ key: z.string(), value: z.unknown() })).default([]),
});
type Order = z.infer<typeof orderSchema>;

const SUMMARY_FIELDS = 'id,number,status,date_created_gmt,customer_id,billing.email';
const ORDER_FIELDS = `${SUMMARY_FIELDS},currency,total,line_items,refunds,meta_data`;

const customersSchema = z.array(z.object({ id: idSchema, email: z.string() }));
const statusesSchema = z.array(z.object({ slug: z.string(), name: z.string() }));

/** Orders nobody placed yet: WooCommerce's checkout drafts. */
const DRAFTS: ReadonlySet<string> = new Set(['auto-draft', 'checkout-draft', 'trash']);

/** WooCommerce Shipment Tracking's order meta, which Advanced Shipment Tracking also writes. */
const TRACKING_META = '_wc_shipment_tracking_items';
const trackingSchema = z.array(
  z
    .object({
      tracking_provider: z.string(),
      custom_tracking_provider: z.string(),
      tracking_number: z.string(),
      custom_tracking_link: z.string(),
    })
    .partial(),
);
const MAX_SHIPMENTS = 3;

export interface WooCommerceOptions {
  readonly baseUrl: string;
  readonly credentials: Pick<CredentialStore, 'read'>;
  readonly transport?: ConnectionTransport;
}

/** One authorised `GET`. There is no way to send anything else. */
type Get = (path: string, params?: Record<string, string>) => Promise<unknown>;

const client = async (
  { baseUrl, credentials, transport = {} }: WooCommerceOptions,
  signal: AbortSignal,
): Promise<Get> => {
  const { secret } = await credentials.read();
  const authorization = `Basic ${Buffer.from(secret).toString('base64')}`;
  return (path, params = {}) => {
    const url = wooCommerceUrl(baseUrl, path);
    url.search = new URLSearchParams(params).toString();
    return requestJson(
      url.href,
      {
        method: 'GET',
        headers: {
          authorization,
          accept: 'application/json',
          'user-agent': 'Helpdock-Connections/1',
        },
      },
      { transport, maxBodyBytes: WOOCOMMERCE_MAX_BYTES, signal, timeoutMs: LOOKUP_TIMEOUT_MS },
    );
  };
};

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ConnectionError('invalid_response');
  }
  return parsed.data;
};

const orders = async <T>(
  get: Get,
  schema: z.ZodType<T>,
  fields: string,
  params: Record<string, string>,
): Promise<T[]> =>
  parse(z.array(schema), await get('wp-json/wc/v3/orders', { _fields: fields, ...params }));

const summaries = (get: Get, params: Record<string, string>): Promise<Summary[]> =>
  orders(get, summarySchema, SUMMARY_FIELDS, params);

const sameEmail = (left: string, right: string): boolean => {
  const [a, b] = [normaliseEmail(left), normaliseEmail(right)];
  return a.ok && b.ok && a.value === b.value;
};

interface Own {
  readonly orders: Summary[];
  readonly resolved: ResolvedIdentifier[];
}

/** The shop's account with exactly this address, if it has one. */
const accountOf = async (get: Get, email: string): Promise<ResolvedIdentifier[]> => {
  const customers = parse(
    customersSchema,
    await get('wp-json/wc/v3/customers', { email, role: 'all', _fields: 'id,email' }),
  );
  return customers
    .filter((customer) => sameEmail(customer.email, email))
    .map((customer) => ({
      kind: 'externalId',
      value: String(customer.id),
      from: 'email',
      customer: { email: customer.email },
    }));
};

/**
 * Guest orders billed to exactly this address. The shop's `search` is a
 * substring match over names, addresses and item names, so everything else it
 * returns is dropped here. An order placed from an account belongs to that
 * account, whatever address it was billed to; `customer=0` keeps those from
 * filling the page before a guest order is reached.
 */
const guestOrders = async (get: Get, email: string): Promise<Summary[]> =>
  (await summaries(get, { search: email, customer: '0', per_page: String(PAGE) })).filter(
    (order) => order.customer_id === 0 && sameEmail(order.billing?.email ?? '', email),
  );

/** 0 would ask the shop for every guest's orders, so only a real account id is sent. */
const isAccountId = (value: string): boolean => /^[1-9]\d{0,18}$/.test(value);

const ownOrders = async (get: Get, query: LookupQuery): Promise<Own> => {
  const { email, externalId } = query.customer;
  const perAccount = String(query.recordNumber === null ? Math.min(query.limit, PAGE) : PAGE);
  const [resolved, guest] =
    email === undefined
      ? [[], []]
      : await Promise.all([accountOf(get, email.value), guestOrders(get, email.value)]);
  const accounts = new Set(
    [externalId?.value, ...resolved.map((account) => account.value)].filter(
      (id): id is string => id !== undefined && isAccountId(id),
    ),
  );
  const owned = await Promise.all(
    [...accounts].map((customer) => summaries(get, { customer, per_page: perAccount })),
  );
  return { orders: [...owned.flat(), ...guest], resolved };
};

const comparableNumber = (value: string): string => value.trim().replace(/^#/, '').toLowerCase();

/**
 * The order shown to customers as `number`. A plugin may number orders apart
 * from their ids, and the API has no search by number, so: among the customer's
 * own orders, and then, for a member of staff, by id, by the shop's search and
 * among the newest hundred.
 */
const byNumber = async (
  get: Get,
  query: LookupQuery,
  own: readonly Summary[],
  number: string,
): Promise<Summary[]> => {
  const wanted = comparableNumber(number);
  const named = (list: readonly Summary[]) =>
    list.filter((order) => comparableNumber(order.number) === wanted);
  const mine = named(own);
  if (mine.length > 0 || query.purpose === 'assistant' || wanted === '') {
    return mine;
  }
  const attempts: Record<string, string>[] = [
    ...(isAccountId(wanted) ? [{ include: wanted }] : []),
    { search: wanted, per_page: String(PAGE) },
    { per_page: String(PAGE) },
  ];
  for (const params of attempts) {
    const found = named(await summaries(get, params));
    if (found.length > 0) {
      return found;
    }
  }
  return [];
};

const statusLabels = async (get: Get): Promise<ReadonlyMap<string, string>> => {
  try {
    const statuses = parse(statusesSchema, await get('wp-json/wc/v3/orders/statuses'));
    return new Map(statuses.map(({ slug, name }) => [slug, decodeEntities(name)]));
  } catch (error) {
    // An older shop has no list of labels; its orders are still worth showing.
    if (error instanceof ConnectionError) {
      return new Map();
    }
    throw error;
  }
};

const fromSlug = (slug: string): string => {
  const words = slug.replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** In the currency's own decimals: `JPY 4,900`, `KWD 12.500`. */
const money = (amount: string, currency: string): string => {
  const value = Number(amount);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    })
      .format(value)
      .replace(/\u00a0/g, ' ');
  } catch {
    // A shop's own currency code that is not three letters.
    return `${amount} ${currency}`;
  }
};

const field = (label: string, value: string, key?: RecordFieldKey): RecordField => ({
  ...(key === undefined ? {} : { key }),
  label: clip(label, 60),
  value: clip(value, 500),
  audience: 'customer',
});

const trackingFields = (order: Order): RecordField[] => {
  const meta = order.meta_data.find(({ key }) => key === TRACKING_META);
  const shipments = trackingSchema.safeParse(meta?.value);
  if (!shipments.success) {
    return [];
  }
  return shipments.data.slice(0, MAX_SHIPMENTS).flatMap((shipment) => {
    const number = shipment.tracking_number?.trim() ?? '';
    const carrier = decodeEntities(
      shipment.custom_tracking_provider?.trim() || shipment.tracking_provider?.trim() || '',
    );
    const link = shipment.custom_tracking_link?.trim() ?? '';
    return [
      // With a carrier, its name is the label: that is the shop's word, not ours.
      ...(number === ''
        ? []
        : [carrier === '' ? field('Tracking number', number, 'tracking') : field(carrier, number)]),
      ...(/^https?:\/\//i.test(link) ? [field('Tracking link', link, 'trackingLink')] : []),
    ];
  });
};

const recordFields = (order: Order): RecordField[] => {
  const items = order.line_items.map(({ name, quantity }) => `${name} × ${quantity}`).join(', ');
  const refunded = order.refunds.reduce((sum, refund) => sum + Math.abs(Number(refund.total)), 0);
  return [
    ...(items === '' ? [] : [field('Items', items, 'items')]),
    field('Total', money(order.total, order.currency), 'total'),
    ...(refunded > 0
      ? [field('Refunded', money(String(refunded), order.currency), 'refunded')]
      : []),
    ...trackingFields(order),
  ];
};

const ownerOf = (order: Order): RecordOwner | null => {
  if (order.customer_id > 0) {
    return { externalId: String(order.customer_id) };
  }
  const email = order.billing?.email ?? '';
  return email === '' ? null : { email };
};

/** WooCommerce gives UTC without saying so. */
const utc = (date: string): string => `${date}Z`;

const toRecord = (
  order: Order,
  baseUrl: string,
  labels: ReadonlyMap<string, string>,
): CustomerRecord => {
  // Both order storages answer this address: the older one redirects from it.
  const admin = wooCommerceUrl(baseUrl, 'wp-admin/admin.php');
  admin.search = `page=wc-orders&action=edit&id=${order.id}`;
  return {
    id: clip(order.number, 100),
    type: 'Order',
    title: clip(`#${order.number}`, 200),
    status: clip(labels.get(order.status) ?? fromSlug(order.status), 60),
    date: utc(order.date_created_gmt),
    url: admin.href,
    fields: recordFields(order),
  };
};

/** The newest `limit` of the orders found, each once. */
const newest = (found: readonly Summary[], limit: number): string[] =>
  [...new Map(found.map((order) => [order.id, order])).values()]
    .filter((order) => !DRAFTS.has(order.status))
    .sort((a, b) => b.date_created_gmt.localeCompare(a.date_created_gmt))
    .slice(0, limit)
    .map((order) => String(order.id));

export const createWooCommerceConnector = (options: WooCommerceOptions): Connector => ({
  searchesBy: WOOCOMMERCE_SEARCHES_BY,
  attributesRecords: true,
  async find(query, signal) {
    const { email, externalId } = query.customer;
    // A customer id that is not one of this shop's numbers searches nothing,
    // which is not the same as finding nothing. Staff may still open a number.
    if (
      !(query.purpose === 'agent' && query.recordNumber !== null) &&
      email === undefined &&
      !isAccountId(externalId?.value ?? '')
    ) {
      throw new ConnectionError('no_identifier');
    }
    const get = await client(options, signal);
    const own = await ownOrders(get, query);
    const matches =
      query.recordNumber === null
        ? own.orders
        : await byNumber(get, query, own.orders, query.recordNumber);
    const ids = newest(matches, Math.min(query.limit, PAGE));
    if (ids.length === 0) {
      return { records: [], resolved: own.resolved };
    }
    const [details, labels] = await Promise.all([
      orders(get, orderSchema, ORDER_FIELDS, {
        include_meta: TRACKING_META,
        include: ids.join(','),
        per_page: String(ids.length),
      }),
      statusLabels(get),
    ]);
    const records: FoundRecord[] = details.map((order) => ({
      record: toRecord(order, options.baseUrl, labels),
      owner: ownerOf(order),
    }));
    return { records, resolved: own.resolved };
  },
});

/**
 * The shop's own name, read with the key: what the admin is shown before the
 * key is used. The orders request is what proves the key reads this shop; the
 * name itself is public.
 *
 * @throws {ConnectionError}
 */
export const readWooCommerceShop = async (
  options: WooCommerceOptions,
  signal: AbortSignal,
): Promise<{ name: string }> => {
  const get = await client(options, signal);
  await orders(get, z.object({ id: idSchema }), 'id', { per_page: '1' });
  const site = parse(z.object({ name: z.string() }), await get('wp-json/', { _fields: 'name' }));
  return { name: clip(decodeEntities(site.name).trim(), 200) };
};
