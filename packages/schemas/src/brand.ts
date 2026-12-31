import { CUSTOMER_LOCALES } from '@helpdock/i18n/registry';
import { z } from 'zod';
import { contentPolicySchema } from './media.js';
import { portalSettingsSchema } from './portal.js';
import { priorityLabelsSchema } from './priority-labels.js';

/** The staff app's languages: `users.locale`, staff email and the admin (REQUIREMENTS §3). */
export const localeSchema = z.enum(['en', 'ar']);

/** Every language a customer may be spoken to in (M17-01): the registry of `@helpdock/i18n`. */
export const customerLocaleSchema = z.enum(CUSTOMER_LOCALES);

/** `deleting` is the 30-day grace window of DOMAIN-RULES §11. */
export const brandStatusSchema = z.enum(['active', 'deleting', 'deleted']);

/**
 * `Intl.supportedValuesOf('timeZone')` is the list every current browser and
 * Node 24 agree on, so the picker and the api validate against the same names.
 * It leaves out `UTC`, which is the column default and a perfectly good answer
 * for an install that has not decided yet, so it is added back.
 */
let timeZones: ReadonlySet<string> | undefined;

export const supportedTimeZones = (): ReadonlySet<string> => {
  timeZones ??= new Set(['UTC', ...Intl.supportedValuesOf('timeZone')]);

  return timeZones;
};

export const isSupportedTimeZone = (value: string): boolean => supportedTimeZones().has(value);

export const timezoneSchema = z
  .string()
  .refine(isSupportedTimeZone, 'must be an IANA time zone name');

// --------------------------------------------------------------------------
// Brand-level ticketing settings (M1-01)
// --------------------------------------------------------------------------

/**
 * What a customer reply to a closed ticket does (DOMAIN-RULES §2.3). A
 * discriminated union rather than a nullable number, so "always" and "never"
 * cannot be written as a day count nobody reads, and so a fourth rule later is
 * a new member instead of a new meaning for an old field.
 */
export const REOPEN_WITHIN_DAYS_DEFAULT = 7;
export const REOPEN_WITHIN_DAYS_MAX = 365;

export const reopenPolicySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('within_days'),
    days: z.int().min(1).max(REOPEN_WITHIN_DAYS_MAX),
  }),
  z.object({ kind: z.literal('always') }),
  z.object({ kind: z.literal('never') }),
]);
export type ReopenPolicy = z.infer<typeof reopenPolicySchema>;

export const CUSTOMER_ID_LABEL_MAX = 120;

const customerIdLabelTextSchema = z.string().trim().min(1).max(CUSTOMER_ID_LABEL_MAX).nullable();

/** M23-02: the brand's own name for "Customer id" (`external_id`), per language. */
export const customerIdLabelSchema = z.object({
  en: customerIdLabelTextSchema.default(null),
  ar: customerIdLabelTextSchema.default(null),
});
export type CustomerIdLabel = z.infer<typeof customerIdLabelSchema>;

/** The reader's language, then the other one. `null` means "Customer id". */
export const resolveCustomerIdLabel = (
  label: CustomerIdLabel,
  locale: 'en' | 'ar',
): string | null => (locale === 'ar' ? (label.ar ?? label.en) : (label.en ?? label.ar));

/** A field left blank is a field not set. */
const blankAsNull = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/** `PATCH …/custom-fields/customer-id-label`: both languages, each a text or `null`. */
export const customerIdLabelUpdateRequestSchema = z.object({
  en: z.preprocess(blankAsNull, customerIdLabelTextSchema),
  ar: z.preprocess(blankAsNull, customerIdLabelTextSchema),
});
export type CustomerIdLabelUpdateRequest = z.infer<typeof customerIdLabelUpdateRequestSchema>;

/**
 * The `brands.settings` column: per-brand ticketing behaviour that later
 * deliverables read. M1-01 stores and serves it; M1-08 is what acts on it.
 *
 * Every key carries a default, so a row written before a key existed parses
 * into the current shape instead of failing. That is what makes adding a key a
 * migration nobody has to write: the column keeps its old JSON and the schema
 * fills the gap on the way out.
 */
export const brandSettingsSchema = z.object({
  /**
   * Moves a ticket to "Awaiting customer" when an agent sends a public reply
   * (DOMAIN-RULES §2.1). On by default, as that rule says.
   */
  autoAwaitOnAgentReply: z.boolean().default(true),
  reopenPolicy: reopenPolicySchema.default({
    kind: 'within_days',
    days: REOPEN_WITHIN_DAYS_DEFAULT,
  }),
  /**
   * What the brand allows in a message: text, emoji, images, video, voice and
   * files (M1-10). It lives in here rather than in a column of its own for the
   * reasons above — it is the brand's own configuration, read whole with the
   * brand, and never queried across brands. See
   * {@link ./media.js contentPolicySchema}.
   */
  contentPolicy: contentPolicySchema.default(contentPolicySchema.parse({})),
  /**
   * Whether the "Mark as spam" dialog offers "Block sender" (M1-11). On by
   * default: the artboard draws it ticked, and a brand that finds agents
   * blocking too eagerly turns it off on Ticketing › Spam.
   */
  offerBlockSender: z.boolean().default(true),
  /**
   * Ask for a rating when a ticket closes (REQUIREMENTS §4.1, M1-12). On by
   * default: DOMAIN-RULES §2.2 schedules a survey on every close that is not
   * spam or a merge, and the toggle is how a brand opts out.
   */
  csatEnabled: z.boolean().default(true),
  /**
   * The Time card and the Log time dialog (M1-12). Off by default, because it
   * is optional in REQUIREMENTS §4.1 and a desk that does not bill by the hour
   * should not see a timer it never asked for.
   */
  timeTrackingEnabled: z.boolean().default(false),
  /** Start the per-reply timer when an agent opens the composer. Meaningless while tracking is off. */
  timerStartsWithComposer: z.boolean().default(false),
  /**
   * An AI auto-reply satisfies the first-response clock (DOMAIN-RULES §3.1,
   * M3-02). On by default, as that rule says; it matters once M7's auto-reply
   * is on for the brand.
   */
  aiCountsAsFirstResponse: z.boolean().default(true),
  /**
   * Compliance reports count reopened clocks too, rather than the initial ones
   * alone (§3.5). Off by default: "compliance reports use the initial clocks
   * unless the brand chooses 'count reopens'".
   */
  slaCountReopens: z.boolean().default(false),
  /**
   * Staff-facing names for the four priorities (M1-02), per interface
   * language. Only overrides are stored; display-only, see
   * {@link ./priority-labels.js}.
   */
  priorityLabels: priorityLabelsSchema.default({}),
  /** M23-02; written by its own route. See {@link customerIdLabelSchema}. */
  customerIdLabel: customerIdLabelSchema.default({ en: null, ar: null }),
  /** The customer portal (M21-01); see {@link portalSettingsSchema}. Off by default. */
  portal: portalSettingsSchema.default(portalSettingsSchema.parse({})),
});
export type BrandSettings = z.infer<typeof brandSettingsSchema>;

/** What a brand starts with, and what an unreadable column falls back to. */
export const defaultBrandSettings = (): BrandSettings => brandSettingsSchema.parse({});

/**
 * The "Reply behaviour" card of `Admin/Ticketing` (M1-08): the two settings
 * DOMAIN-RULES §2.3 lets a **Team Leader** change, and no others.
 *
 * It is a route of its own rather than a corner of `PATCH /api/brands/:brandId`
 * because that body also carries the brand's time zone, which SLA clocks run
 * on and which §1.2 keeps with the Admin. A narrower body is the only way to
 * give a Team Leader the reopen policy without giving them the rest.
 *
 * Both fields are optional and sending neither is refused, so "it worked" and
 * "there was nothing to do" cannot look the same to a caller retrying a write.
 */
export const replyBehaviourUpdateRequestSchema = z
  .object({
    autoAwaitOnAgentReply: z.boolean().optional(),
    reopenPolicy: reopenPolicySchema.optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Send at least one field to change',
  );
export type ReplyBehaviourUpdateRequest = z.infer<typeof replyBehaviourUpdateRequestSchema>;

/**
 * The Feedback tab of `Admin/Ticketing` (M1-12): the three toggles of
 * `AdminTicketingFeedback`, and no others. A route of its own for the reason
 * {@link replyBehaviourUpdateRequestSchema} gives: a Team Leader may change
 * these, and the whole-brand `PATCH` is Admin-only.
 */
export const feedbackSettingsUpdateRequestSchema = z
  .object({
    csatEnabled: z.boolean().optional(),
    timeTrackingEnabled: z.boolean().optional(),
    timerStartsWithComposer: z.boolean().optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Send at least one field to change',
  );
export type FeedbackSettingsUpdateRequest = z.infer<typeof feedbackSettingsUpdateRequestSchema>;

/** A block of the stored settings if its schema accepts it, else `{}` (the block's defaults). */
const validOrEmpty = (schema: z.ZodType, block: unknown): unknown =>
  schema.safeParse(block).success ? block : {};

/**
 * The stored value, made safe to serve. A column that predates a key, or one an
 * operator edited by hand into something the schema refuses, becomes the
 * defaults rather than a 500: these settings describe behaviour, and behaviour
 * has to have an answer.
 */
export const parseBrandSettings = (value: unknown): BrandSettings => {
  const parsed = brandSettingsSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }

  // Names that stopped being valid (a rule tightened since they were saved)
  // must not take the reopen policy and every other setting down with them:
  // retry without them before falling back to the defaults.
  // The portal block is tolerated the same way: a bad value there turns the
  // portal off (its defaults) and nothing else is lost. Each block is dropped on
  // its own, so one bad block never costs another its saved value.
  if (typeof value === 'object' && value !== null) {
    const stored = value as Record<string, unknown>;
    const withoutBadBlocks = brandSettingsSchema.safeParse({
      ...stored,
      priorityLabels: validOrEmpty(priorityLabelsSchema, stored.priorityLabels),
      portal: validOrEmpty(portalSettingsSchema, stored.portal),
      customerIdLabel: validOrEmpty(customerIdLabelSchema, stored.customerIdLabel),
    });
    if (withoutBadBlocks.success) {
      return withoutBadBlocks.data;
    }
  }

  return defaultBrandSettings();
};

/**
 * A brand as the API returns it. Deliberately narrower than the row: nothing
 * here may leak a column a later milestone adds, because the output schema is
 * what the response is parsed through (ARCHITECTURE §6).
 */
export const brandSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  defaultLocale: customerLocaleSchema,
  /**
   * The languages customers are offered (M17-10): what every brand-text form
   * draws. The api always sends it; optional so a client built before it
   * still type-checks.
   */
  enabledLocales: z.array(customerLocaleSchema).optional(),
  timezone: z.string(),
  status: brandStatusSchema,
  /** Per-brand ticketing behaviour (M1-01); see {@link brandSettingsSchema}. */
  settings: brandSettingsSchema,
});
export type Brand = z.infer<typeof brandSchema>;

export const brandListSchema = z.object({
  brands: z.array(brandSchema),
});
export type BrandList = z.infer<typeof brandListSchema>;

/** One language on `Admin/Brand-Languages` (M17-01). */
export const brandLanguageSchema = z.object({
  locale: customerLocaleSchema,
  /** Share of the chat's and pages' own words that are translated, as a whole percentage. */
  completeness: z.int().min(0).max(100),
  /** Below 100 %: what is missing shows in English. */
  beta: z.boolean(),
  /** Whether the AI quality set covers this language (DOMAIN-RULES §9). */
  aiEvaluated: z.boolean(),
  /** Published article versions in this language. */
  publishedArticles: z.int().nonnegative(),
});
export type BrandLanguage = z.infer<typeof brandLanguageSchema>;

/** A kind of text a brand writes for customers, which the admin names and links to its form. */
export const brandTextKindSchema = z.enum([
  'chat_greeting',
  'email_acknowledgment',
  'email_out_of_hours',
  'web_form_thank_you',
  'ai_handoff',
  'telegram_welcome',
  'department_name',
  'field_label',
  'category_name',
  'category_description',
  'section_name',
  'help_center_link',
  'canned_response',
  'macro',
]);
export type BrandTextKind = z.infer<typeof brandTextKindSchema>;

/** A language the brand offers, with what it has written in it (M17-10). */
export const enabledBrandLanguageSchema = brandLanguageSchema.extend({
  /** Texts the brand wrote in at least one language, and how many this one lacks. */
  texts: z.object({ total: z.int().nonnegative(), missing: z.int().nonnegative() }),
  /** What is missing, one row per kind. `id` and `name` are the first of them. */
  missingTexts: z.array(
    z.object({
      kind: brandTextKindSchema,
      count: z.int().positive(),
      id: z.uuid().nullable(),
      name: z.string().nullable(),
    }),
  ),
});
export type EnabledBrandLanguage = z.infer<typeof enabledBrandLanguageSchema>;

/** `GET /api/brands/:brandId/languages`. */
export const brandLanguagesSchema = z.object({
  defaultLocale: customerLocaleSchema,
  totalArticles: z.int().nonnegative(),
  enabled: z.array(enabledBrandLanguageSchema),
  /** Languages Helpdock offers that the brand has not turned on. */
  available: z.array(brandLanguageSchema),
});
export type BrandLanguages = z.infer<typeof brandLanguagesSchema>;

/** The `:brandId` path parameter, which is also what the permission guard scopes on. */
export const brandIdParamSchema = z.object({
  brandId: z.uuid(),
});
export type BrandIdParam = z.infer<typeof brandIdParamSchema>;

/** DOMAIN-RULES §11: a deleted brand is restorable for this long, then purged. */
export const BRAND_DELETION_GRACE_DAYS = 30;

/** When a brand whose deletion was requested at `requestedAt` may be purged. */
export const brandPurgeAfter = (requestedAt: Date): Date =>
  new Date(requestedAt.getTime() + BRAND_DELETION_GRACE_DAYS * 86_400_000);

/**
 * The install-admin brand routes (M8-07) name the brand `:id`, not
 * `:brandId`: they run in install scope, and `:brandId` is what makes a
 * route brand-scoped.
 */
export const installBrandParamSchema = z.object({ id: z.uuid() });
export type InstallBrandParam = z.infer<typeof installBrandParamSchema>;

/**
 * What asking for a deletion takes: the brand's prefix, typed out, so a
 * mistyped id or a stray click cannot start the clock on the wrong brand.
 */
export const brandDeletionRequestSchema = z.object({ confirmPrefix: z.string().min(1).max(20) });
export type BrandDeletionRequest = z.infer<typeof brandDeletionRequestSchema>;

/** Where a brand is in its deletion (M8-07). Both times are null for an active brand. */
export const brandDeletionSchema = z.object({
  brandId: z.uuid(),
  status: brandStatusSchema,
  requestedAt: z.iso.datetime().nullable(),
  /** The end of the grace: restorable until then, purged by the next nightly run after. */
  purgeAfter: z.iso.datetime().nullable(),
  /**
   * Who asked, from the install-scope audit row (`brand.deletion_requested`).
   * Null for an active brand; `name` is null for an account that no longer
   * exists.
   */
  requestedBy: z.object({ userId: z.string().min(1), name: z.string().nullable() }).nullable(),
});
export type BrandDeletion = z.infer<typeof brandDeletionSchema>;

/**
 * What `PATCH /api/brands/:brandId` accepts. The prefix is absent on purpose:
 * it is printed in every ticket number ever issued, so REQUIREMENTS §3 makes it
 * editable once, at creation, and never again.
 *
 * `settings` is sent whole rather than partially — a half-sent object would
 * silently reset the key it left out, and the screen always holds the complete
 * value. `portal` is the exception: it has a route and a screen of its own, and
 * turning the portal off ends every customer's session (M21-08), so leaving it
 * out keeps what is stored. `customerIdLabel` is not part of this body at all:
 * only its own route writes it (M23-02).
 */
export const brandUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    defaultLocale: customerLocaleSchema.optional(),
    /** The languages customers are offered (M17-01). Must keep the default. */
    enabledLocales: z.array(customerLocaleSchema).min(1).optional(),
    // The wizard's own rule, imported rather than restated: a zone the wizard
    // accepts and this route refuses — or the other way round — would be two
    // answers to one question, and SLA clocks run on this value.
    timezone: timezoneSchema.optional(),
    settings: brandSettingsSchema
      .omit({ customerIdLabel: true })
      .extend({ portal: portalSettingsSchema.optional() })
      .optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Send at least one field to change',
  );
export type BrandUpdateRequest = z.infer<typeof brandUpdateRequestSchema>;
