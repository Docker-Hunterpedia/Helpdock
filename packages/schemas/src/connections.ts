import { z } from 'zod';
import { normalisePhone } from './contact.js';

/**
 * Connected systems (M24, DOMAIN-RULES §22): the one record shape every
 * connector returns, and the API of Settings › Connected systems and the
 * customer records card.
 */

export const MAX_CONNECTIONS_PER_BRAND = 5;
/** The most records one look-up of one connection returns. */
export const MAX_RECORDS_PER_LOOKUP = 20;
export const MAX_RECORD_FIELDS = 20;
export const CONNECTION_NAME_MAX = 60;
/** A secret an admin supplies for an own system has to be at least this long. */
export const CONNECTION_SECRET_MIN = 32;

export const connectionKindSchema = z.enum(['woocommerce', 'shopify', 'zid', 'salla', 'custom']);
export type ConnectionKind = z.infer<typeof connectionKindSchema>;

export const connectionStatusSchema = z.enum(['pending', 'connected', 'needs_auth', 'error']);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

/**
 * Why a look-up of one connection has no answer. Fixed codes: the connected
 * system's own words are never stored or shown.
 */
export const connectionErrorCodeSchema = z.enum([
  'timeout',
  'unreachable',
  'blocked_destination',
  'auth_failed',
  /** The key works but can also change the shop, so it is not used. */
  'key_can_write',
  /** The key works but may not read what a look-up needs. */
  'missing_access',
  'rate_limited',
  'server_error',
  'invalid_response',
  'response_too_large',
  /** The customer has more orders than one look-up reads through. */
  'too_many_to_search',
  /** The customer has nothing this connection can search by. Not "no records". */
  'no_identifier',
  /** No connector for this kind of connection, or one that cannot do this look-up. */
  'unsupported',
]);
export type ConnectionErrorCode = z.infer<typeof connectionErrorCodeSchema>;

export const identifierKindSchema = z.enum(['externalId', 'email', 'phone']);
export type IdentifierKind = z.infer<typeof identifierKindSchema>;

/** Who reads a record: a member of staff, or the model answering the customer. */
export const recordAudienceSchema = z.enum(['agent', 'assistant']);
export type RecordAudience = z.infer<typeof recordAudienceSchema>;

/**
 * A field one of Helpdock's own connectors names, so the card can label it in
 * the reader's language. `label` is what shows without it. An own system's
 * fields have no key: its words are its own.
 */
export const recordFieldKeySchema = z.enum([
  'items',
  'total',
  'refunded',
  'tracking',
  'trackingLink',
]);
export type RecordFieldKey = z.infer<typeof recordFieldKeySchema>;

export const recordFieldSchema = z.object({
  key: recordFieldKeySchema.optional(),
  label: z.string().min(1).max(60),
  value: z.string().max(500),
  /** `customer` may reach the assistant; everything else is for staff. */
  audience: z.enum(['customer', 'agent']).default('agent'),
});
export type RecordField = z.infer<typeof recordFieldSchema>;

export const customerRecordSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.string().min(1).max(60),
  title: z.string().min(1).max(200),
  status: z.string().max(60),
  date: z.iso.datetime({ offset: true }),
  /** The record in the shop's own admin. Staff only; a link to open, never `javascript:`. */
  url: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .nullable()
    .default(null),
  fields: z.array(recordFieldSchema).max(MAX_RECORD_FIELDS).default([]),
});
export type CustomerRecord = z.infer<typeof customerRecordSchema>;

/**
 * A record as the card gets it. `matched`: it is this customer's, as far as the
 * system says; false only for one a member of staff opened by number.
 * `verified`: it was matched by a proven identifier.
 */
export const lookedUpRecordSchema = customerRecordSchema.extend({
  matched: z.boolean(),
  verified: z.boolean(),
});
export type LookedUpRecord = z.infer<typeof lookedUpRecordSchema>;

const connectionNameSchema = z.string().trim().min(1).max(CONNECTION_NAME_MAX);
/** `http` parses so the api can answer "use https" rather than "not an address". */
export const connectionUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(2000)
  .refine((value) => {
    const url = URL.parse(value);
    return url !== null && url.username === '' && url.password === '';
  }, 'No user name or password in the address')
  // The address is shown and audited, so it must not be where a token is put.
  .refine((value) => !/[?#]/.test(value), 'No query string or fragment in the address');
const departmentIdsSchema = z.array(z.uuid()).max(100);

export const connectionSchema = z.object({
  id: z.uuid(),
  kind: connectionKindSchema,
  name: z.string(),
  baseUrl: z.string(),
  status: connectionStatusSchema,
  lastErrorCode: connectionErrorCodeSchema.nullable(),
  externalIdIsCustomerId: z.boolean(),
  showToAgents: z.boolean(),
  useInAutoReply: z.boolean(),
  /** Empty: every department. */
  departmentIds: z.array(z.uuid()),
  /** What this kind of system finds a customer by. Empty when it has no connector yet. */
  searchesBy: z.array(identifierKindSchema),
  /** The last look-up that reached the system, while Redis remembers it. */
  lastLookupAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Connection = z.infer<typeof connectionSchema>;

export const connectionListSchema = z.object({
  connections: z.array(connectionSchema),
  limit: z.number().int(),
});
export type ConnectionList = z.infer<typeof connectionListSchema>;

const connectionSwitches = {
  externalIdIsCustomerId: z.boolean().optional(),
  showToAgents: z.boolean().optional(),
  useInAutoReply: z.boolean().optional(),
  departmentIds: departmentIdsSchema.optional(),
};

/** A WooCommerce REST key and secret, as WooCommerce writes them. */
export const wooCommerceKeySchema = z
  .string()
  .trim()
  .regex(/^ck_[0-9a-f]{40}$/);
export const wooCommerceSecretSchema = z
  .string()
  .trim()
  .regex(/^cs_[0-9a-f]{40}$/);

const SHOPIFY_HOST = /^[a-z0-9][a-z0-9-]{0,59}\.myshopify\.com$/;

/** The `*.myshopify.com` host an address names, or `null`. Nothing else is ever called. */
export const shopifyHost = (address: string): string | null => {
  const bare = address
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/$/, '');
  return SHOPIFY_HOST.test(bare) ? bare : null;
};

const shopifyAddressSchema = z
  .string()
  .max(200)
  .refine((value) => shopifyHost(value) !== null, 'Use the store’s myshopify.com address')
  .transform((value) => `https://${shopifyHost(value)}`);

/** A client id or secret of a Shopify app: printable, no spaces. */
export const shopifyCredentialSchema = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]{10,200}$/);

/** Where every Zid store is read from; the merchant types no address. */
export const ZID_BASE_URL = 'https://api.zid.sa';

/** A token or id of a Zid app as pasted, with a copied `Bearer ` taken off. */
export const zidTokenSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/^Bearer(\s+|$)/i, ''))
  .pipe(z.string().regex(/^[\x21-\x7e]{1,8000}$/));

/** Where every Salla store is read from; the merchant types no address. */
export const SALLA_BASE_URL = 'https://api.salla.dev';

/** A client id, client secret or webhook secret of a Salla app as pasted. */
export const sallaCredentialSchema = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]{8,500}$/);

export const connectionCreateRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('custom'),
    name: connectionNameSchema,
    baseUrl: connectionUrlSchema,
    ...connectionSwitches,
  }),
  z
    .strictObject({
      kind: z.literal('woocommerce'),
      /** The shop's host, until the admin names it when confirming. */
      name: connectionNameSchema.optional(),
      baseUrl: connectionUrlSchema,
      /** A pasted read-only key. Without both, the owner approves on their site. */
      consumerKey: wooCommerceKeySchema.optional(),
      consumerSecret: wooCommerceSecretSchema.optional(),
      ...connectionSwitches,
    })
    .refine(
      ({ consumerKey, consumerSecret }) =>
        (consumerKey === undefined) === (consumerSecret === undefined),
      { path: ['consumerSecret'], message: 'Give both the key and the secret' },
    ),
  z.strictObject({
    kind: z.literal('shopify'),
    /** The shop's host, until the admin names it when confirming. */
    name: connectionNameSchema.optional(),
    baseUrl: shopifyAddressSchema,
    clientId: shopifyCredentialSchema,
    clientSecret: shopifyCredentialSchema,
    ...connectionSwitches,
  }),
  z.strictObject({
    kind: z.literal('zid'),
    name: connectionNameSchema.optional(),
    clientId: zidTokenSchema,
    clientSecret: zidTokenSchema,
    /** `authorization` of Zid's token response. */
    authorizationToken: zidTokenSchema,
    /** `access_token` of Zid's token response. */
    managerToken: zidTokenSchema,
    refreshToken: zidTokenSchema,
    ...connectionSwitches,
  }),
  z.strictObject({
    kind: z.literal('salla'),
    /** The id in the webhook address the admin was given, from `salla-address`. */
    id: z.uuid(),
    name: connectionNameSchema.optional(),
    clientId: sallaCredentialSchema,
    clientSecret: sallaCredentialSchema,
    webhookSecret: sallaCredentialSchema,
    ...connectionSwitches,
  }),
]);
export type ConnectionCreateRequest = z.infer<typeof connectionCreateRequestSchema>;

/** Where the shop's owner approves read access, and until when that link works. */
export const connectionApprovalLinkSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  expiresAt: z.iso.datetime(),
});
export type ConnectionApprovalLink = z.infer<typeof connectionApprovalLinkSchema>;

/**
 * The answer to a create. An own system gets its `signingSecret`, the only
 * response that carries one; a shop the owner approves gets `approval`.
 */
export const connectionCreatedSchema = connectionSchema.extend({
  signingSecret: z.string().optional(),
  approval: connectionApprovalLinkSchema.optional(),
});
export type ConnectionCreated = z.infer<typeof connectionCreatedSchema>;

/** `received`: keys are stored and wait to be confirmed. */
export const connectionApprovalStateSchema = z.object({
  state: z.enum(['waiting', 'expired', 'received']),
});
export type ConnectionApprovalState = z.infer<typeof connectionApprovalStateSchema>;

const webhookUrlSchema = z.url({ protocol: /^https$/ });

/** Before a Salla connection exists: its id and the address Salla is to send to. */
export const sallaAddressSchema = z.object({
  connectionId: z.uuid(),
  webhookUrl: webhookUrlSchema,
});
export type SallaAddress = z.infer<typeof sallaAddressSchema>;

/** `received`: Salla's keys arrived and wait to be confirmed. */
export const sallaStateSchema = z.object({
  state: z.enum(['waiting', 'received']),
  webhookUrl: webhookUrlSchema,
});
export type SallaState = z.infer<typeof sallaStateSchema>;

const sallaExpiresSchema = z.union([
  z.number().int().positive(),
  z
    .string()
    .regex(/^\d{1,12}$/)
    .transform(Number),
]);

/**
 * Salla's `app.store.authorize` delivery, read only after its signature was
 * checked. Unknown properties are dropped, so nothing else of it is kept.
 */
export const sallaAuthorizeEventSchema = z.object({
  event: z.literal('app.store.authorize'),
  merchant: z.number().int().positive(),
  created_at: z.string().max(100),
  data: z.object({
    access_token: z.string().min(1).max(4000),
    refresh_token: z.string().min(1).max(4000),
    /** A Unix time in the event's documentation, a duration in the token answer's. */
    expires: sallaExpiresSchema,
    scope: z.string().max(4000).optional(),
    token_type: z.string().regex(/^bearer$/i),
  }),
});
export type SallaAuthorizeEvent = z.infer<typeof sallaAuthorizeEventSchema>;

/**
 * What every delivery is read as first: Salla posts all of an app's events to
 * the one address. Only the three fields that decide what to do with it.
 */
export const sallaEventSchema = z.object({
  event: z.string().max(100),
  merchant: z.number().int().positive().optional().catch(undefined),
  created_at: z.string().max(100).optional().catch(undefined),
});
export type SallaEvent = z.infer<typeof sallaEventSchema>;

/**
 * What the shop calls itself, read with the stored key from the address the
 * admin typed. `revision` names the credentials it was read with; confirming
 * sends it back.
 */
export const connectionShopSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('ok'),
    name: z.string().max(200),
    revision: z.number().int(),
    /** Set when the key only reaches orders of the last so many days. */
    recentOnlyDays: z.number().int().positive().optional(),
    /** The vendor did not say what the key may do, so Helpdock cannot promise. */
    accessUnchecked: z.boolean().optional(),
  }),
  z.object({ outcome: z.literal('error'), code: connectionErrorCodeSchema }),
]);
export type ConnectionShop = z.infer<typeof connectionShopSchema>;

/**
 * What WooCommerce posts after the owner presses Approve (`class-wc-auth.php`).
 * `user_id` is the reference Helpdock put in the approval address.
 */
export const wooCommerceCallbackSchema = z.strictObject({
  key_id: z.coerce.number().int().positive(),
  user_id: z.string().max(100),
  consumer_key: wooCommerceKeySchema,
  consumer_secret: wooCommerceSecretSchema,
  key_permissions: z.literal('read'),
});

export const connectionUpdateRequestSchema = z.strictObject({
  name: connectionNameSchema.optional(),
  /** Changing it needs `secret` too, and puts the connection back to `pending`. */
  baseUrl: connectionUrlSchema.optional(),
  secret: z.string().min(CONNECTION_SECRET_MIN).max(500).optional(),
  /** Switches a `pending` connection on. */
  confirm: z.literal(true).optional(),
  /** With `confirm` of a shop: the `revision` of the shop name the admin was shown. */
  revision: z.number().int().optional(),
  ...connectionSwitches,
});
export type ConnectionUpdateRequest = z.infer<typeof connectionUpdateRequestSchema>;

const TEST_VALUE_PROBLEM: Readonly<Record<IdentifierKind, string>> = {
  email: 'Give an email address',
  phone: 'Give the number with its country code',
  externalId: 'Give the customer id',
};

const isValueOf = (kind: IdentifierKind, value: string): boolean => {
  if (kind === 'externalId') {
    return value !== '';
  }
  return kind === 'email' ? z.email().safeParse(value).success : normalisePhone(value).ok;
};

/** One identifier to look up, of a kind the connection searches by. */
export const connectionTestRequestSchema = z
  .strictObject({ kind: identifierKindSchema, value: z.string().trim().max(320) })
  .superRefine(({ kind, value }, context) => {
    if (!isValueOf(kind, value)) {
      context.addIssue({ code: 'custom', path: ['value'], message: TEST_VALUE_PROBLEM[kind] });
    }
  });
export type ConnectionTestRequest = z.infer<typeof connectionTestRequestSchema>;

export const connectionTestResultSchema = z.object({
  outcome: z.enum(['ok', 'error']),
  /** How many records the identifier has. 0 when the outcome is `error`. */
  records: z.number().int(),
  /** Set when only records of the last so many days could be counted. */
  recentOnlyDays: z.number().int().positive().optional(),
  code: connectionErrorCodeSchema.nullable(),
  durationMs: z.number().int(),
});
export type ConnectionTestResult = z.infer<typeof connectionTestResultSchema>;

export const connectionBrandParamSchema = z.object({ brandId: z.uuid() });
export const connectionParamSchema = z.object({ brandId: z.uuid(), connectionId: z.uuid() });
export const ticketRecordsParamSchema = z.object({ brandId: z.uuid(), ticketId: z.uuid() });
export const contactRecordsParamSchema = z.object({ brandId: z.uuid(), contactId: z.uuid() });

/** `number` is "Find by order number" on the card. */
export const recordsQuerySchema = z.strictObject({
  number: z.string().trim().min(1).max(100).optional(),
});
export type RecordsQuery = z.infer<typeof recordsQuerySchema>;

const identifierSchema = z.object({ value: z.string(), verified: z.boolean() });
export type Identifier = z.infer<typeof identifierSchema>;

/** The identifiers of one customer, one of each kind at most. */
export const customerIdentifiersSchema = z.object({
  externalId: identifierSchema.optional(),
  email: identifierSchema.optional(),
  phone: identifierSchema.optional(),
});
export type CustomerIdentifiers = z.infer<typeof customerIdentifiersSchema>;

const connectionResultBase = {
  connectionId: z.uuid(),
  name: z.string(),
  kind: connectionKindSchema,
};

/** Set when the system only showed the last so many days: an older record may exist. */
const recentOnly = { recentOnlyDays: z.number().int().positive().optional() };

export const connectionRecordsSchema = z.discriminatedUnion('status', [
  z.object({
    ...connectionResultBase,
    status: z.literal('records'),
    records: z.array(lookedUpRecordSchema).min(1),
    ...recentOnly,
  }),
  z.object({ ...connectionResultBase, status: z.literal('empty'), ...recentOnly }),
  z.object({
    ...connectionResultBase,
    status: z.literal('error'),
    code: connectionErrorCodeSchema,
  }),
]);
export type ConnectionRecords = z.infer<typeof connectionRecordsSchema>;

export const customerRecordsSchema = z.object({
  /** What the customer was looked up by, so the card can say it. */
  customer: customerIdentifiersSchema,
  /** One per connection that is on for this ticket or contact. None: no card. */
  results: z.array(connectionRecordsSchema),
});
export type CustomerRecords = z.infer<typeof customerRecordsSchema>;

export const connectionsRefusalSchema = z.enum([
  'connection-limit',
  'connection-https-required',
  'connection-destination-blocked',
  'connection-secret-required',
  'connection-department-unknown',
  'connection-contact-anonymised',
  /** The keys or the connection changed after the admin was shown the shop. */
  'connection-changed',
  /** This system's address and keys are set by connecting it again. */
  'connection-reconnect',
  /** Approval needs Helpdock itself to be on `https`. */
  'connection-approval-unavailable',
]);
export type ConnectionsRefusal = z.infer<typeof connectionsRefusalSchema>;
