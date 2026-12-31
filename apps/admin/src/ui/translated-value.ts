import { CUSTOMER_LOCALES, type CustomerLocale } from '@helpdock/i18n';

/**
 * One brand text in every language it has been written in (M17-10, ADR 0063).
 * It may hold languages the brand no longer offers: they are kept, not shown.
 */
export type TranslatedValue = Readonly<Partial<Record<CustomerLocale, string>>>;

/** The languages a `translations` column holds: every one without a column of its own. */
export type TranslationLocale = Exclude<CustomerLocale, 'en' | 'ar'>;

export type Translations = Partial<Record<TranslationLocale, string>>;

const isBlank = (text: string | null | undefined): boolean => (text ?? '').trim() === '';

/** A blank text counts as not written. */
export const isWritten = (value: TranslatedValue, language: CustomerLocale): boolean =>
  !isBlank(value[language]);

export const missingLanguages = (
  value: TranslatedValue,
  languages: readonly CustomerLocale[],
): CustomerLocale[] => languages.filter((language) => !isWritten(value, language));

export interface LanguageLayout {
  /** `pair`: a field each, as the forms drew them before. `tabs`: one box. */
  readonly mode: 'pair' | 'tabs';
  readonly languages: readonly CustomerLocale[];
}

/**
 * Which languages a form draws, and how. A brand with nothing beyond English
 * and Arabic gets both fields, even when it offers only one of them, so no
 * screen changes until a brand adds a language (`Admin/Translated-Texts`).
 */
export function languageLayout(
  offered: readonly CustomerLocale[],
  defaultLanguage: CustomerLocale,
): LanguageLayout {
  const all = new Set([defaultLanguage, ...offered]);
  const inRegistryOrder = CUSTOMER_LOCALES.filter((language) => all.has(language));

  if (inRegistryOrder.every((language) => language === 'en' || language === 'ar')) {
    return { mode: 'pair', languages: ['en', 'ar'] };
  }
  if (inRegistryOrder.length <= 2) {
    return { mode: 'pair', languages: inRegistryOrder };
  }

  return {
    mode: 'tabs',
    languages: [
      defaultLanguage,
      ...inRegistryOrder.filter((language) => language !== defaultLanguage),
    ],
  };
}

/**
 * The map for a text stored as columns (`name` and `nameAr`, with its
 * `translations`) or as an object keyed by language (`{ en, ar, … }`).
 * `null` is "not written" and is left out; an empty string is kept.
 */
export function toTranslatedValue(
  texts: Readonly<Partial<Record<CustomerLocale, string | null>>>,
  translations: Readonly<Translations> = {},
): TranslatedValue {
  return Object.fromEntries(
    Object.entries({ ...translations, ...texts }).filter(([, text]) => typeof text === 'string'),
  );
}

/**
 * Back to the two shapes the API takes. `empty` says what a blank English or
 * Arabic text is sent as, which differs per field: `name` is `''` where
 * `nameAr` is `null`. A blank translation is left out. Texts are trimmed, as
 * the forms trim them before sending.
 */
export function fromTranslatedValue<En extends '' | null, Ar extends '' | null>(
  value: TranslatedValue,
  empty: { readonly en: En; readonly ar: Ar },
): { en: string | En; ar: string | Ar; translations: Translations } {
  const { en, ar, ...others } = value;

  return {
    en: isBlank(en) ? empty.en : (en as string).trim(),
    ar: isBlank(ar) ? empty.ar : (ar as string).trim(),
    translations: Object.fromEntries(
      Object.entries(others)
        .filter(([, text]) => !isBlank(text))
        .map(([language, text]) => [language, text.trim()]),
    ),
  };
}
