/**
 * The registry of customer languages (M17-01, ADR 0047): the one list every
 * other list derives from. It imports no catalog, so the schemas, the widget
 * and the admin can read it without bundling any text.
 */

export const CUSTOMER_LOCALES = ['en', 'ar', 'fr', 'es', 'de', 'pt-BR', 'tr', 'id', 'fa'] as const;

/** A language a brand may offer its customers. The staff app's `Locale` is `en | ar`. */
export type CustomerLocale = (typeof CUSTOMER_LOCALES)[number];

/** The customer languages a brand text stores in its `translations` (M17-10): the others have columns. */
export type TranslationLocale = Exclude<CustomerLocale, 'en' | 'ar'>;

export const TRANSLATION_LOCALES = CUSTOMER_LOCALES.filter(
  (code): code is TranslationLocale => code !== 'en' && code !== 'ar',
);

export type TextDirection = 'ltr' | 'rtl';

export interface LocaleEntry {
  readonly code: CustomerLocale;
  readonly nativeName: string;
  readonly dir: TextDirection;
  /**
   * The Postgres text-search configuration. `public.hd_regconfig` in the
   * database says the same, and an integration test holds the two together.
   */
  readonly searchConfig: string;
  /** For `Intl` dates and numbers. Persian keeps its calendar with Latin digits. */
  readonly intlLocale: string;
}

export const LOCALE_REGISTRY: Readonly<Record<CustomerLocale, LocaleEntry>> = {
  en: { code: 'en', nativeName: 'English', dir: 'ltr', searchConfig: 'english', intlLocale: 'en' },
  ar: { code: 'ar', nativeName: 'العربية', dir: 'rtl', searchConfig: 'arabic', intlLocale: 'ar' },
  fr: { code: 'fr', nativeName: 'Français', dir: 'ltr', searchConfig: 'french', intlLocale: 'fr' },
  es: { code: 'es', nativeName: 'Español', dir: 'ltr', searchConfig: 'spanish', intlLocale: 'es' },
  de: { code: 'de', nativeName: 'Deutsch', dir: 'ltr', searchConfig: 'german', intlLocale: 'de' },
  'pt-BR': {
    code: 'pt-BR',
    nativeName: 'Português (Brasil)',
    dir: 'ltr',
    searchConfig: 'portuguese',
    intlLocale: 'pt-BR',
  },
  tr: { code: 'tr', nativeName: 'Türkçe', dir: 'ltr', searchConfig: 'turkish', intlLocale: 'tr' },
  id: {
    code: 'id',
    nativeName: 'Bahasa Indonesia',
    dir: 'ltr',
    searchConfig: 'indonesian',
    intlLocale: 'id',
  },
  // Postgres has no Persian configuration.
  fa: {
    code: 'fa',
    nativeName: 'فارسی',
    dir: 'rtl',
    searchConfig: 'simple',
    intlLocale: 'fa-u-nu-latn',
  },
};

const languageOf = (tag: string): string => tag.toLowerCase().split(/[-_]/)[0] ?? '';

export const isCustomerLocale = (value: unknown): value is CustomerLocale =>
  (CUSTOMER_LOCALES as readonly unknown[]).includes(value);

const RTL_LANGUAGES = new Set(
  Object.values(LOCALE_REGISTRY)
    .filter((entry) => entry.dir === 'rtl')
    .map((entry) => languageOf(entry.code)),
);

/**
 * The `dir` attribute for a locale. Everything downstream — `<html dir>`, the
 * Emotion cache in `@helpdock/ui`, the widget's Shadow DOM host — reads this
 * one function so the direction can never disagree with the language.
 */
export const dir = (lng: string): TextDirection =>
  RTL_LANGUAGES.has(languageOf(lng)) ? 'rtl' : 'ltr';

/** What a staff surface shows for a customer's language: Arabic, or else English. */
export const staffLocaleOf = (locale: CustomerLocale): 'en' | 'ar' =>
  locale === 'ar' ? 'ar' : 'en';

/**
 * The registry locale a BCP 47 tag asks for: the exact code, or else the code
 * of the same language (`fa-IR` is `fa`; `pt` and `pt-PT` are `pt-BR`).
 */
export const negotiateLocale = (tag: string): CustomerLocale | undefined => {
  const wanted = tag.trim().toLowerCase();

  return (
    CUSTOMER_LOCALES.find((code) => code.toLowerCase() === wanted) ??
    CUSTOMER_LOCALES.find((code) => languageOf(code) === languageOf(wanted))
  );
};

/** The first of the candidates, best first, that the brand has enabled. */
export const firstEnabledLocale = (
  candidates: readonly (string | null | undefined)[],
  enabled: readonly CustomerLocale[],
): CustomerLocale | undefined => {
  for (const candidate of candidates) {
    const locale = candidate ? negotiateLocale(candidate) : undefined;
    if (locale !== undefined && enabled.includes(locale)) {
      return locale;
    }
  }

  return undefined;
};

/** The languages of an `Accept-Language` header, most wanted first. */
export const acceptedLanguages = (header: string | null | undefined): string[] =>
  (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((param) => /^q=([\d.]+)$/.exec(param.trim())?.[1]).find(Boolean);
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q) };
    })
    .filter((entry) => entry.tag !== '' && entry.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((entry) => entry.tag);

export interface BrandLocales {
  readonly defaultLocale: CustomerLocale;
  readonly enabledLocales: readonly CustomerLocale[];
}

/**
 * The language to use for someone whose stored or asked-for language is
 * `locale`: that one while the brand has it enabled, otherwise the brand's
 * default. Every message sent to a customer is written in this.
 */
export const customerLocaleFor = (
  locale: CustomerLocale | null | undefined,
  brand: BrandLocales,
): CustomerLocale =>
  locale != null && brand.enabledLocales.includes(locale) ? locale : brand.defaultLocale;

/** A text a brand wrote, in each language it wrote it in. */
export type BrandTexts = Partial<Record<CustomerLocale, string | null | undefined>>;

export interface ResolvedBrandText {
  readonly text: string;
  /** The language the text is really in, which a page marks when it is not its own. */
  readonly locale: CustomerLocale;
}

/**
 * The version of a brand-written text a reader of `locale` sees: theirs, else
 * the brand's default language, else English, else whatever exists. Undefined
 * only when the brand wrote nothing, so a reader is never shown an empty string
 * in place of a text that exists.
 */
export const resolveBrandText = (
  texts: BrandTexts,
  locale: CustomerLocale,
  defaultLocale: CustomerLocale,
): ResolvedBrandText | undefined => {
  for (const candidate of [locale, defaultLocale, 'en' as const, ...CUSTOMER_LOCALES]) {
    const text = texts[candidate];
    if (text) {
      return { text, locale: candidate };
    }
  }

  return undefined;
};

/**
 * Which of the two stored versions, English or Arabic, to show a customer for a
 * brand text that has no other: their own language when it is one of the two,
 * else the brand's default, else English (M17-01).
 */
export const storedTextLocale = (
  locale: CustomerLocale,
  defaultLocale: CustomerLocale,
): 'en' | 'ar' => {
  if (locale === 'en' || locale === 'ar') {
    return locale;
  }
  return defaultLocale === 'ar' ? 'ar' : 'en';
};

/**
 * The stored translations a reader may see: strings, in languages the brand
 * offers. A stopped language keeps its text and shows it to nobody (ADR 0063).
 */
export const offeredTexts = <T = string>(
  translations: Readonly<Partial<Record<string, T>>> | null | undefined,
  enabled: readonly CustomerLocale[],
): Partial<Record<TranslationLocale, T>> =>
  Object.fromEntries(
    TRANSLATION_LOCALES.filter(
      (locale) => enabled.includes(locale) && translations?.[locale] != null,
    ).map((locale) => [locale, translations?.[locale]]),
  ) as Partial<Record<TranslationLocale, T>>;

/** A brand text as stored: its English and Arabic, and the other languages. */
export interface StoredBrandText {
  readonly en: string | null | undefined;
  readonly ar: string | null | undefined;
  readonly translations?: Readonly<Partial<Record<string, string>>> | null | undefined;
}

/**
 * {@link resolveBrandText} for a stored text. An English or Arabic reader takes
 * their own, else the brand's default when that is another language with a
 * text, else `otherwise`: the fallback each surface had when there were only
 * the two, which a brand with only those keeps.
 */
export const resolveStoredText = (
  { en, ar, translations }: StoredBrandText,
  locale: CustomerLocale,
  brand: BrandLocales,
  otherwise: () => string | null | undefined,
): string | undefined => {
  const offered = offeredTexts(translations, brand.enabledLocales);
  if (locale !== 'en' && locale !== 'ar') {
    return resolveBrandText({ ...offered, en, ar }, locale, brand.defaultLocale)?.text;
  }
  const own = locale === 'en' ? en : ar;
  if (own?.trim()) {
    return own;
  }
  const byDefault = offered[brand.defaultLocale as TranslationLocale];
  return byDefault || (otherwise() ?? undefined);
};

/**
 * What a brand wrote for a text Helpdock also ships wording for: the reader's
 * language, else the brand's default, else English. Undefined sends the reader
 * to the catalog in their own language, so one whose language the brand did not
 * write is never answered in a third, and Helpdock's own French is not passed
 * over for its own English. An English or Arabic reader borrows only a default
 * language that is another one, as in {@link resolveStoredText}.
 */
export const writtenTextFor = <T>(
  written: Partial<Record<CustomerLocale, T | null | undefined>>,
  locale: CustomerLocale,
  { defaultLocale, enabledLocales }: BrandLocales,
): T | undefined => {
  const pair = (code: CustomerLocale) => code === 'en' || code === 'ar';
  const candidates = pair(locale)
    ? [locale, ...(pair(defaultLocale) ? [] : [defaultLocale])]
    : [locale, defaultLocale, 'en' as const];
  for (const candidate of candidates) {
    const value = written[candidate];
    const blank = value == null || (typeof value === 'string' && value.trim() === '');
    if (!blank && (pair(candidate) || enabledLocales.includes(candidate))) {
      return value;
    }
  }
  return undefined;
};
