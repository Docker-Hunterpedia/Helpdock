import type { CustomerLocale } from '@helpdock/i18n';
import type { Brand, BrandLanguage, BrandLanguages, BrandUpdateRequest } from '@helpdock/schemas';
import { AuthError } from '../auth/api.js';

/**
 * The brand's languages for {@link ./mock-api.js}: what Helpdock offers today
 * (French beside English and Arabic) and the two refusals of the real api.
 */

/**
 * Set in `localStorage` to a language to have "another admin" make it the
 * default just before the next save, which is how Playwright reaches a refusal.
 */
export const MOCK_OTHER_ADMIN_DEFAULT_KEY = 'helpdock.mock.other-admin-default';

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

/** The api answers 400, which the admin's transport hands on as this. */
const refused = (): AuthError => new AuthError('unavailable', { status: 400 });

export class MockBrandLanguages {
  #enabled: readonly CustomerLocale[] = ['en', 'ar'];
  #otherAdminDefault: CustomerLocale | null = null;

  get enabled(): readonly CustomerLocale[] {
    return this.#enabled;
  }

  read(defaultLocale: CustomerLocale): BrandLanguages {
    return {
      defaultLocale: this.#otherAdminDefault ?? defaultLocale,
      totalArticles: TOTAL_ARTICLES,
      enabled: this.#enabled.map(languageOf),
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
