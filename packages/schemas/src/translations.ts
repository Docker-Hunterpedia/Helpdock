import { TRANSLATION_LOCALES } from '@helpdock/i18n/registry';
import { z } from 'zod';

/**
 * A brand text in the customer languages other than English and Arabic
 * (M17-10, ADR 0063), which travel beside the existing `en` and `ar` fields.
 *
 * In a request, the whole field left out keeps what is stored; sent, it says
 * what every language the brand offers now holds, and a blank text is one that
 * is not written.
 */

const translationLocaleSchema = z.enum(TRANSLATION_LOCALES as [string, ...string[]]);

const isBlank = (value: unknown): boolean => typeof value === 'string' && value.trim() === '';

/** `text` is the schema of the English text, so the limits are the same. */
export const translationsOf = <T extends z.ZodType>(text: T) =>
  z
    .partialRecord(
      translationLocaleSchema,
      z.preprocess((value) => (isBlank(value) ? null : value), text.nullable()),
    )
    .transform(
      (value) =>
        Object.fromEntries(
          Object.entries(value).filter(([, entry]) => entry !== null && entry !== ''),
        ) as Partial<Record<string, NonNullable<z.output<T>>>>,
    );

/** What a response carries; left out altogether when there is none. */
export const translationsSchema = z.partialRecord(translationLocaleSchema, z.string());
export type Translations = z.infer<typeof translationsSchema>;

/**
 * Format characters are invisible and can reorder what renders beside them, so
 * a name or title refuses them; the two joiners stay, because Persian spelling
 * needs them.
 */
export const hasHiddenCharacters = (value: string): boolean =>
  /[\p{Cc}\p{Cf}]/u.test(value.replace(/\u200c|\u200d/g, ''));
