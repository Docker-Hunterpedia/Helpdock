import { describe, expect, it } from 'vitest';
import {
  fromTranslatedValue,
  languageLayout,
  missingLanguages,
  toTranslatedValue,
} from './translated-value.js';

describe('missingLanguages', () => {
  it('counts an absent, empty or blank text as missing', () => {
    expect(
      missingLanguages({ en: 'Hi', ar: '', fr: '  ' }, ['en', 'ar', 'fr', 'tr']),
    ).toStrictEqual(['ar', 'fr', 'tr']);
  });
});

describe('languageLayout', () => {
  it.each([
    [['en', 'ar'], 'ar'],
    [['en'], 'en'],
    [['ar'], 'ar'],
  ] as const)('draws English then Arabic for %j, as the forms always have', (offered, main) => {
    expect(languageLayout(offered, main)).toStrictEqual({ mode: 'pair', languages: ['en', 'ar'] });
  });

  it('draws the two languages of a brand that is not on English and Arabic', () => {
    expect(languageLayout(['fr', 'en'], 'fr')).toStrictEqual({
      mode: 'pair',
      languages: ['en', 'fr'],
    });
  });

  it('draws one field for a brand whose only language is neither', () => {
    expect(languageLayout(['fr'], 'fr')).toStrictEqual({ mode: 'pair', languages: ['fr'] });
  });

  it('draws tabs from three languages, the default first and the rest in registry order', () => {
    expect(languageLayout(['tr', 'en', 'fr', 'ar'], 'fr')).toStrictEqual({
      mode: 'tabs',
      languages: ['fr', 'en', 'ar', 'tr'],
    });
  });
});

describe('toTranslatedValue', () => {
  it('leaves out a text that is null or absent and keeps an empty one', () => {
    expect(toTranslatedValue({ en: 'Billing', ar: null }, { fr: '' })).toStrictEqual({
      en: 'Billing',
      fr: '',
    });
  });
});

describe('fromTranslatedValue', () => {
  it.each([
    ['a column that is sent as null', { en: 'Billing', ar: null }, { en: '', ar: null }],
    ['a pair sent as empty strings', { en: 'Hi', ar: '' }, { en: '', ar: '' }],
    ['both sides written', { en: 'Billing', ar: 'الفوترة' }, { en: '', ar: null }],
  ] as const)('round-trips %s', (_case, texts, empty) => {
    expect(fromTranslatedValue(toTranslatedValue(texts), empty)).toStrictEqual({
      ...texts,
      translations: {},
    });
  });

  it('trims, sends a blank side as the field takes it and drops a blank translation', () => {
    expect(
      fromTranslatedValue(
        { en: ' Billing ', ar: '  ', fr: ' Facturation ', tr: ' ' },
        { en: '', ar: null },
      ),
    ).toStrictEqual({ en: 'Billing', ar: null, translations: { fr: 'Facturation' } });
  });
});
