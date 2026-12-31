import type { TranslationLocale } from '@helpdock/i18n';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { jsonb } from 'drizzle-orm/pg-core';

/**
 * A brand text in the customer languages other than English and Arabic, which
 * have their own columns (M17-10, ADR 0063). Keys are locales.
 */
export const translationsColumn = (name: string) =>
  jsonb(name)
    .$type<Partial<Record<TranslationLocale, string>>>()
    .notNull()
    .default(sql`'{}'::jsonb`);

export const isJsonObject = (column: SQLWrapper): SQL => sql`jsonb_typeof(${column}) = 'object'`;
