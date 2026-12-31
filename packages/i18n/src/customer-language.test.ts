import { describe, expect, it } from 'vitest';
import { formatCustomerDate, formatCustomerDateTime, formatCustomerMessageTime } from './dates.js';
import {
  acceptedLanguages,
  customerLocaleFor,
  resolveBrandText,
  resolveStoredText,
  storedTextLocale,
  writtenTextFor,
} from './locales.js';

describe('acceptedLanguages', () => {
  it('orders by quality and leaves out what is refused', () => {
    expect(acceptedLanguages('de;q=0.5, fr-CA, en;q=0.8, ar;q=0')).toEqual(['fr-CA', 'en', 'de']);
  });

  it('is empty without a header', () => {
    expect(acceptedLanguages(undefined)).toEqual([]);
  });
});

describe('customerLocaleFor', () => {
  const brand = { defaultLocale: 'ar', enabledLocales: ['ar', 'fr'] } as const;

  it.each([
    ['fr', 'fr'],
    ['en', 'ar'],
    [null, 'ar'],
    [undefined, 'ar'],
  ] as const)('writes to a contact stored as %s in %s', (stored, expected) => {
    expect(customerLocaleFor(stored, brand)).toBe(expected);
  });
});

describe('resolveBrandText', () => {
  it('prefers the reader’s language', () => {
    expect(resolveBrandText({ en: 'Orders', fr: 'Commandes' }, 'fr', 'ar')).toEqual({
      text: 'Commandes',
      locale: 'fr',
    });
  });

  it('falls back to the brand’s default before English', () => {
    expect(resolveBrandText({ en: 'Orders', ar: 'الطلبات' }, 'fr', 'ar')).toEqual({
      text: 'الطلبات',
      locale: 'ar',
    });
  });

  it('then to English, then to whatever exists', () => {
    expect(resolveBrandText({ en: 'Orders', ar: '' }, 'fr', 'ar')?.locale).toBe('en');
    expect(resolveBrandText({ en: '', ar: null, de: 'Bestellungen' }, 'fr', 'ar')?.locale).toBe(
      'de',
    );
  });

  it('has nothing when the brand wrote nothing', () => {
    expect(resolveBrandText({ en: '', ar: '' }, 'en', 'en')).toBeUndefined();
  });
});

describe('customer dates', () => {
  const date = new Date('2026-09-12T11:48:00Z');

  it.each([
    ['en', '12 Sep 2026'],
    ['ar', '12 سبتمبر 2026'],
    ['fr', '12 septembre 2026'],
    ['fa', '21 شهریور 1405'],
  ] as const)('writes a date in %s', (locale, expected) => {
    expect(formatCustomerDate(date, locale, 'UTC')).toBe(expected);
  });

  it('keeps the English and Arabic message times as they were', () => {
    expect(formatCustomerMessageTime(date, 'en', 'UTC')).toBe('12 Sep, 11:48');
    expect(formatCustomerMessageTime(date, 'ar', 'UTC')).toBe('12 سبتمبر، 11:48');
  });

  it('names the zone, and uses UTC for one it does not know', () => {
    expect(formatCustomerDateTime(date, 'en', 'Nowhere/City')).toBe('12 Sep 2026 11:48 (UTC)');
  });
});

describe('storedTextLocale', () => {
  it.each([
    ['en', 'ar', 'en'],
    ['ar', 'en', 'ar'],
    ['fr', 'ar', 'ar'],
    ['fa', 'fr', 'en'],
  ] as const)('a %s reader of a %s brand reads %s', (locale, defaultLocale, expected) => {
    expect(storedTextLocale(locale, defaultLocale)).toBe(expected);
  });
});

describe('resolveStoredText', () => {
  const brand = { defaultLocale: 'fr', enabledLocales: ['en', 'ar', 'fr', 'de'] } as const;
  const none = () => null;

  it('gives a third language its own translation', () => {
    const text = { en: 'Hello', ar: '', translations: { fr: 'Bonjour', de: 'Hallo' } };

    expect(resolveStoredText(text, 'de', brand, none)).toBe('Hallo');
  });

  it('skips a language the brand stopped', () => {
    const text = { en: '', ar: '', translations: { tr: 'Merhaba' } };

    expect(resolveStoredText(text, 'de', brand, none)).toBeUndefined();
  });

  it('gives an English reader the default language before the old fallback', () => {
    const text = { en: '', ar: 'أهلاً', translations: { fr: 'Bonjour' } };

    expect(resolveStoredText(text, 'en', brand, () => 'old')).toBe('Bonjour');
  });

  it('keeps the old fallback for a brand with only English and Arabic', () => {
    const two = { defaultLocale: 'ar', enabledLocales: ['en', 'ar'] } as const;

    expect(resolveStoredText({ en: '', ar: 'أهلاً' }, 'en', two, none)).toBeUndefined();
  });
});

describe('writtenTextFor', () => {
  const brand = { defaultLocale: 'en', enabledLocales: ['en', 'ar', 'fr'] } as const;

  it.each([
    ['their own language', { en: 'Hi', fr: 'Salut' }, 'fr', 'Salut'],
    ['the English the brand wrote', { en: 'Hi', ar: 'أهلاً' }, 'fr', 'Hi'],
    ['the catalog, not the Arabic, when only that was written', { ar: 'أهلاً' }, 'fr', undefined],
    ['the catalog when their own is blank', { fr: ' ' }, 'fr', undefined],
    ['the catalog for an Arabic reader of an English text', { en: 'Hi' }, 'ar', undefined],
  ] as const)('answers %s', (_name, written, locale, expected) => {
    expect(writtenTextFor(written, locale, brand)).toBe(expected);
  });

  it('answers an English reader in a default language that is neither', () => {
    expect(writtenTextFor({ fr: 'Salut' }, 'en', { ...brand, defaultLocale: 'fr' })).toBe('Salut');
  });

  it('skips a language the brand has stopped', () => {
    const stopped = { defaultLocale: 'en', enabledLocales: ['en', 'ar'] } as const;
    expect(writtenTextFor({ fr: 'Salut' }, 'fr', stopped)).toBeUndefined();
  });
});
