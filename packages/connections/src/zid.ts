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

const secretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
  authorization: z.string(),
  managerToken: z.string(),
  refreshToken: z.string(),
  renewAfter: z.iso.datetime(),
});
type Secret = z.infer<typeof secretSchema>;

export type ZidTokens = Omit<Secret, 'renewAfter'>;

/** How the app's credentials and tokens are kept in `secret_encrypted`. */
export const zidSecret = (tokens: ZidTokens, now = Date.now()): string =>
  JSON.stringify({ ...tokens, renewAfter: new Date(now + RENEW_AFTER_MS).toISOString() });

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

const claimsSchema = z.object({ scopes: z.array(z.string()) });

/** The scope codes a token carries, or `null` when it does not say in a form we read. */
const scopesOf = (token: string): string[] | null => {
  try {
    const payload = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8');
    return claimsSchema.safeParse(JSON.parse(payload)).data?.scopes ?? null;
  } catch {
    return null;
  }
};

const canWrite = (scope: string): boolean =>
  scope === '*' || scope === 'third_create_order' || scope.endsWith('_write');

/**
 * @throws {ConnectionError} when the token says it was granted too much, or too
 * little. A token that names no scopes is used: Helpdock cannot then tell.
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
          // A spent or revoked refresh token, or a wrong client.
          statusCodes: { 400: 'auth_failed' },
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

type Get = (path: string, params?: Record<string, string>) => Promise<unknown>;

const open = async (
  { credentials, transport = {} }: ZidOptions,
  signal: AbortSignal,
): Promise<Get> => {
  const rotate = newTokens(transport);
  let held = await credentials.read();

  if (Date.parse(openSecret(held).renewAfter) <= Date.now()) {
    try {
      held = await credentials.refresh(held, rotate);
    } catch (error) {
      // A renewal that could not be made now leaves tokens that still work.
      if (!(error instanceof ConnectionError) || error.code === 'auth_failed') {
        throw error;
      }
    }
  }
  checkScopes(openSecret(held).authorization);

  const send = (path: string, params: Record<string, string>, secret: Secret) => {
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
        timeoutMs: LOOKUP_TIMEOUT_MS,
        // Zid answers 403 for a plan, a subscription or a permission: a refresh would not help.
        statusCodes: { 403: 'missing_access' },
      },
    );
  };

  // One refresh for all the requests that meet the same 401.
  let renewed: Promise<Credentials> | undefined;
  return async (path, params = {}) => {
    const used = held;
    try {
      return await send(path, params, openSecret(used));
    } catch (error) {
      if (!(error instanceof ConnectionError) || error.code !== 'auth_failed') {
        throw error;
      }
      renewed ??= credentials.refresh(used, rotate);
      held = await renewed;
      return send(path, params, openSecret(held));
    }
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
  created_at: z.string().max(40),
  currency_code: z.string().max(10),
  order_total: amountSchema,
  order_status: statusSchema,
  display_status: statusSchema,
  customer: z.object({ id: idSchema.nullish(), mobile: textSchema }).nullish(),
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

const orders = async (get: Get, params: Record<string, string>): Promise<Order[]> =>
  parse(listSchema, await get(ORDERS_PATH, { payload_type: 'default', ...params })).orders;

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
  const externalId = customer?.id ?? undefined;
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

const ownOrders = async (get: Get, query: LookupQuery, wanted: Wanted): Promise<Order[]> => {
  const perPage = String(query.recordNumber === null ? Math.min(query.limit, PAGE) : PAGE);
  const searches = [
    ...(wanted.customerId === undefined ? [] : [{ customer_id: wanted.customerId }]),
    ...(wanted.phone === undefined ? [] : [{ customer_phone: wanted.phone }]),
  ];
  const found = await Promise.all(
    searches.map((search) => orders(get, { ...search, per_page: perPage })),
  );
  return found.flat().filter((order) => {
    const owner = ownerOf(order);
    return (
      (wanted.customerId !== undefined && owner?.externalId === wanted.customerId) ||
      (wanted.phone !== undefined && owner?.phone === wanted.phone)
    );
  });
};

/** Among the customer's own orders, and then, for a member of staff, by its id. */
const byNumber = async (
  get: Get,
  query: LookupQuery,
  own: readonly Order[],
  number: string,
): Promise<Order[]> => {
  const id = number.trim().replace(/^#/, '');
  const mine = own.filter((order) => order.id === id);
  if (mine.length > 0 || query.purpose === 'assistant' || !isZidId(id)) {
    return mine;
  }
  return (await orders(get, { order_id: id, per_page: '1' })).filter((order) => order.id === id);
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

/** `Y-m-d H:i:s`, read as Riyadh time, which is what Zid reads date filters as. */
const dateOf = (createdAt: string): string => {
  const date = new Date(`${createdAt.replace(' ', 'T')}+03:00`);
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
    title: `#${order.id}`,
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
    const get = await open(options, signal);
    const own = await ownOrders(get, query, wanted);
    const matches =
      query.recordNumber === null ? own : await byNumber(get, query, own, query.recordNumber);
    const records: FoundRecord[] = await Promise.all(
      newest(matches, Math.min(query.limit, PAGE)).map(async (order, index) => ({
        record: toRecord(
          order,
          index < ZID_TRACKED_ORDERS
            ? parse(detailSchema, await get(`${ORDERS_PATH}/${order.id}/view`)).order.shipping
            : undefined,
        ),
        owner: ownerOf(order),
      })),
    );
    return { records };
  },
});

const storeSchema = z.object({ store: z.object({ title: z.string().max(2000) }) });

/**
 * The store's own name, with the orders a look-up needs read once.
 *
 * @throws {ConnectionError}
 */
export const readZidShop = async (
  options: ZidOptions,
  signal: AbortSignal,
): Promise<ShopIdentity> => {
  const get = await open(options, signal);
  const { store } = parse(storeSchema, await get('/v1/managers/account/store'));
  await orders(get, { per_page: '1' });
  return { name: clip(store.title.trim(), 200) };
};
