import {
  type CustomerRecord,
  normaliseEmail,
  type RecordField,
  shopifyHost,
} from '@helpdock/schemas';
import { z } from 'zod';
import type {
  Connector,
  FoundRecord,
  LookupQuery,
  RecordOwner,
  ResolvedIdentifier,
} from './connector.js';
import {
  type CredentialStore,
  type Credentials,
  REFRESH_TIMEOUT_MS,
  type Rotate,
} from './credentials.js';
import { ConnectionError } from './errors.js';
import { clip, field, money, sentenceFrom } from './format.js';
import { type ConnectionTransport, requestJson } from './http.js';
import { LOOKUP_TIMEOUT_MS } from './lookup.js';
import type { ShopIdentity } from './registry.js';

/**
 * A Shopify shop through the Admin GraphQL API (M24-04), with an app the
 * merchant made in their own organisation and the client credentials grant.
 * The facts this relies on are tabled with their pages in
 * `docs/in-development/M24-connected-systems.md`. **Built from that
 * documentation; not yet tested with a real store.**
 *
 * Only `query` documents exist here, a key that was granted any write scope is
 * refused, and no request goes to any host but the shop's `myshopify.com` one.
 * An answer with any error in it is not used, whole or in part: Shopify
 * returns `null` for a field an app is not approved to see, and a half-read
 * order would look like one with no customer.
 */

export const SHOPIFY_SEARCHES_BY = ['externalId', 'email'] as const;
export const SHOPIFY_MAX_BYTES = 1024 * 1024;
/** Stable and accessible until 16 October 2027, 15:00 UTC. */
export const SHOPIFY_API_VERSION = '2026-10';
/** What `read_orders` reaches without `read_all_orders`. */
export const SHOPIFY_WINDOW_DAYS = 60;
const PAGE = 100;
const MAX_ITEMS = 10;
/** More than are shown, since lines removed from an order still come back. */
const FETCHED_ITEMS = 15;
/** How far a search by email is followed past orders that are not the customer's. */
const MAX_PAGES = 3;
const MAX_SHIPMENTS = 3;
/** A token this close to its end is replaced before it is used. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

const secretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
  accessToken: z.string().optional(),
  allOrders: z.boolean().optional(),
});
type Secret = z.infer<typeof secretSchema>;

/** How the app's credentials, and the token made from them, are kept in `secret_encrypted`. */
export const shopifySecret = (secret: Secret): string => JSON.stringify(secret);

export interface ShopifyOptions {
  readonly baseUrl: string;
  readonly credentials: CredentialStore;
  readonly transport?: ConnectionTransport;
}

const openSecret = (credentials: Credentials): Secret => {
  try {
    return secretSchema.parse(JSON.parse(credentials.secret));
  } catch {
    throw new ConnectionError('auth_failed');
  }
};

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ConnectionError('invalid_response');
  }
  return parsed.data;
};

/** Checked again here: the stored address is the only thing a token is ever sent to. */
const originOf = (baseUrl: string): string => {
  const host = shopifyHost(baseUrl);
  if (host === null) {
    throw new ConnectionError('blocked_destination');
  }
  return `https://${host}`;
};

const tokenSchema = z.object({
  access_token: z.string().min(1).max(4000),
  scope: z.string(),
  expires_in: z.number().int().positive(),
});

const WRITE_SCOPE = /(^|_)write_/;

/** @throws {ConnectionError} when the app was granted too much, or too little. */
const checkScopes = (scopes: readonly string[]): void => {
  if (scopes.some((scope) => WRITE_SCOPE.test(scope))) {
    throw new ConnectionError('key_can_write');
  }
  if (!scopes.includes('read_orders') || !scopes.includes('read_customers')) {
    throw new ConnectionError('missing_access');
  }
};

/** A new token from the client id and secret, which is also how one is renewed. */
const newToken =
  (origin: string, transport: ConnectionTransport): Rotate =>
  async (current, signal) => {
    const { clientId, clientSecret } = openSecret(current);
    const answer = parse(
      tokenSchema,
      await requestJson(
        `${origin}/admin/oauth/access_token`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
            'user-agent': 'Helpdock-Connections/1',
          },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret,
          }).toString(),
        },
        {
          transport,
          maxBodyBytes: SHOPIFY_MAX_BYTES,
          signal,
          timeoutMs: REFRESH_TIMEOUT_MS,
          // A wrong secret or an app that is not installed.
          errorFor: (status) => (status === 400 ? 'auth_failed' : undefined),
        },
      ),
    );
    const scopes = answer.scope.split(',').map((scope) => scope.trim());
    checkScopes(scopes);
    return {
      secret: shopifySecret({
        clientId,
        clientSecret,
        accessToken: answer.access_token,
        allOrders: scopes.includes('read_all_orders'),
      }),
      expiresAt: new Date(Date.now() + answer.expires_in * 1000),
    };
  };

const errorsSchema = z.array(
  z.object({
    message: z.string().default(''),
    extensions: z.object({ code: z.string() }).partial().optional(),
  }),
);
const envelopeSchema = z.object({ data: z.unknown().optional(), errors: errorsSchema.optional() });

/** GraphQL reports its failures with HTTP 200. */
const dataOf = (answer: unknown): unknown => {
  const { data, errors = [] } = parse(envelopeSchema, answer);
  if (errors.length === 0) {
    return data;
  }
  if (errors.some((error) => error.extensions?.code === 'THROTTLED')) {
    throw new ConnectionError('rate_limited');
  }
  const refused = errors.some(
    (error) => error.extensions?.code === 'ACCESS_DENIED' || /not approved/i.test(error.message),
  );
  throw new ConnectionError(refused ? 'missing_access' : 'server_error');
};

interface Session {
  query(document: string, variables?: Record<string, unknown>): Promise<unknown>;
  /** Undefined when every order is reachable. */
  windowDays(): number | undefined;
}

const usable = ({ expiresAt }: Credentials, secret: Secret): boolean =>
  secret.accessToken !== undefined &&
  expiresAt !== null &&
  expiresAt.getTime() - Date.now() > EXPIRY_MARGIN_MS;

const open = async (
  { baseUrl, credentials, transport = {} }: ShopifyOptions,
  signal: AbortSignal,
): Promise<Session> => {
  const origin = originOf(baseUrl);
  const rotate = newToken(origin, transport);
  let held = await credentials.read();
  if (!usable(held, openSecret(held))) {
    held = await credentials.refresh(held, rotate);
  }

  const post = (token: string, body: string): Promise<unknown> =>
    requestJson(
      `${origin}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-shopify-access-token': token,
          'user-agent': 'Helpdock-Connections/1',
        },
        body,
      },
      {
        transport,
        maxBodyBytes: SHOPIFY_MAX_BYTES,
        signal,
        timeoutMs: LOOKUP_TIMEOUT_MS,
        // 402 frozen, 403 forbidden, 423 locked: the shop's state, not this key.
        errorFor: (status) => (status === 403 ? 'server_error' : undefined),
      },
    );

  return {
    async query(document, variables = {}) {
      const body = JSON.stringify({ query: document, variables });
      const used = held;
      try {
        return dataOf(await post(openSecret(used).accessToken ?? '', body));
      } catch (error) {
        if (!(error instanceof ConnectionError) || error.code !== 'auth_failed') {
          throw error;
        }
        // Revoked before its time: one new token, one more try.
        held = await credentials.refresh(used, rotate);
        return dataOf(await post(openSecret(held).accessToken ?? '', body));
      }
    },
    windowDays: () => (openSecret(held).allOrders === true ? undefined : SHOPIFY_WINDOW_DAYS),
  };
};

/** Shopify ids are unsigned 64-bit numbers, given as strings. */
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/);
const emailSchema = z.object({ emailAddress: z.string().nullable() }).nullable();
const customerSchema = z.object({
  legacyResourceId: idSchema,
  defaultEmailAddress: emailSchema,
});

const summarySchema = z.object({
  id: z.string().min(1).max(200),
  legacyResourceId: idSchema,
  name: z.string().min(1).max(100),
  number: z.number().int().min(0),
  createdAt: z.iso.datetime({ offset: true }),
  email: z.string().nullable(),
  customer: customerSchema.nullable(),
});
type Summary = z.infer<typeof summarySchema>;

const moneySchema = z.object({
  presentmentMoney: z.object({ amount: z.string().max(40), currencyCode: z.string().max(10) }),
});

const orderSchema = summarySchema.extend({
  cancelledAt: z.string().nullable(),
  displayFulfillmentStatus: z.string().max(60),
  currentTotalPriceSet: moneySchema,
  totalRefundedSet: moneySchema,
  lineItems: z.object({
    nodes: z.array(z.object({ name: z.string(), currentQuantity: z.number() })),
    pageInfo: z.object({ hasNextPage: z.boolean() }),
  }),
  fulfillments: z.array(
    z.object({
      status: z.string(),
      trackingInfo: z.array(
        z.object({
          company: z.string().nullable(),
          number: z.string().nullable(),
          url: z.string().nullable(),
        }),
      ),
    }),
  ),
});
type Order = z.infer<typeof orderSchema>;

const CUSTOMER_FIELDS = 'legacyResourceId defaultEmailAddress { emailAddress }';
const SUMMARY_FIELDS = `id legacyResourceId name number createdAt email customer { ${CUSTOMER_FIELDS} }`;

const ORDERS_QUERY = `query Orders($search: String, $first: Int!, $after: String) {
  orders(first: $first, after: $after, query: $search, reverse: true) {
    nodes { ${SUMMARY_FIELDS} }
    pageInfo { hasNextPage endCursor }
  }
}`;

const CUSTOMER_QUERY = `query Customer($email: String!) {
  customerByIdentifier(identifier: { emailAddress: $email }) { ${CUSTOMER_FIELDS} }
}`;

const DETAILS_QUERY = `query Details($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Order {
      ${SUMMARY_FIELDS}
      cancelledAt
      displayFulfillmentStatus
      currentTotalPriceSet { presentmentMoney { amount currencyCode } }
      totalRefundedSet { presentmentMoney { amount currencyCode } }
      lineItems(first: ${FETCHED_ITEMS}) { nodes { name currentQuantity } pageInfo { hasNextPage } }
      fulfillments(first: ${MAX_SHIPMENTS}) {
        status
        trackingInfo(first: 2) { company number url }
      }
    }
  }
}`;

/** What a look-up needs to read, asked once at setup so a missing approval shows there. */
const CHECK_QUERY = `query Check {
  shop { name }
  orders(first: 1) { nodes { email customer { ${CUSTOMER_FIELDS} } } }
  customers(first: 1) { nodes { ${CUSTOMER_FIELDS} } }
}`;

/** A value inside a quoted search phrase, which it must not be able to leave. */
const quoted = (value: string): string => `"${value.replace(/[\\"]/g, '\\$&')}"`;

interface Page {
  readonly orders: Summary[];
  /** Set when the shop has more than it sent. */
  readonly next: string | null;
}

/** `search` is loose, and ignored altogether when Shopify does not know a filter. */
const search = async (
  session: Session,
  term: string | null,
  first: number,
  after: string | null = null,
): Promise<Page> => {
  const { orders } = parse(
    z.object({
      orders: z.object({
        nodes: z.array(summarySchema),
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
      }),
    }),
    await session.query(ORDERS_QUERY, { search: term, first, after }),
  );
  return {
    orders: orders.nodes,
    next: orders.pageInfo.hasNextPage ? orders.pageInfo.endCursor : null,
  };
};

/**
 * Follows a search until enough of the customer's own orders were seen: the
 * ones that are not theirs must not push the ones that are off the page.
 */
const searchOwn = async (
  session: Session,
  term: string,
  enough: number,
  isTheirs: (order: Summary) => boolean,
): Promise<{ readonly orders: Summary[]; readonly truncated: boolean }> => {
  const found: Summary[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer: Page = await search(session, term, PAGE, after);
    found.push(...answer.orders.filter(isTheirs));
    after = answer.next;
    if (after === null || found.length >= enough) {
      break;
    }
  }
  return { orders: found, truncated: after !== null };
};

const sameEmail = (left: string, right: string): boolean => {
  const [a, b] = [normaliseEmail(left), normaliseEmail(right)];
  return a.ok && b.ok && a.value === b.value;
};

const accountOf = async (session: Session, email: string): Promise<ResolvedIdentifier[]> => {
  const { customerByIdentifier: customer } = parse(
    z.object({ customerByIdentifier: customerSchema.nullable() }),
    await session.query(CUSTOMER_QUERY, { email }),
  );
  const theirs = customer?.defaultEmailAddress?.emailAddress;
  return customer && theirs && sameEmail(theirs, email)
    ? [
        {
          kind: 'externalId',
          value: customer.legacyResourceId,
          from: 'email',
          customer: { email: theirs },
        },
      ]
    : [];
};

/** An order with a customer belongs to that customer, whatever address it was sent to. */
const ownerOf = ({ customer, email }: Summary): RecordOwner | null => {
  if (customer !== null) {
    const theirs = customer.defaultEmailAddress?.emailAddress ?? undefined;
    return { externalId: customer.legacyResourceId, email: theirs };
  }
  return email === null || email === '' ? null : { email };
};

const isAccountId = (value: string): boolean => idSchema.safeParse(value).success;

interface Own {
  readonly orders: Summary[];
  readonly resolved: ResolvedIdentifier[];
  /** A search had more than was read, so finding nothing proves nothing. */
  readonly truncated: boolean;
}

/** The customer's own orders: by the address, and by each of their ids. */
const ownOrders = async (session: Session, query: LookupQuery): Promise<Own> => {
  const { email, externalId } = query.customer;
  const enough = query.recordNumber === null ? Math.min(query.limit, PAGE) : PAGE;
  const resolved = email === undefined ? [] : await accountOf(session, email.value);
  const accounts = new Set(
    [externalId?.value, ...resolved.map((account) => account.value)].filter(
      (id): id is string => id !== undefined && isAccountId(id),
    ),
  );
  const isTheirs = (order: Summary): boolean => {
    const owner = ownerOf(order);
    return (
      (owner?.externalId !== undefined && accounts.has(owner.externalId)) ||
      (email !== undefined && owner?.email !== undefined && sameEmail(owner.email, email.value))
    );
  };
  const terms = [
    ...[...accounts].map((id) => `customer_id:${id}`),
    ...(email === undefined ? [] : [`email:${quoted(email.value)}`]),
  ];
  const searched = await Promise.all(
    terms.map((term) => searchOwn(session, term, enough, isTheirs)),
  );
  return {
    orders: searched.flatMap((answer) => answer.orders),
    resolved,
    truncated: searched.some((answer) => answer.truncated),
  };
};

const comparableNumber = (value: string): string => value.trim().replace(/^#/, '').toLowerCase();

/** By its name (`#1001`, `EN1001`, `1001-A`), or by the bare number inside it. */
const hasNumber = (order: Summary, wanted: string): boolean =>
  comparableNumber(order.name) === wanted || String(order.number) === wanted;

/**
 * Among the customer's own orders, and then, for a member of staff, by the
 * shop's search by name and among the newest hundred.
 */
const byNumber = async (
  session: Session,
  query: LookupQuery,
  own: readonly Summary[],
  number: string,
): Promise<Summary[]> => {
  const wanted = comparableNumber(number);
  const mine = own.filter((order) => hasNumber(order, wanted));
  if (mine.length > 0 || query.purpose === 'assistant' || wanted === '') {
    return mine;
  }
  for (const term of [`name:${quoted(wanted)}`, null]) {
    const found = (await search(session, term, PAGE)).orders.filter((order) =>
      hasNumber(order, wanted),
    );
    if (found.length > 0) {
      return found;
    }
  }
  return [];
};

const trackingFields = (order: Order): RecordField[] =>
  order.fulfillments
    .filter(({ status }) => !['CANCELLED', 'ERROR', 'FAILURE'].includes(status))
    .flatMap(({ trackingInfo }) => trackingInfo)
    .slice(0, MAX_SHIPMENTS)
    .flatMap(({ company, number, url }) => {
      const carrier = company?.trim() ?? '';
      const code = number?.trim() ?? '';
      const link = url?.trim() ?? '';
      return [
        // With a carrier, its name is the label: that is the shop's word, not ours.
        ...(code === ''
          ? []
          : [carrier === '' ? field('Tracking number', code, 'tracking') : field(carrier, code)]),
        ...(/^https?:\/\//i.test(link) ? [field('Tracking link', link, 'trackingLink')] : []),
      ];
    });

const recordFields = (order: Order): RecordField[] => {
  // `currentQuantity` is what is left after removals and refunds.
  const lines = order.lineItems.nodes
    .filter(({ currentQuantity }) => currentQuantity > 0)
    .map(({ name, currentQuantity }) => `${name} × ${currentQuantity}`);
  const more = lines.length > MAX_ITEMS || order.lineItems.pageInfo.hasNextPage;
  const items = [...lines.slice(0, MAX_ITEMS), ...(more ? ['…'] : [])].join(', ');
  const total = order.currentTotalPriceSet.presentmentMoney;
  const refunded = order.totalRefundedSet.presentmentMoney;
  return [
    ...(items === '' ? [] : [field('Items', items, 'items')]),
    field('Total', money(total.amount, total.currencyCode), 'total'),
    ...(Number(refunded.amount) > 0
      ? [field('Refunded', money(refunded.amount, refunded.currencyCode), 'refunded')]
      : []),
    ...trackingFields(order),
  ];
};

const toRecord = (order: Order, origin: string): CustomerRecord => ({
  // `number` is not promised to be unique.
  id: order.legacyResourceId,
  type: 'Order',
  title: clip(order.name, 200),
  status: order.cancelledAt === null ? sentenceFrom(order.displayFulfillmentStatus) : 'Cancelled',
  date: order.createdAt,
  url: `${origin}/admin/orders/${order.legacyResourceId}`,
  fields: recordFields(order),
});

const newest = (found: readonly Summary[], limit: number): string[] =>
  [...new Map(found.map((order) => [order.id, order])).values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map((order) => order.id);

export const createShopifyConnector = (options: ShopifyOptions): Connector => ({
  searchesBy: SHOPIFY_SEARCHES_BY,
  attributesRecords: true,
  async find(query, signal) {
    const { email, externalId } = query.customer;
    // An id that is not one of Shopify's numbers searches nothing, which is not
    // the same as finding nothing. Staff may still open a number.
    if (
      !(query.purpose === 'agent' && query.recordNumber !== null) &&
      email === undefined &&
      !isAccountId(externalId?.value ?? '')
    ) {
      throw new ConnectionError('no_identifier');
    }
    const session = await open(options, signal);
    const own = await ownOrders(session, query);
    const matches =
      query.recordNumber === null
        ? own.orders
        : await byNumber(session, query, own.orders, query.recordNumber);
    if (matches.length === 0 && own.truncated) {
      // Not "no orders": there is more than was read.
      throw new ConnectionError('too_many_to_search');
    }
    const ids = newest(matches, Math.min(query.limit, PAGE));
    const details =
      ids.length === 0
        ? []
        : parse(
            z.object({ nodes: z.array(orderSchema.nullable()) }),
            await session.query(DETAILS_QUERY, { ids }),
          ).nodes.filter((order) => order !== null);
    const origin = originOf(options.baseUrl);
    const records: FoundRecord[] = details.map((order) => ({
      record: toRecord(order, origin),
      owner: ownerOf(order),
      numbers: [String(order.number)],
    }));
    return { records, resolved: own.resolved, windowDays: session.windowDays() };
  },
});

/**
 * The shop's own name, with the reading a look-up needs tried once.
 *
 * @throws {ConnectionError}
 */
export const readShopifyShop = async (
  options: ShopifyOptions,
  signal: AbortSignal,
): Promise<ShopIdentity> => {
  const session = await open(options, signal);
  const checked = parse(
    z.object({ shop: z.object({ name: z.string() }) }),
    await session.query(CHECK_QUERY),
  );
  return {
    name: clip(checked.shop.name.trim(), 200),
    recentOnlyDays: session.windowDays(),
  };
};
