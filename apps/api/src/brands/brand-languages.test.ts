import type { CustomerLocale } from '@helpdock/i18n';
import { CUSTOMER_LOCALES } from '@helpdock/i18n';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { changedLanguages } from './brand-languages.js';

/** French at the threshold, German one short of it. */
const completeness = {
  ...(Object.fromEntries(CUSTOMER_LOCALES.map((locale) => [locale, 0])) as Record<
    CustomerLocale,
    number
  >),
  en: 100,
  ar: 100,
  fr: 90,
  de: 89,
};
const current = { defaultLocale: 'en', enabledLocales: ['en', 'ar'] } as const;

describe('changedLanguages', () => {
  it('adds an offered language, listed once and in the registry order', () => {
    expect(
      changedLanguages(current, { enabledLocales: ['fr', 'en', 'fr', 'ar'] }, completeness),
    ).toEqual({ defaultLocale: 'en', enabledLocales: ['en', 'ar', 'fr'] });
  });

  it('keeps a language already on although it is no longer offered', () => {
    const withGerman = { defaultLocale: 'en', enabledLocales: ['en', 'de'] } as const;

    expect(
      changedLanguages(withGerman, { enabledLocales: ['en', 'de', 'fr'] }, completeness)
        .enabledLocales,
    ).toEqual(['en', 'fr', 'de']);
  });

  it('makes a newly added language the default in the same change', () => {
    expect(
      changedLanguages(
        current,
        { defaultLocale: 'fr', enabledLocales: ['en', 'ar', 'fr'] },
        completeness,
      ).defaultLocale,
    ).toBe('fr');
  });

  it.each([
    ['a language below the threshold', { enabledLocales: ['en', 'ar', 'de'] as const }],
    ['removing the default', { enabledLocales: ['ar'] as const }],
    ['a default the brand does not offer', { defaultLocale: 'fr' as const }],
  ])('refuses %s', (_case, request) => {
    expect(() => changedLanguages(current, request, completeness)).toThrow(BadRequestException);
  });
});
