import { z } from 'zod';
import { customerLocaleSchema } from './brand.js';
import { contactCreateRequestSchema, contactSearchQuerySchema } from './contact.js';
import { hcPublishedArticleSchema, hcSlugSchema } from './help-center.js';
import { HC_SEARCH_LIMIT_MAX } from './help-center-insights.js';
import {
  messageCreateRequestSchema,
  messagePageQuerySchema,
  requireUnlessTemplate,
  ticketCreateRequestSchema,
  ticketListQuerySchema,
  ticketMessageSchema,
  ticketSchema,
} from './ticket.js';

/**
 * M8: the public REST API (REQUIREMENTS §4.11), its keys, and outbound
 * webhooks (§4.12). Everything a client of `/api/v1` sends or receives is
 * declared here, which is also what the OpenAPI document is generated from.
 */

// --------------------------------------------------------------------------
// API keys (M8-01)
// --------------------------------------------------------------------------

/** Every key starts with this, so a leaked one is recognisable by secret scanners. */
export const API_KEY_PREFIX = 'hd_live_';

/** Characters of the key kept in clear for display: the prefix and four more. */
export const API_KEY_DISPLAY_LENGTH = API_KEY_PREFIX.length + 4;

/**
 * The scopes of REQUIREMENTS §4.11, plus `webhooks:manage` for the webhook
 * routes of M8-02. A scope is also the name of the permission an `/api/v1`
 * route requires, and no staff role holds one, so a key reaches the public API
 * and nothing else.
 */
export const API_SCOPES = [
  'tickets:read',
  'tickets:write',
  'contacts:read',
  'contacts:write',
  'articles:read',
  'webhooks:manage',
] as const;
export const apiScopeSchema = z.enum(API_SCOPES);
export type ApiScope = z.infer<typeof apiScopeSchema>;

export const API_KEY_RATE_LIMIT_DEFAULT = 600;
export const API_KEY_RATE_LIMIT_MAX = 10_000;

export const apiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** `hd_live_` and the next four characters: enough to tell keys apart. */
  prefix: z.string(),
  scopes: z.array(apiScopeSchema),
  rateLimitPerMinute: z.int().positive(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  /** When the key stops working; null for one that never expires. Past it, a key is refused like a revoked one. */
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  /** Who issued and who revoked the key, for the Developers page; null once they are gone. */
  createdByName: z.string().nullable(),
  revokedByName: z.string().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

/** The answer to a create: the only time the key itself is ever returned. */
export const apiKeyCreatedSchema = apiKeySchema.extend({
  key: z.string().startsWith(API_KEY_PREFIX),
});
export type ApiKeyCreated = z.infer<typeof apiKeyCreatedSchema>;

export const apiKeyListSchema = z.object({ keys: z.array(apiKeySchema) });
export type ApiKeyList = z.infer<typeof apiKeyListSchema>;

export const apiKeyCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z
    .array(apiScopeSchema)
    .min(1)
    .max(API_SCOPES.length)
    .refine((scopes) => new Set(scopes).size === scopes.length, 'Name each scope once'),
  rateLimitPerMinute: z.int().min(1).max(API_KEY_RATE_LIMIT_MAX).optional(),
  /** Left out for a key that never expires. Must be in the future; the service checks. */
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type ApiKeyCreateRequest = z.infer<typeof apiKeyCreateRequestSchema>;

export const apiKeyParamSchema = z.object({ brandId: z.uuid(), keyId: z.uuid() });
export type ApiKeyParam = z.infer<typeof apiKeyParamSchema>;

// --------------------------------------------------------------------------
// Outbound webhooks (M8-03)
// --------------------------------------------------------------------------

/** The events of REQUIREMENTS §4.12 an endpoint may subscribe to. */
export const WEBHOOK_EVENTS = [
  'ticket.created',
  'ticket.updated',
  'ticket.replied',
  'ticket.closed',
  'contact.created',
  'csat.received',
  'article.published',
  'ticket.assigned',
  'ticket.status_changed',
  'ticket.merged',
  'message.created',
  'contact.updated',
  'contact.merged',
  'account.created',
  'account.updated',
] as const;
export const webhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

/**
 * What "Send test event" delivers. Not an event an endpoint subscribes to: it
 * is sent to the one endpoint it was asked for, whatever its events.
 */
export const WEBHOOK_TEST_EVENT = 'ping';

/** Every event a delivery can carry: the subscribable ones and the test ping. */
export const webhookDeliveryEventSchema = z.enum([...WEBHOOK_EVENTS, WEBHOOK_TEST_EVENT]);
export type WebhookDeliveryEvent = z.infer<typeof webhookDeliveryEventSchema>;

const SCOPE_BY_WEBHOOK_EVENT: Readonly<Record<WebhookEvent, ApiScope>> = {
  'ticket.created': 'tickets:read',
  'ticket.updated': 'tickets:read',
  'ticket.replied': 'tickets:read',
  'ticket.closed': 'tickets:read',
  'csat.received': 'tickets:read',
  'contact.created': 'contacts:read',
  'article.published': 'articles:read',
  'ticket.assigned': 'tickets:read',
  'ticket.status_changed': 'tickets:read',
  'ticket.merged': 'tickets:read',
  'message.created': 'tickets:read',
  'contact.updated': 'contacts:read',
  'contact.merged': 'contacts:read',
  'account.created': 'contacts:read',
  'account.updated': 'contacts:read',
};

/**
 * The read scopes an endpoint's events need: a delivery carries the same data
 * `GET /api/v1/...` would show a key holding that scope, so a key that could
 * not read it there may not subscribe to it here (ASVS 4.1.3). The test ping
 * and anything unknown carry nothing of the brand's and need no scope.
 */
export const scopesForEvents = (events: readonly string[]): ApiScope[] => {
  const scopes = new Set<ApiScope>();
  for (const event of events) {
    const known = webhookEventSchema.safeParse(event);
    if (known.success) {
      scopes.add(SCOPE_BY_WEBHOOK_EVENT[known.data]);
    }
  }
  return [...scopes];
};

/**
 * The retry schedule of `webhook.deliver`, as the Developers page explains it:
 * eight attempts, the second 30 s after the first, each wait twice the last.
 * The job's own options in `@helpdock/jobs` are held to these by a test in the
 * api, because that package does not depend on this one.
 */
export const WEBHOOK_DELIVERY_ATTEMPTS = 8;
export const WEBHOOK_RETRY_BASE_MS = 30_000;

/** How long a receiver has to answer before the attempt counts as failed. */
export const WEBHOOK_TIMEOUT_MS = 15_000;

/** The header every delivery is signed in: `t=<unix seconds>,v1=<hex HMAC-SHA256>`. */
export const WEBHOOK_SIGNATURE_HEADER = 'x-helpdock-signature';
/** Every signing secret starts with this, so a leaked one is recognisable. */
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

/**
 * `http` is accepted by the schema and refused by the service unless the
 * address is in `OUTBOUND_ALLOW_CIDRS`: an operator's own service may not
 * speak TLS, a stranger's endpoint must (see `webhook-destination.ts`).
 */
const webhookUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(2_000)
  .refine((value) => {
    // A refinement runs even after the URL check failed, so this parse may not.
    const url = URL.parse(value);
    return url === null || (url.username === '' && url.password === '');
  }, 'A webhook URL may not carry credentials');

const webhookEventsSchema = z
  .array(webhookEventSchema)
  .min(1)
  .max(WEBHOOK_EVENTS.length)
  .refine((events) => new Set(events).size === events.length, 'Name each event once');

export const webhookSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  description: z.string(),
  events: z.array(webhookEventSchema),
  includeInternalNotes: z.boolean().default(false),
  enabled: z.boolean(),
  /** `failures` when Helpdock switched the endpoint off after repeated failed deliveries. */
  disabledReason: z.enum(['failures']).nullable(),
  consecutiveFailures: z.int().nonnegative(),
  secretRotatedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Webhook = z.infer<typeof webhookSchema>;

/** A create or a rotation: the only times the signing secret is returned. */
export const webhookWithSecretSchema = webhookSchema.extend({
  secret: z.string().startsWith(WEBHOOK_SECRET_PREFIX),
});
export type WebhookWithSecret = z.infer<typeof webhookWithSecretSchema>;

export const webhookListSchema = z.object({ webhooks: z.array(webhookSchema) });
export type WebhookList = z.infer<typeof webhookListSchema>;

export const webhookCreateRequestSchema = z.object({
  url: webhookUrlSchema,
  description: z.string().trim().max(200).optional(),
  events: webhookEventsSchema,
  includeInternalNotes: z.boolean().optional(),
});
export type WebhookCreateRequest = z.infer<typeof webhookCreateRequestSchema>;

/** `enabled: true` is how an endpoint switched off after failures is put back. */
export const webhookUpdateRequestSchema = z
  .object({
    url: webhookUrlSchema.optional(),
    description: z.string().trim().max(200).optional(),
    events: webhookEventsSchema.optional(),
    includeInternalNotes: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'Change at least one field' });
export type WebhookUpdateRequest = z.infer<typeof webhookUpdateRequestSchema>;

export const webhookDeliveryStatusSchema = z.enum(['pending', 'succeeded', 'failed', 'skipped']);
export type WebhookDeliveryStatus = z.infer<typeof webhookDeliveryStatusSchema>;

/** One row of the delivery log. What the receiver said is kept to 1 KB (DOMAIN-RULES §13). */
export const webhookDeliverySchema = z.object({
  id: z.uuid(),
  webhookId: z.uuid(),
  eventId: z.uuid(),
  event: webhookDeliveryEventSchema,
  status: webhookDeliveryStatusSchema,
  attempts: z.int().nonnegative(),
  responseStatus: z.int().nullable(),
  responseExcerpt: z.string().nullable(),
  durationMs: z.int().nonnegative().nullable(),
  error: z.string().nullable(),
  replayOf: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  lastAttemptAt: z.iso.datetime().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

export const WEBHOOK_DELIVERY_PAGE_SIZE = 50;

export const webhookDeliveryListSchema = z.object({
  deliveries: z.array(webhookDeliverySchema),
  /** Opaque; pass it back as `?cursor=` for the next page. Null on the last. */
  nextCursor: z.string().nullable(),
});
export type WebhookDeliveryList = z.infer<typeof webhookDeliveryListSchema>;

/**
 * One delivery with the request as it was sent: the frozen body and the
 * headers of its last attempt, signature included. The signature is a MAC of a
 * body the Admin can already read, so it gives nothing away; the secret is not
 * here.
 */
export const webhookDeliveryDetailSchema = webhookDeliverySchema.extend({
  request: z.object({
    method: z.literal('POST'),
    url: z.string(),
    headers: z.array(z.object({ name: z.string(), value: z.string() })),
    body: z.string(),
  }),
});
export type WebhookDeliveryDetail = z.infer<typeof webhookDeliveryDetailSchema>;

/** An endpoint as the Developers page lists it: with its last day and its last delivery. */
export const webhookOverviewSchema = webhookSchema.extend({
  createdByName: z.string().nullable(),
  last24h: z.object({
    total: z.int().nonnegative(),
    succeeded: z.int().nonnegative(),
  }),
  lastDelivery: webhookDeliverySchema.nullable(),
});
export type WebhookOverview = z.infer<typeof webhookOverviewSchema>;

export const webhookOverviewListSchema = z.object({ webhooks: z.array(webhookOverviewSchema) });
export type WebhookOverviewList = z.infer<typeof webhookOverviewListSchema>;

/**
 * Why an endpoint was refused when it was added or changed: plain `http` to an
 * address the operator has not allowed, a name that resolves to a private,
 * loopback or metadata address (DOMAIN-RULES §13), or, for an API key, events
 * whose data the key's scopes do not let it read (`scopesForEvents`).
 */
export const webhooksRefusalSchema = z.enum([
  'webhook-https-required',
  'webhook-destination-blocked',
  'webhook-event-scope',
]);
export type WebhooksRefusal = z.infer<typeof webhooksRefusalSchema>;

export const webhookDeliveryQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(WEBHOOK_DELIVERY_PAGE_SIZE).optional(),
});
export type WebhookDeliveryQuery = z.infer<typeof webhookDeliveryQuerySchema>;

export const webhookParamSchema = z.object({ brandId: z.uuid(), webhookId: z.uuid() });
export type WebhookParam = z.infer<typeof webhookParamSchema>;
export const webhookDeliveryParamSchema = webhookParamSchema.extend({ deliveryId: z.uuid() });
export type WebhookDeliveryParam = z.infer<typeof webhookDeliveryParamSchema>;

/**
 * What every delivery's body is. `id` is the event's, the same on a retry and
 * on a replay, so a receiver dedupes on it.
 */
export const webhookEnvelopeSchema = z.object({
  id: z.uuid(),
  event: webhookDeliveryEventSchema,
  createdAt: z.iso.datetime(),
  brandId: z.uuid(),
  departmentId: z.uuid().nullable().optional(),
  data: z.record(z.string(), z.unknown()),
});
export type WebhookEnvelope = z.infer<typeof webhookEnvelopeSchema>;

// --------------------------------------------------------------------------
// REST v1 (M8-02)
// --------------------------------------------------------------------------

/** The header a `POST` carries to be retried safely; its answer is kept for 24 hours. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[\x21-\x7e]+$/, 'Printable ASCII without spaces');

/**
 * A ticket filed through the API. The admin's create, minus the channel, which
 * is always `api`, and the composer's `clientId`; idempotency is the
 * `Idempotency-Key` header's job here.
 */
const {
  channel: _channel,
  clientId: _clientId,
  ...ticketCreateShape
} = ticketCreateRequestSchema.shape;

export const v1TicketCreateRequestSchema = z
  .object(ticketCreateShape)
  .superRefine(requireUnlessTemplate);
export type V1TicketCreateRequest = z.infer<typeof v1TicketCreateRequestSchema>;

/**
 * The public list includes snoozed tickets unless told otherwise (M14-02): an
 * integration that syncs by listing must not lose tickets because an agent put
 * one away. The admin list's default is `exclude`.
 */
export const v1TicketListQuerySchema = ticketListQuerySchema.extend({
  snoozed: ticketListQuerySchema.shape.snoozed.default('include'),
});

export const v1TicketSchema = ticketSchema;

/** A ticket with the start of its thread, as a create or a read answers. */
export const v1TicketDetailSchema = z.object({
  ticket: ticketSchema,
  messages: z.array(ticketMessageSchema),
});
export type V1TicketDetail = z.infer<typeof v1TicketDetailSchema>;

/**
 * A reply or a note from an integration. Attachments, the time tracker and the
 * email sender are the admin composer's and are not part of the public API.
 */
export const v1MessageCreateRequestSchema = messageCreateRequestSchema.pick({
  kind: true,
  bodyHtml: true,
  clientId: true,
});
export type V1MessageCreateRequest = z.infer<typeof v1MessageCreateRequestSchema>;

export const v1MessagePageQuerySchema = messagePageQuerySchema;

export const v1TicketParamSchema = z.object({ ticketId: z.uuid() });
export type V1TicketParam = z.infer<typeof v1TicketParamSchema>;

/**
 * Upsert: a contact with this `externalId`, or else holding one of these
 * identifiers, is updated; otherwise one is created.
 */
export const v1ContactUpsertRequestSchema = contactCreateRequestSchema;
export type V1ContactUpsertRequest = z.infer<typeof v1ContactUpsertRequestSchema>;

export const v1ContactSearchQuerySchema = contactSearchQuerySchema.pick({
  search: true,
  cursor: true,
  limit: true,
});
export type V1ContactSearchQuery = z.infer<typeof v1ContactSearchQuerySchema>;

export const v1ContactIdentitySchema = z.object({
  kind: z.string(),
  value: z.string(),
  verified: z.boolean(),
});

export const v1ContactSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  externalId: z.string().nullable(),
  locale: customerLocaleSchema.nullable(),
  timezone: z.string().nullable(),
  identities: z.array(v1ContactIdentitySchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type V1Contact = z.infer<typeof v1ContactSchema>;

/** Which of the three an upsert did, so an integration can tell a new contact from a match. */
export const v1ContactUpsertSchema = z.object({
  contact: v1ContactSchema,
  created: z.boolean(),
});
export type V1ContactUpsert = z.infer<typeof v1ContactUpsertSchema>;

export const v1ContactListSchema = z.object({
  contacts: z.array(v1ContactSchema),
  nextCursor: z.string().nullable(),
});
export type V1ContactList = z.infer<typeof v1ContactListSchema>;

export const v1ContactParamSchema = z.object({ contactId: z.uuid() });

/** Articles are read as a visitor reads them: published and public only (DOMAIN-RULES §5). */
export const v1ArticleSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  locale: customerLocaleSchema.default('en'),
  limit: z.coerce.number().int().min(1).max(HC_SEARCH_LIMIT_MAX).default(10),
  offset: z.coerce.number().int().min(0).max(1_000).default(0),
});
export type V1ArticleSearchQuery = z.infer<typeof v1ArticleSearchQuerySchema>;

export const v1ArticleHitSchema = z.object({
  articleId: z.uuid(),
  slug: z.string(),
  locale: customerLocaleSchema,
  title: z.string(),
  snippet: z.string(),
  sectionTitle: z.string(),
});

export const v1ArticleSearchSchema = z.object({
  hits: z.array(v1ArticleHitSchema),
  total: z.int().nonnegative(),
});
export type V1ArticleSearch = z.infer<typeof v1ArticleSearchSchema>;

export const v1ArticleParamSchema = z.object({ slug: hcSlugSchema });
export const v1ArticleQuerySchema = z.object({ locale: customerLocaleSchema.default('en') });
export type V1ArticleQuery = z.infer<typeof v1ArticleQuerySchema>;

export const v1ArticleSchema = hcPublishedArticleSchema;

export const v1WebhookParamSchema = z.object({ webhookId: z.uuid() });
export type V1WebhookParam = z.infer<typeof v1WebhookParamSchema>;
export const v1WebhookDeliveryParamSchema = v1WebhookParamSchema.extend({ deliveryId: z.uuid() });
export type V1WebhookDeliveryParam = z.infer<typeof v1WebhookDeliveryParamSchema>;

/** M14-28: deliberately small message view; no email headers or attachment metadata. */
export const webhookMessageSchema = ticketMessageSchema
  .pick({
    id: true,
    ticketId: true,
    seq: true,
    kind: true,
    authorType: true,
    authorId: true,
    channel: true,
    createdAt: true,
  })
  .extend({
    public: z.boolean(),
    bodyHtml: z.string().optional(),
    bodyText: z.string().optional(),
  });

const webhookAccountSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  domain: z.string().nullable(),
  custom: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const additionalWebhookDataSchemas = {
  'ticket.assigned': z.object({
    ticket: ticketSchema,
    assigneeId: z.uuid(),
    assignedBy: z.enum(['person', 'rule', 'round_robin', 'skill_based', 'sla']),
    actorId: z.uuid().nullable(),
  }),
  'ticket.status_changed': z.object({
    ticket: ticketSchema,
    previousStatusId: z.uuid(),
    statusId: z.uuid(),
  }),
  'ticket.merged': z.object({
    ticket: ticketSchema,
    mergedIntoId: z.uuid(),
    previousDepartmentId: z.uuid(),
  }),
  'message.created': z.object({ message: webhookMessageSchema }),
  'contact.updated': z.object({ contact: v1ContactSchema }),
  'contact.merged': z.object({ contact: v1ContactSchema, mergedContactId: z.uuid() }),
  'account.created': z.object({ account: webhookAccountSchema }),
  'account.updated': z.object({ account: webhookAccountSchema }),
} as const;

/** Outbound data contracts for OpenAPI; the M14-28 producers validate their output with these. */
export const webhookDataSchemas = {
  'ticket.created': z.object({ ticket: ticketSchema }),
  'ticket.updated': z.object({ ticket: ticketSchema }),
  'ticket.closed': z.object({ ticket: ticketSchema }),
  'ticket.replied': z.object({ ticket: ticketSchema, message: ticketMessageSchema }),
  'contact.created': z.object({ contact: v1ContactSchema }),
  'csat.received': z.object({
    survey: z.object({
      id: z.uuid(),
      ticketId: z.uuid(),
      rating: z.number(),
      comment: z.string().nullable(),
      ratedAt: z.iso.datetime().nullable(),
    }),
  }),
  'article.published': z.object({
    article: z.object({
      id: z.uuid(),
      slug: z.string(),
      locale: customerLocaleSchema,
      title: z.string().nullable(),
      visibility: z.string(),
      publishedAt: z.iso.datetime().nullable(),
    }),
  }),
  ...additionalWebhookDataSchemas,
} as const;
