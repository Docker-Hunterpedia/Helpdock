import {
  type CustomerRecord,
  normaliseEmail,
  normalisePhone,
  type RecordField,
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
 * A Salla store through the Admin API (M24-06), with the tokens Salla sends to
 * Helpdock's webhook when the merchant's private app is installed. The facts
 * this relies on are tabled with their sources in
 * `docs/in-development/M24-connected-systems.md`. **Built from documentation;
 * not yet tested with a real store.**
 *
 * Only `GET` requests reach the store. A refresh token works once, and using a
 * spent one cancels all access, so every refresh goes through the connection's
 * lease (`credentials.ts`) and one whose answer may have been lost is treated
 * as refused.
 */

export const SALLA_SEARCHES_BY = ['externalId', 'email', 'phone'] as const;
export const SALLA_API = 'https://api.salla.dev/admin/v2';
export const SALLA_TOKEN_URL = 'https://accounts.salla.sa/oauth2/token';
export const SALLA_USER_INFO_URL = 'https://accounts.salla.sa/oauth2/user/info';
export const SALLA_MAX_BYTES = 2 * 1024 * 1024;
/** An access token lasts 14 days. The daily job replaces it this long before it ends. */
export const SALLA_RENEW_BEFORE_MS = 4 * 24 * 60 * 60 * 1000;
/**
 * Salla's pages disagree on the largest page, 60 or 30 (the facts table): 30 is
 * taken under both.
 */
const PAGE = 30;
/** How many pages of the customer search are read for the exact match. */
const CUSTOMER_PAGES = 3;
/** Taken when a refresh answer names no lifetime Helpdock can read: renew soon. */
export const SALLA_ASSUMED_LIFETIME_MS = 5 * 24 * 60 * 60 * 1000;
/** A token said to end later than this is not believed. */
const LONGEST_LIFETIME_MS = 400 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 10;
/** Above this, `expires` is a time in seconds since 1970; below, a duration. */
const EPOCH_FLOOR = 1_000_000_000;

const secretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
  webhookSecret: z.string(),
  /** Absent until Salla has sent them. */
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  scope: z.string().optional(),
  /** The store the connection is bound to. */
  merchantId: z.number().int().positive().optional(),
  /** `created_at` of the newest event taken, so an older or repeated one is not. */
  eventAt: z.string().optional(),
});
export type SallaSecret = z.infer<typeof secretSchema>;

/** How the app's credentials and the store's tokens are kept in `secret_encrypted`. */
export const sallaSecret = (secret: SallaSecret): string => JSON.stringify(secret);

/** @throws {ConnectionError} */
export const openSallaSecret = (secret: string): SallaSecret => {
  try {
    return secretSchema.parse(JSON.parse(secret));
  } catch {
    throw new ConnectionError('auth_failed');
  }
};

/** When a token ends, from either form Salla documents for `expires`. */
export const sallaExpiry = (expires: number, now = Date.now()): Date =>
  new Date(expires > EPOCH_FLOOR ? expires * 1000 : now + expires * 1000);

/**
 * The end of tokens just issued. A lifetime that is absent, unreadable or
 * unbelievable is assumed short: the tokens are new and the old ones spent, so
 * they are kept whatever Salla says about them.
 */
const issuedExpiry = (said: unknown, now = Date.now()): Date => {
  const seconds = Number(said);
  const until = Number.isFinite(seconds) && seconds > 0 ? sallaExpiry(seconds, now).getTime() : 0;
  const believable = until > now && until - now <= LONGEST_LIFETIME_MS;
  return new Date(believable ? until : now + SALLA_ASSUMED_LIFETIME_MS);
};

export interface SallaOptions {
  readonly credentials: CredentialStore;
  readonly transport?: ConnectionTransport;
}

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ConnectionError('invalid_response');
  }
  return parsed.data;
};

/** `null` when none are named, so that nothing can be said about them. */
const scopesOf = ({ scope = '' }: SallaSecret): string[] | null => {
  const scopes = scope.split(/\s+/).filter((name) => name !== '' && name !== 'offline_access');
  return scopes.length === 0 ? null : scopes;
};

/** @throws {ConnectionError} when the app was granted too much, or too little. */
const checkScopes = (secret: SallaSecret): void => {
  const scopes = scopesOf(secret);
  if (scopes === null) {
    return;
  }
  if (scopes.some((scope) => scope.endsWith('write'))) {
    throw new ConnectionError('key_can_write');
  }
  if (!scopes.includes('orders.read') || !scopes.includes('customers.read')) {
    throw new ConnectionError('missing_access');
  }
};

const tokenSchema = z.object({
  access_token: z.string().min(1).max(4000),
  refresh_token: z.string().min(1).max(4000),
  // Read leniently: a token pair is never thrown away over its description.
  expires: z.unknown().optional(),
  expires_in: z.unknown().optional(),
  scope: z.string().optional().catch(undefined),
});

/** Answers that are certain to have left the refresh token unused. */
const UNSPENT: ReadonlySet<string> = new Set(['rate_limited', 'blocked_destination']);

const newTokens =
  (transport: ConnectionTransport): Rotate =>
  async (current, signal) => {
    const secret = openSallaSecret(current.secret);
    const { clientId, clientSecret, refreshToken } = secret;
    if (refreshToken === undefined) {
      throw new ConnectionError('auth_failed');
    }
    try {
      const answer = parse(
        tokenSchema,
        await requestJson(
          SALLA_TOKEN_URL,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              accept: 'application/json',
              'user-agent': 'Helpdock-Connections/1',
            },
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              refresh_token: refreshToken,
              client_id: clientId,
              client_secret: clientSecret,
            }).toString(),
          },
          { transport, maxBodyBytes: SALLA_MAX_BYTES, signal, timeoutMs: REFRESH_TIMEOUT_MS },
        ),
      );
      return {
        secret: sallaSecret({
          ...secret,
          accessToken: answer.access_token,
          refreshToken: answer.refresh_token,
          scope: answer.scope ?? secret.scope,
        }),
        expiresAt: issuedExpiry(answer.expires ?? answer.expires_in),
      };
    } catch (error) {
      if (!(error instanceof ConnectionError) || error.unsent || UNSPENT.has(error.code)) {
        throw error;
      }
      // Salla may have spent the token and the answer was lost: asking again
      // with it would cancel all access, so the admin is asked instead.
      throw new ConnectionError('auth_failed');
    }
  };

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

interface Session {
  get(url: string, params?: Record<string, string>): Promise<unknown>;
  secret(): SallaSecret;
}

const open = async (
  { credentials, transport = {} }: SallaOptions,
  signal: AbortSignal,
  { mayRefresh }: { readonly mayRefresh: boolean },
): Promise<Session> => {
  const rotate = newTokens(transport);
  let held = await credentials.read();
  checkScopes(openSallaSecret(held.secret));

  const send = async (url: string, params: Record<string, string>): Promise<unknown> => {
    const { accessToken } = openSallaSecret(held.secret);
    if (accessToken === undefined) {
      throw new ConnectionError('auth_failed');
    }
    const target = new URL(url);
    target.search = new URLSearchParams(params).toString();
    return requestJson(
      target.href,
      {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: 'application/json',
          'user-agent': 'Helpdock-Connections/1',
        },
      },
      {
        transport,
        maxBodyBytes: SALLA_MAX_BYTES,
        signal,
        timeoutMs: LOOKUP_TIMEOUT_MS,
        // A missing scope is a `401` too, and no new token would cure it.
        errorFor: (status, body) =>
          status === 401 && /scopes/i.test(errorSchema.safeParse(body).data?.error.message ?? '')
            ? 'missing_access'
            : undefined,
      },
    );
  };

  // One renewal for all the requests that meet the same 401.
  let renewed: Promise<Credentials> | undefined;
  /**
   * What to try after a `401` for `used`: the tokens stored since, which a
   * renewal elsewhere may have put there, or else new ones from the token
   * endpoint where that is allowed.
   */
  const renewal = async (used: Credentials): Promise<Credentials | undefined> => {
    const stored = await credentials.latest();
    if (stored.secret !== used.secret) {
      return stored;
    }
    return mayRefresh && used.refused !== true ? credentials.refresh(used, rotate) : undefined;
  };

  return {
    async get(url, params = {}) {
      const used = held;
      try {
        return await send(url, params);
      } catch (error) {
        if (!(error instanceof ConnectionError) || error.code !== 'auth_failed') {
          throw error;
        }
        renewed ??= renewal(used).then((next) => next ?? Promise.reject(error));
        held = await renewed;
        return send(url, params);
      }
    },
    secret: () => openSallaSecret(held.secret),
  };
};

const idSchema = z
  .union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,18}$/)])
  .transform(String);
const textSchema = z.string().max(2000).nullish();
const amountSchema = z.object({
  amount: z.union([z.string().max(40), z.number()]).transform(String),
  currency: z.string().max(10),
});

/** Salla keeps the country code apart from the number; either may be a number. */
const contactSchema = z.object({
  id: idSchema,
  email: textSchema,
  mobile: z.union([z.string().max(40), z.number()]).nullish(),
  mobile_code: z.union([z.string().max(10), z.number()]).nullish(),
});
type Contact = z.infer<typeof contactSchema>;

const orderSchema = z.object({
  id: idSchema,
  /** The order number the store and the customer see. `id` is Salla's own key. */
  reference_id: idSchema,
  date: z.object({ date: z.string().max(40), timezone: z.string().max(100) }),
  status: z
    .object({
      name: textSchema,
      slug: textSchema,
      customized: z.object({ name: textSchema }).nullish(),
    })
    .nullish(),
  total: amountSchema.nullish(),
  amounts: z.object({ total: amountSchema.nullish() }).nullish(),
  // Items are a detail: a list that writes them another way keeps its orders.
  items: z
    .array(z.object({ name: z.string().max(2000), quantity: z.number() }))
    .nullish()
    .catch(undefined),
  customer: contactSchema.nullish(),
});
type Order = z.infer<typeof orderSchema>;

/** Both documented ways of saying a list goes on. */
const pagingShape = {
  // Written another way, the full-page rule of `goesOn` decides.
  pagination: z
    .object({ currentPage: z.number(), totalPages: z.number() })
    .nullish()
    .catch(undefined),
  cursor: z
    .object({ next: z.union([z.number(), z.string()]).nullish() })
    .nullish()
    .catch(undefined),
};
const customersSchema = z.object({ data: z.array(contactSchema), ...pagingShape });
const ordersSchema = z.object({ data: z.array(orderSchema), ...pagingShape });

/** When a list says neither, a full page is taken to have more behind it. */
const goesOn = ({
  data,
  pagination,
  cursor,
}: z.infer<typeof customersSchema> | z.infer<typeof ordersSchema>): boolean => {
  if (pagination) {
    return pagination.currentPage < pagination.totalPages;
  }
  return cursor ? cursor.next != null : data.length >= PAGE;
};

const emailOf = (email: string | null | undefined): string | undefined => {
  const result = normaliseEmail(email ?? '');
  return result.ok ? result.value : undefined;
};

/** Read as E.164 only with its country code: a number alone matches nobody. */
const phoneOf = ({ mobile, mobile_code: code }: Contact): string | undefined => {
  const full = String(mobile ?? '');
  const prefix = String(code ?? '').replace(/^\+|^00/, '');
  if (!full.startsWith('+') && prefix === '') {
    return undefined;
  }
  const result = normalisePhone(
    full.startsWith('+') ? full : `+${prefix}${full.replace(/^0+/, '')}`,
  );
  return result.ok ? result.value : undefined;
};

const ownerOfContact = (contact: Contact): RecordOwner => ({
  externalId: contact.id,
  email: emailOf(contact.email),
  phone: phoneOf(contact),
});

const customersMatching = async (
  session: Session,
  kind: 'email' | 'phone',
  value: string,
): Promise<ResolvedIdentifier[]> => {
  const keyword = kind === 'phone' ? value.replace(/^\+/, '') : value;
  for (let page = 1; page <= CUSTOMER_PAGES; page += 1) {
    const answer = parse(
      customersSchema,
      await session.get(`${SALLA_API}/customers`, {
        keyword,
        per_page: String(PAGE),
        ...(page === 1 ? {} : { page: String(page) }),
      }),
    );
    // The search also matches names and parts of values, so each is compared.
    const matched = answer.data
      .map(ownerOfContact)
      .flatMap((customer) =>
        customer.externalId !== undefined && customer[kind] === value
          ? [{ kind: 'externalId', value: customer.externalId, from: kind, customer } as const]
          : [],
      );
    if (matched.length > 0 || !goesOn(answer)) {
      return matched;
    }
  }
  throw new ConnectionError('too_many_to_search');
};

const accountsOf = async (
  session: Session,
  { customer }: LookupQuery,
): Promise<ResolvedIdentifier[]> => {
  const email = emailOf(customer.email?.value);
  const phone = normalisePhone(customer.phone?.value ?? '');
  const found = await Promise.all([
    email === undefined ? [] : customersMatching(session, 'email', email),
    phone.ok ? customersMatching(session, 'phone', phone.value) : [],
  ]);
  return found.flat();
};

interface Orders {
  readonly orders: readonly Order[];
  /** Older ones were not read. */
  readonly more: boolean;
}

const ordersWhere = async (session: Session, params: Record<string, string>): Promise<Orders> => {
  const answer = parse(ordersSchema, await session.get(`${SALLA_API}/orders`, params));
  return { orders: answer.data, more: goesOn(answer) };
};

/** The newest page of each customer's orders. */
const ownOrders = async (session: Session, customerIds: readonly string[]): Promise<Orders> => {
  const found = await Promise.all(
    [...new Set(customerIds)].map(async (id) => {
      const { orders, more } = await ordersWhere(session, {
        customer_id: id,
        per_page: String(PAGE),
        sort_by: 'created_at-desc',
      });
      // Whose an order is cannot be told, which is not the same as "no orders".
      if (orders.length > 0 && orders.every((order) => !order.customer)) {
        throw new ConnectionError('invalid_response');
      }
      // A filter Salla did not apply must not hand over another customer's orders.
      return { orders: orders.filter((order) => order.customer?.id === id), more };
    }),
  );
  return {
    orders: found.flatMap((list) => list.orders),
    more: found.some((list) => list.more),
  };
};

/**
 * An order named by its number. One of the customer's older than the page read
 * is asked for by number; the assistant gets it only if it is the customer's.
 */
const byNumber = async (
  session: Session,
  query: LookupQuery,
  { orders, more }: Orders,
  customerIds: readonly string[],
  number: string,
): Promise<readonly Order[]> => {
  const wanted = number.trim().replace(/^#/, '');
  const mine = orders.filter((order) => order.reference_id === wanted);
  const assistant = query.purpose === 'assistant';
  if (mine.length > 0 || (assistant && !more) || !idSchema.safeParse(wanted).success) {
    return mine;
  }
  const answered = await ordersWhere(session, { reference_id: wanted });
  const found = answered.orders.filter(
    (order) =>
      order.reference_id === wanted &&
      (!assistant || customerIds.includes(order.customer?.id ?? '')),
  );
  if (found.length === 0 && (more || answered.more)) {
    throw new ConnectionError('too_many_to_search');
  }
  return found;
};

/** The offset of a named time zone at an instant, in milliseconds. */
const offsetOf = (zone: string, instant: number): number => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Record<Intl.DateTimeFormatPartTypes, number>;
  const local = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return local - Math.floor(instant / 1000) * 1000;
};

/** Salla writes a local time and names its zone. */
const dateOf = ({ date, timezone }: Order['date']): string => {
  const asUtc = Date.parse(`${date.replace(' ', 'T').slice(0, 19)}Z`);
  try {
    if (Number.isNaN(asUtc)) {
      throw new RangeError('not a date');
    }
    return new Date(asUtc - offsetOf(timezone, asUtc)).toISOString();
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ConnectionError('invalid_response');
    }
    throw error;
  }
};

const statusOf = ({ status }: Order): string =>
  status?.customized?.name || status?.name || sentenceFrom(status?.slug ?? '');

const toRecord = (order: Order): CustomerRecord => {
  const all = order.items ?? [];
  const lines = all.slice(0, MAX_ITEMS).map(({ name, quantity }) => `${name} × ${quantity}`);
  const items = [...lines, ...(all.length > MAX_ITEMS ? ['…'] : [])].join(', ');
  const total = order.total ?? order.amounts?.total;
  const fields: RecordField[] = [
    ...(items === '' ? [] : [field('Items', items, 'items')]),
    ...(total ? [field('Total', money(total.amount, total.currency), 'total')] : []),
  ];
  return {
    id: order.id,
    type: 'Order',
    title: `#${order.reference_id}`,
    status: clip(statusOf(order), 60),
    date: dateOf(order.date),
    url: null,
    fields,
  };
};

const toFound = (order: Order): FoundRecord => ({
  record: toRecord(order),
  owner: order.customer ? ownerOfContact(order.customer) : null,
});

export const createSallaConnector = (options: SallaOptions): Connector => ({
  searchesBy: SALLA_SEARCHES_BY,
  attributesRecords: true,
  async find(query, signal) {
    const { customer } = query;
    const id = idSchema.safeParse(customer.externalId?.value).data;
    // Nothing Salla can be searched by is not the same as finding nothing.
    if (
      !(query.purpose === 'agent' && query.recordNumber !== null) &&
      id === undefined &&
      customer.email === undefined &&
      customer.phone === undefined
    ) {
      throw new ConnectionError('no_identifier');
    }
    const session = await open(options, signal, { mayRefresh: true });
    const resolved = await accountsOf(session, query);
    const customerIds = [...(id === undefined ? [] : [id]), ...resolved.map(({ value }) => value)];
    const own = await ownOrders(session, customerIds);
    const matches =
      query.recordNumber === null
        ? own.orders
        : await byNumber(session, query, own, customerIds, query.recordNumber);
    if (matches.length === 0 && own.more) {
      // Not "no orders": there are older ones that were not read.
      throw new ConnectionError('too_many_to_search');
    }
    const records = [...new Map(matches.map((order) => [order.id, toFound(order)])).values()]
      .sort((a, b) => b.record.date.localeCompare(a.record.date))
      .slice(0, query.limit);
    return { records, resolved };
  },
});

const merchantSchema = z.object({ id: z.number().int().positive(), name: z.string().max(2000) });
/** Documented with a `data` envelope and without one. */
const userInfoSchema = z.union([
  z.object({ data: z.object({ merchant: merchantSchema }) }).transform(({ data }) => data),
  z.object({ merchant: merchantSchema }),
]);

/**
 * The store's own name, which must be the store the keys were sent for, with
 * what a look-up needs read once. Nothing is refreshed while a store is being
 * set up.
 *
 * @throws {ConnectionError}
 */
export const readSallaShop = async (
  options: SallaOptions,
  signal: AbortSignal,
): Promise<ShopIdentity> => {
  const session = await open(options, signal, { mayRefresh: false });
  const { merchant } = parse(userInfoSchema, await session.get(SALLA_USER_INFO_URL));
  if (merchant.id !== session.secret().merchantId) {
    throw new ConnectionError('auth_failed');
  }
  await session.get(`${SALLA_API}/customers`);
  await session.get(`${SALLA_API}/orders`, { per_page: '1' });
  return {
    name: clip(merchant.name.trim(), 200),
    ...(scopesOf(session.secret()) === null ? { accessUnchecked: true } : {}),
  };
};

/**
 * The daily renewal (`connections.renew`): an access token lasts 14 days, and a
 * store nobody looks anything up in would otherwise lose its access.
 *
 * @throws {ConnectionError}
 */
export const renewSalla = async ({
  credentials,
  transport = {},
}: SallaOptions): Promise<boolean> => {
  const held = await credentials.read();
  const due =
    held.expiresAt === null || held.expiresAt.getTime() - Date.now() <= SALLA_RENEW_BEFORE_MS;
  if (held.refused === true || openSallaSecret(held.secret).refreshToken === undefined || !due) {
    return false;
  }
  await credentials.refresh(held, newTokens(transport));
  return true;
};
