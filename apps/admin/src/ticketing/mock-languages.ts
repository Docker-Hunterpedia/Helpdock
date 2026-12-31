import type { CustomerLocale } from '@helpdock/i18n';
import type {
  Brand,
  BrandLanguage,
  BrandLanguages,
  BrandUpdateRequest,
  EnabledBrandLanguage,
} from '@helpdock/schemas';
import { AuthError } from '../auth/api.js';
import { MOCK_HELP_CENTER } from '../help-center/mock-api.js';

/**
 * The brand's languages for {@link ./mock-api.js}: what Helpdock offers today
 * (French beside English and Arabic) and the two refusals of the real api.
 */

/**
 * Set in `localStorage` to a language to have "another admin" make it the
 * default just before the next save, which is how Playwright reaches a refusal.
 */
export const MOCK_OTHER_ADMIN_DEFAULT_KEY = 'helpdock.mock.other-admin-default';

/** Set in `localStorage` to the brand's languages ("en,ar,fr"), for Playwright. */
export const MOCK_BRAND_LANGUAGES_KEY = 'helpdock.mock.brand-languages';

const OFFERED: readonly CustomerLocale[] = ['en', 'ar', 'fr'];
const TOTAL_ARTICLES = 47;
const PUBLISHED: Readonly<Partial<Record<CustomerLocale, number>>> = { en: 47, ar: 44, fr: 12 };

const languageOf = (locale: CustomerLocale): BrandLanguage => ({
  locale,
  completeness: 100,
  beta: false,
  aiEvaluated: locale === 'en' || locale === 'ar',
  publishedArticles: PUBLISHED[locale] ?? 0,
});

const TOTAL_TEXTS = 14;

/** French lacks what the board's "Missing in French" dialog lists. */
const MISSING_IN_FRENCH: EnabledBrandLanguage['missingTexts'] = [
  { kind: 'chat_greeting', count: 1, id: null, name: null },
  { kind: 'email_acknowledgment', count: 1, id: null, name: null },
  { kind: 'web_form_thank_you', count: 1, id: null, name: null },
  // The mock help center's "Orders" category.
  { kind: 'category_name', count: 2, id: MOCK_HELP_CENTER.categories.orders, name: 'Orders' },
];

const withTexts = (language: BrandLanguage): EnabledBrandLanguage => {
  const missingTexts = language.locale === 'fr' ? MISSING_IN_FRENCH : [];

  return {
    ...language,
    texts: {
      total: TOTAL_TEXTS,
      missing: missingTexts.reduce((sum, group) => sum + group.count, 0),
    },
    missingTexts,
  };
};

const preset = (): CustomerLocale[] | null => {
  const wanted = globalThis.localStorage?.getItem(MOCK_BRAND_LANGUAGES_KEY)?.split(',');

  return wanted === undefined ? null : OFFERED.filter((locale) => wanted.includes(locale));
};

/** The api answers 400, which the admin's transport hands on as this. */
const refused = (): AuthError => new AuthError('unavailable', { status: 400 });

export class MockBrandLanguages {
  #enabled: readonly CustomerLocale[] = preset() ?? ['en', 'ar'];
  #otherAdminDefault: CustomerLocale | null = null;

  enabled(): CustomerLocale[] {
    return [...this.#enabled];
  }

  read(defaultLocale: CustomerLocale): BrandLanguages {
    return {
      defaultLocale: this.#otherAdminDefault ?? defaultLocale,
      totalArticles: TOTAL_ARTICLES,
      enabled: this.#enabled.map((locale) => withTexts(languageOf(locale))),
      available: OFFERED.filter((locale) => !this.#enabled.includes(locale)).map(languageOf),
    };
  }

  /** Throws what the api refuses; otherwise keeps the new list. */
  apply(brand: Brand, request: BrandUpdateRequest): void {
    if (request.defaultLocale === undefined && request.enabledLocales === undefined) {
      return;
    }
    const other = globalThis.localStorage?.getItem(MOCK_OTHER_ADMIN_DEFAULT_KEY);
    this.#otherAdminDefault = OFFERED.find((locale) => locale === other) ?? this.#otherAdminDefault;

    const wanted = request.enabledLocales ?? this.#enabled;
    const defaultLocale = request.defaultLocale ?? this.#otherAdminDefault ?? brand.defaultLocale;
    if (wanted.some((locale) => !OFFERED.includes(locale)) || !wanted.includes(defaultLocale)) {
      throw refused();
    }

    this.#enabled = OFFERED.filter((locale) => wanted.includes(locale));
    if (request.defaultLocale !== undefined) {
      this.#otherAdminDefault = null;
    }
  }
}
