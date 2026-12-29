import { type CustomerRecord, normalisePhone, type RecordField } from '@helpdock/schemas';
import { z } from 'zod';
import type { Connector, FoundRecord, LookupQuery, RecordOwner } from './connector.js';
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
 * A Zid store through the Merchant API (M24-05), with the tokens of a private
 * app that the merchant pastes. The facts this relies on are tabled with their
 * pages in `docs/in-development/M24-connected-systems.md`. **Built from that
 * documentation; not yet tested with a real store.**
 *
 * Only `GET` requests reach the store, and only Zid's two hosts are called. Zid
 * documents no search by email, so none is made: a customer is found by phone
 * number or Zid customer id.
 *
 * A refresh token works once and a refresh revokes the tokens before it, so
 * every refresh goes through the connection's lease (`credentials.ts`).
 */

export const ZID_SEARCHES_BY = ['externalId', 'phone'] as const;
export const ZID_API = 'https://api.zid.sa';
export const ZID_TOKEN_URL = 'https://oauth.zid.sa/oauth/token';
export const ZID_MAX_BYTES = 2 * 1024 * 1024;
const PAGE = 100;
const MAX_ITEMS = 10;
/** Tracking is only on a single order's page, and Zid allows 60 requests a minute. */
export const ZID_TRACKED_ORDERS = 3;
/**
 * How long after storing tokens they are replaced. The refresh token ends after
 * a year, long before the token it renews, so renewing cannot wait for a `401`.
 */
const RENEW_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** Tokens stored this recently are not the reason for a `401`. */
const RECENT_MS = 24 * 60 * 60 * 1000;
/** Tracking is extra: it may not take the look-up's whole time. */
const TRACKING_TIMEOUT_MS = 2000;

const secretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
  authorization: z.string(),
  managerToken: z.string(),
  refreshToken: z.string(),
  storedAt: z.iso.datetime(),
  renewAfter: z.iso.datetime(),
});
type Secret = z.infer<typeof secretSchema>;

export type ZidTokens = Omit<Secret, 'storedAt' | 'renewAfter'>;

const claimsSchema = z.object({
  scopes: z.array(z.string()).optional().catch(undefined),
  iat: z.number().positive().optional().catch(undefined),
});

/** What the `authorization` JWT says about itself; nothing of it is trusted to grant. */
const claimsOf = (token: string): z.infer<typeof claimsSchema> => {
  try {
    const payload = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8');
    return claimsSchema.safeParse(JSON.parse(payload)).data ?? {};
  } catch {
    return {};
  }
};

/** How the app's credentials and tokens are kept in `secret_encrypted`. */
export const zidSecret = (tokens: ZidTokens, now = Date.now()): string => {
  const { iat } = claimsOf(tokens.authorization);
  const issued = iat === undefined ? now : Math.min(iat * 1000, now);
  return JSON.stringify({
    ...tokens,
    storedAt: new Date(now).toISOString(),
    renewAfter: new Date(issued + RENEW_AFTER_MS).toISOString(),
  });
};

export interface ZidOptions {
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

/** `null` when the token names none, so that nothing can be said about them. */
const scopesOf = (token: string): string[] | null => {
  const { scopes } = claimsOf(token);
  return scopes === undefined || scopes.length === 0 ? null : scopes;
};

const canWrite = (scope: string): boolean =>
  scope === '*' || scope === 'third_create_order' || scope.endsWith('_write');

/**
 * @throws {ConnectionError} when the token says it was granted too much, or too
 * little. A token that names no scopes is used, and the admin is told that
 * Helpdock could not check it.
 */
const checkScopes = (token: string): void => {
  const scopes = scopesOf(token);
  if (scopes === null) {
    return;
  }
  if (scopes.some(canWrite)) {
    throw new ConnectionError('key_can_write');
  }
  if (!scopes.includes('third_order_read') || !scopes.includes('third_store_details_read')) {
    throw new ConnectionError('missing_access');
  }
};

/** The parts of Zid's two error shapes that say what happened. */
const failureSchema = z.object({
  message: z.object({ description: z.string() }).partial().optional().catch(undefined),
  error_description: z.string().optional().catch(undefined),
});

const reasonOf = (body: unknown): string => {
  const parsed = failureSchema.safeParse(body);
  return parsed.data?.message?.description ?? parsed.data?.error_description ?? '';
};

/** A token endpoint's `400` is also how a fault of Zid's own arrives. */
const refreshFailure = (status: number, body: unknown) => {
  if (status !== 400) {
    return undefined;
  }
  const reason = reasonOf(body);
  if (/refresh token is invalid|client authentication failed/i.test(reason)) {
    return 'auth_failed';
  }
  return /installation is not allowed/i.test(reason) ? 'missing_access' : undefined;
};

const tokenSchema = z.object({
  authorization: z.string().min(1).max(8000),
  access_token: z.string().min(1).max(8000),
  refresh_token: z.string().min(1).max(8000),
});

const newTokens =
  (transport: ConnectionTransport): Rotate =>
  async (current, signal) => {
    const { clientId, clientSecret, refreshToken } = openSecret(current);
    const answer = parse(
      tokenSchema,
      await requestJson(
        ZID_TOKEN_URL,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
            'accept-language': 'en',
            'user-agent': 'Helpdock-Connections/1',
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: clientId,
            client_secret: clientSecret,
          }).toString(),
        },
        {
          transport,
          maxBodyBytes: ZID_MAX_BYTES,
          signal,
          timeoutMs: REFRESH_TIMEOUT_MS,
          errorFor: refreshFailure,
        },
      ),
    );
    const secret = zidSecret({
      clientId,
      clientSecret,
      authorization: answer.authorization,
      managerToken: answer.access_token,
      refreshToken: answer.refresh_token,
    });
    return { secret, expiresAt: new Date(openSecret({ secret, expiresAt: null }).renewAfter) };
  };

interface Session {
  get(path: string, params?: Record<string, string>, timeoutMs?: number): Promise<unknown>;
  /** The scopes the tokens name could not be read. */
  unchecked(): boolean;
}

const open = async (
  { credentials, transport = {} }: ZidOptions,
  signal: AbortSignal,
  { mayRefresh }: { readonly mayRefresh: boolean },
): Promise<Session> => {
  const rotate = newTokens(transport);
  let held = await credentials.read();
  checkScopes(openSecret(held).authorization);

  const send = async (
    path: string,
    params: Record<string, string>,
    timeoutMs: number,
  ): Promise<unknown> => {
    const secret = openSecret(held);
    const url = new URL(path, ZID_API);
    url.search = new URLSearchParams(params).toString();
    return requestJson(
      url.href,
      {
        method: 'GET',
        headers: {
          authorization: `Bearer ${secret.authorization}`,
          'x-manager-token': secret.managerToken,
          'accept-language': 'en',
          accept: 'application/json',
          'user-agent': 'Helpdock-Connections/1',
        },
      },
      {
        transport,
        maxBodyBytes: ZID_MAX_BYTES,
        signal,
        timeoutMs,
        errorFor: (status, body) => {
          const reason = status === 401 ? reasonOf(body) : '';
          // A missing scope is a `401` too, and a new token would carry the same.
          if (status === 403 || /invalid scope/i.test(reason)) {
            return 'missing_access';
          }
          // Zid says not to try a revoked token again.
          if (/revoked/i.test(reason)) {
            revoked = true;
          }
          return undefined;
        },
      },
    );
  };
  let revoked = false;

  /** A refresh token works once, so it is spent only where it can help. */
  const worthRefreshing = (used: Credentials): boolean =>
    mayRefresh &&
    !revoked &&
    used.refused !== true &&
    Date.now() - Date.parse(openSecret(used).storedAt) >= RECENT_MS;

  // One renewal for all the requests that meet the same 401.
  let renewed: Promise<Credentials> | undefined;
  /**
   * What to try after a `401` for `used`: the tokens stored since, which a
   * renewal elsewhere may have put there and which revokes the ones before it,
   * or else new ones from the token endpoint where that is allowed.
   */
  const renewal = async (used: Credentials): Promise<Credentials | undefined> => {
    const stored = await credentials.latest();
    if (stored.secret !== used.secret) {
      return stored;
    }
    return worthRefreshing(used) ? credentials.refresh(used, rotate) : undefined;
  };

  return {
    async get(path, params = {}, timeoutMs = LOOKUP_TIMEOUT_MS) {
      const used = held;
      try {
        return await send(path, params, timeoutMs);
      } catch (error) {
        if (!(error instanceof ConnectionError) || error.code !== 'auth_failed') {
          throw error;
        }
        renewed ??= renewal(used).then((next) => next ?? Promise.reject(error));
        held = await renewed;
        return send(path, params, timeoutMs);
      }
    },
    unchecked: () => scopesOf(openSecret(held).authorization) === null,
  };
};

const idSchema = z
  .union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,18}$/)])
  .transform(String);
const textSchema = z.string().max(2000).nullish();
const amountSchema = z.union([z.string().max(40), z.number()]).transform(String);
const statusSchema = z.object({ code: textSchema, name: textSchema }).nullish();

const orderSchema = z.object({
  id: idSchema,
  /** The order number the shop and the customer quote. `id` is Zid's own key. */
  code: z.string().min(1).max(100),
  created_at: z.string().max(40),
  currency_code: z.string().max(10),
  order_total: amountSchema,
  order_status: statusSchema,
  display_status: statusSchema,
  // A guest's id may be 0 or empty, which is no id rather than a broken answer.
  customer: z.object({ id: idSchema.optional().catch(undefined), mobile: textSchema }).nullish(),
  products: z.array(z.object({ name: z.string().max(2000), quantity: amountSchema })).default([]),
});
type Order = z.infer<typeof orderSchema>;

const listSchema = z.object({ orders: z.array(orderSchema) });
const detailSchema = z.object({
  order: z.object({
    shipping: z
      .object({
        method: z
          .object({
            name: textSchema,
            tracking: z.object({ number: textSchema, url: textSchema }).nullish(),
          })
          .nullish(),
      })
      .nullish(),
  }),
});
type Shipping = z.infer<typeof detailSchema>['order']['shipping'];

const ORDERS_PATH = '/v1/managers/store/orders';

const orders = async (session: Session, params: Record<string, string>): Promise<Order[]> =>
  parse(listSchema, await session.get(ORDERS_PATH, { payload_type: 'default', ...params })).orders;

/**
 * Zid keeps a number with its country code and may leave the `+` out. A number
 * without one is not guessed at, so it matches nobody.
 */
const phoneOf = (mobile: string | null | undefined): string | undefined => {
  const digits = (mobile ?? '').replace(/^\+|^00/, '');
  const result = /^[1-9]\d+$/.test(digits) ? normalisePhone(`+${digits}`) : undefined;
  return result?.ok ? result.value : undefined;
};

const ownerOf = ({ customer }: Order): RecordOwner | null => {
  const externalId = customer?.id;
  const phone = phoneOf(customer?.mobile);
  return externalId === undefined && phone === undefined ? null : { externalId, phone };
};

const isZidId = (value: string): boolean => idSchema.safeParse(value).success;

interface Wanted {
  readonly customerId: string | undefined;
  readonly phone: string | undefined;
}

const wantedOf = ({ customer }: LookupQuery): Wanted => {
  const id = customer.externalId?.value;
  const phone = normalisePhone(customer.phone?.value ?? '');
  return {
    customerId: id !== undefined && isZidId(id) ? id : undefined,
    phone: phone.ok ? phone.value : undefined,
  };
};

interface Found {
  readonly orders: readonly Order[];
  /** A page came back full, so there may be orders that were not read. */
  readonly truncated: boolean;
}

const ownOrders = async (session: Session, query: LookupQuery, wanted: Wanted): Promise<Found> => {
  const perPage = String(query.recordNumber === null ? Math.min(query.limit, PAGE) : PAGE);
  const searches = [
    ...(wanted.customerId === undefined ? [] : [{ customer_id: wanted.customerId }]),
    ...(wanted.phone === undefined ? [] : [{ customer_phone: wanted.phone }]),
  ];
  const found = await Promise.all(
    searches.map((search) => orders(session, { ...search, per_page: perPage })),
  );
  return {
    orders: found.flat().filter((order) => {
      const owner = ownerOf(order);
      return (
        (wanted.customerId !== undefined && owner?.externalId === wanted.customerId) ||
        (wanted.phone !== undefined && owner?.phone === wanted.phone)
      );
    }),
    truncated: found.some((page) => page.length >= Number(perPage)),
  };
};

/** What a typed order number may look like before it is put in a search. */
const ORDER_CODE = /^[A-Za-z0-9-]{1,40}$/;

const sameCode = (code: string, typed: string): boolean =>
  code.toLowerCase() === typed.toLowerCase();

/**
 * Among the customer's own orders, and then, for a member of staff, by Zid's
 * free-text search. Only the order's `code` counts, compared here: a typed
 * number is never taken for an order id.
 */
const byNumber = async (
  session: Session,
  query: LookupQuery,
  own: Found,
  number: string,
): Promise<Found> => {
  const wanted = number.trim().replace(/^#/, '');
  const mine = own.orders.filter((order) => sameCode(order.code, wanted));
  if (mine.length > 0 || query.purpose === 'assistant' || !ORDER_CODE.test(wanted)) {
    return { orders: mine, truncated: own.truncated };
  }
  const page = await orders(session, { search_term: wanted, per_page: String(PAGE) });
  return {
    orders: page.filter((order) => sameCode(order.code, wanted)),
    truncated: page.length >= PAGE,
  };
};

/** An order whose own page cannot be read is shown without tracking. */
const shippingOf = async (session: Session, id: string): Promise<Shipping> => {
  try {
    const answer = await session.get(`${ORDERS_PATH}/${id}/view`, {}, TRACKING_TIMEOUT_MS);
    return parse(detailSchema, answer).order.shipping;
  } catch (error) {
    if (error instanceof ConnectionError) {
      return undefined;
    }
    throw error;
  }
};

const trackingFields = (shipping: Shipping): RecordField[] => {
  const carrier = shipping?.method?.name?.trim() ?? '';
  const number = shipping?.method?.tracking?.number?.trim() ?? '';
  const link = shipping?.method?.tracking?.url?.trim() ?? '';
  return [
    ...(number === ''
      ? []
      : [carrier === '' ? field('Tracking number', number, 'tracking') : field(carrier, number)]),
    ...(/^https?:\/\//i.test(link) ? [field('Tracking link', link, 'trackingLink')] : []),
  ];
};

/** `Y-m-d H:i:s` in UTC. */
const dateOf = (createdAt: string): string => {
  const date = new Date(`${createdAt.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) {
    throw new ConnectionError('invalid_response');
  }
  return date.toISOString();
};

const statusOf = ({ display_status: shown, order_status: main }: Order): string =>
  shown?.name || main?.name || sentenceFrom(shown?.code || main?.code || '');

const toRecord = (order: Order, shipping: Shipping): CustomerRecord => {
  const lines = order.products
    .slice(0, MAX_ITEMS)
    .map(({ name, quantity }) => `${name} × ${quantity}`);
  const items = [...lines, ...(order.products.length > MAX_ITEMS ? ['…'] : [])].join(', ');
  return {
    id: order.id,
    type: 'Order',
    title: `#${order.code}`,
    status: clip(statusOf(order), 60),
    date: dateOf(order.created_at),
    url: null,
    fields: [
      ...(items === '' ? [] : [field('Items', items, 'items')]),
      field('Total', money(order.order_total, order.currency_code), 'total'),
      ...trackingFields(shipping),
    ],
  };
};

const newest = (found: readonly Order[], limit: number): Order[] =>
  [...new Map(found.map((order) => [order.id, order])).values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit);

/**
 * The daily renewal (`connections.renew`): replaces tokens a month past their
 * issue, so a store nobody looks anything up in keeps its access.
 *
 * @throws {ConnectionError}
 */
export const renewZid = async ({ credentials, transport = {} }: ZidOptions): Promise<boolean> => {
  const held = await credentials.read();
  if (held.refused === true || Date.parse(openSecret(held).renewAfter) > Date.now()) {
    return false;
  }
  await credentials.refresh(held, newTokens(transport));
  return true;
};

export const createZidConnector = (options: ZidOptions): Connector => ({
  searchesBy: ZID_SEARCHES_BY,
  attributesRecords: true,
  async find(query, signal) {
    const wanted = wantedOf(query);
    // Nothing Zid can be searched by is not the same as finding nothing.
    if (
      !(query.purpose === 'agent' && query.recordNumber !== null) &&
      wanted.customerId === undefined &&
      wanted.phone === undefined
    ) {
      throw new ConnectionError('no_identifier');
    }
    const session = await open(options, signal, { mayRefresh: true });
    const own = await ownOrders(session, query, wanted);
    const matches =
      query.recordNumber === null ? own : await byNumber(session, query, own, query.recordNumber);
    if (matches.orders.length === 0 && matches.truncated) {
      // Not "no orders": there is more than was read.
      throw new ConnectionError('too_many_to_search');
    }
    const records: FoundRecord[] = await Promise.all(
      newest(matches.orders, Math.min(query.limit, PAGE)).map(async (order, index) => ({
        record: toRecord(
          order,
          index < ZID_TRACKED_ORDERS ? await shippingOf(session, order.id) : undefined,
        ),
        owner: ownerOf(order),
      })),
    );
    return { records };
  },
});

const storeSchema = z.object({ store: z.object({ title: z.string().max(2000) }) });

/**
 * The store's own name, with the orders a look-up needs read once. Nothing is
 * refreshed while a store is being set up.
 *
 * @throws {ConnectionError}
 */
export const readZidShop = async (
  options: ZidOptions,
  signal: AbortSignal,
): Promise<ShopIdentity> => {
  const session = await open(options, signal, { mayRefresh: false });
  const { store } = parse(storeSchema, await session.get('/v1/managers/account/store'));
  await orders(session, { per_page: '1' });
  return {
    name: clip(store.title.trim(), 200),
    ...(session.unchecked() ? { accessUnchecked: true } : {}),
  };
};
