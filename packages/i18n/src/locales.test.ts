import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { completenessOf, isBeta, isOffered } from './completeness.js';
import {
  CUSTOMER_LOCALES,
  dir,
  firstEnabledLocale,
  negotiateLocale,
  staffLocaleOf,
} from './locales.js';
import { createI18n, LOCALE_COMPLETENESS, serverResources } from './server.js';

describe('negotiateLocale', () => {
  it.each([
    ['fr', 'fr'],
    ['fa-IR', 'fa'],
    ['AR-sa', 'ar'],
    ['pt', 'pt-BR'],
    ['pt-PT', 'pt-BR'],
    ['PT-br', 'pt-BR'],
    ['es_MX', 'es'],
  ])('reads %s as %s', (tag, locale) => {
    expect(negotiateLocale(tag)).toBe(locale);
  });

  it.each(['zh-TW', 'he', '', 'x'])('has nothing for %j', (tag) => {
    expect(negotiateLocale(tag)).toBeUndefined();
  });
});

describe('firstEnabledLocale', () => {
  it('takes the first candidate the brand has enabled, skipping the rest', () => {
    expect(firstEnabledLocale([undefined, 'zh', 'de-AT', 'fr-CA', 'en'], ['en', 'fr'])).toBe('fr');
  });

  it('has none when no candidate is enabled', () => {
    expect(firstEnabledLocale(['de', null], ['en', 'ar'])).toBeUndefined();
  });
});

describe('direction and the staff language', () => {
  it('writes Arabic and Persian right to left, and the others left to right', () => {
    expect(CUSTOMER_LOCALES.filter((locale) => dir(locale) === 'rtl')).toEqual(['ar', 'fa']);
    expect(dir('fa-IR')).toBe('rtl');
  });

  it('shows staff Arabic for Arabic and English for everything else', () => {
    expect(CUSTOMER_LOCALES.map(staffLocaleOf)).toEqual(
      CUSTOMER_LOCALES.map((locale) => (locale === 'ar' ? 'ar' : 'en')),
    );
  });
});

describe('completeness', () => {
  const english = {
    widget: { hello: 'Hello', files_one: 'One file', files_other: '{{count}} files' },
    email: { customer: { a: 'a' }, invite: { b: 'b' } },
    auth: { signIn: 'Sign in' },
  };

  it('counts a plural set once and leaves out what only staff read', () => {
    const translation = { widget: { files_other: '{{count}} fichiers' } };

    // hello, files and email.customer.a: one of three.
    expect(completenessOf(translation, english)).toBe(33);
  });

  it('is 100 with every customer key, whatever the staff sections lack', () => {
    expect(completenessOf({ ...english, email: { customer: { a: 'a' } } }, english)).toBe(100);
  });

  it('offers a language from 90 % and calls it beta below 100 %', () => {
    expect([89, 90, 100].map((share) => [isOffered(share), isBeta(share)])).toEqual([
      [false, true],
      [true, true],
      [true, false],
    ]);
  });
});

describe('the server catalogs', () => {
  it('import every locale folder there is', async () => {
    const folders = await readdir(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../locales'),
    );

    expect(Object.keys(serverResources).sort()).toEqual(folders.sort());
  });

  it('counts English and Arabic whole, French as offered and a language without files as 0', () => {
    expect([LOCALE_COMPLETENESS.en, LOCALE_COMPLETENESS.ar]).toEqual([100, 100]);
    expect(isOffered(LOCALE_COMPLETENESS.fr)).toBe(true);
    expect(LOCALE_COMPLETENESS.de).toBe(0);
  });

  it('reads French where there is French and English where there is not', () => {
    const i18n = createI18n({ lng: 'fr' });

    expect(i18n.t('csat:submit')).not.toBe(createI18n().t('csat:submit'));
    // Staff-only namespaces have no French.
    expect(i18n.t('auth:signIn.title')).toBe(createI18n().t('auth:signIn.title'));
    expect(createI18n({ lng: 'de' }).t('csat:submit')).toBe(createI18n().t('csat:submit'));
  });

  it('prints Persian numbers in Latin digits', () => {
    expect(
      createI18n({ lng: 'fa' }).t('ticketing:statuses.confirm.stateChange.title', {
        count: 1284,
      }),
    ).toBe('Close 1,284 tickets?');
  });
});
