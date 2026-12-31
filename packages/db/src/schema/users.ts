import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from '../uuid.js';
import { bytea } from './bytea.js';
import { localeEnum, userStatusEnum } from './enums.js';
import { isJsonObject, translationsColumn } from './translations.js';

/**
 * Staff accounts. Global rather than tenant-scoped: sign-in happens before any
 * brand is known, and one person may work in several brands through
 * {@link ../schema/user-brand-roles.js user_brand_roles} (ARCHITECTURE §5).
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    email: text('email').notNull(),
    name: text('name').notNull(),
    /** Argon2id hash. Null for an account that only signs in with OAuth or a magic link. */
    passwordHash: text('password_hash'),
    /** AES-256-GCM envelope from `@helpdock/config`; never leaves the server. */
    totpSecretEncrypted: text('totp_secret_encrypted'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    recoveryCodesHashed: jsonb('recovery_codes_hashed')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    locale: localeEnum('locale').$type<'en' | 'ar'>().notNull().default('en'),
    status: userStatusEnum('status').notNull().default('invited'),
    /** The only principal that may run "all brands" paths (DOMAIN-RULES §1.1). */
    installAdmin: boolean('install_admin').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    /**
     * M2-05. The lines added under this person's public email replies, in each
     * language a customer may read them in. Plain text; null when unset, and an
     * Arabic reply with no Arabic signature falls back to the English one.
     */
    signatureEn: text('signature_en'),
    signatureAr: text('signature_ar'),
    signatureTranslations: translationsColumn('signature_translations'),
    /**
     * M18-01. The WebAuthn user handle: 32 random bytes, drawn when the first
     * passkey is registered. Not the account id, because a UUIDv7 carries the
     * time the account was made and the handle is stored on every authenticator.
     */
    webauthnUserHandle: bytea('webauthn_user_handle').unique('users_webauthn_user_handle_key'),
    /**
     * M14-01. Whether shortcuts without a modifier (`j`, `r`, `g` then `i`)
     * answer for this person. On the account rather than in the browser
     * because it is an accessibility setting (WCAG 2.1.4) that must follow
     * them to another browser; on by default (owner decision D-32).
     */
    singleKeyShortcuts: boolean('single_key_shortcuts').notNull().default(true),
    /**
     * M14-12. How the person appears to customers, apart from `name`, which
     * only colleagues see. Every one is null until set; `publicName` null means
     * the first word of `name`, so existing accounts keep appearing as they did.
     */
    publicName: text('public_name'),
    jobTitleEn: text('job_title_en'),
    jobTitleAr: text('job_title_ar'),
    jobTitleTranslations: translationsColumn('job_title_translations'),
    /** E.164, normalised as a contact's phone is (ADR 0008). Shown only where a signature uses it. */
    publicPhone: text('public_phone'),
    /**
     * The folder in the bucket holding the 256 and 64 px WebP variants
     * (`install/users/<id>/<photo id>/`). Null when there is no photo and
     * initials are drawn. Never returned: clients get presigned URLs.
     */
    photoKey: text('photo_key'),
    /** IANA name; used for snooze presets and the daily digest's hour. Null until chosen. */
    timeZone: text('time_zone'),
  },
  (table) => [
    // Addresses are compared case-insensitively. A unique index on `lower(email)`
    // does that without the `citext` extension, which keeps the install to the
    // extensions ARCHITECTURE §1 already asks for (pgvector, pg_trgm).
    uniqueIndex('users_email_lower_key').using('btree', sql`lower(${table.email})`),
    check(
      'users_webauthn_user_handle_length_check',
      sql`octet_length(${table.webauthnUserHandle}) = 32`,
    ),
    // The staff app is in English and Arabic; the enum also holds the customer languages.
    check('users_signature_translations_object', isJsonObject(table.signatureTranslations)),
    check('users_job_title_translations_object', isJsonObject(table.jobTitleTranslations)),
    check('users_locale_check', sql`${table.locale} in ('en', 'ar')`),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
