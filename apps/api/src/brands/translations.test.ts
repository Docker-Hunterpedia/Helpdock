import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { joinLocalized, mergeTranslations, splitLocalized } from './translations.js';

const enabled = ['en', 'ar', 'fr', 'de'] as const;

describe('mergeTranslations', () => {
  it('keeps what is stored when the request says nothing', () => {
    expect(mergeTranslations({ fr: 'Oui', tr: 'Evet' }, undefined, enabled)).toEqual({
      fr: 'Oui',
      tr: 'Evet',
    });
  });

  it('replaces the offered languages and keeps a stopped one', () => {
    expect(mergeTranslations({ fr: 'Oui', tr: 'Evet' }, { de: 'Ja' }, enabled)).toEqual({
      de: 'Ja',
      tr: 'Evet',
    });
  });

  it('accepts a stopped language sent back unchanged', () => {
    expect(mergeTranslations({ tr: 'Evet' }, { tr: 'Evet', fr: 'Oui' }, enabled)).toEqual({
      tr: 'Evet',
      fr: 'Oui',
    });
  });

  it.each([{ tr: 'Hayır' }, { es: 'Sí' }])('refuses a new text in %o', (incoming) => {
    expect(() => mergeTranslations({ tr: 'Evet' }, incoming, enabled)).toThrow(BadRequestException);
  });

  it('compares a template by what it says', () => {
    const template = { subject: 's', body: 'b' };
    const asStored = { body: 'b', subject: 's' };

    expect(mergeTranslations({ tr: asStored }, { tr: template }, enabled)).toEqual({
      tr: template,
    });
  });
});

describe('a text stored as one object', () => {
  it('answers the other languages apart, and leaves them out when there are none', () => {
    expect(splitLocalized({ en: 'Orders', fr: 'Commandes' })).toEqual({
      en: 'Orders',
      ar: '',
      translations: { fr: 'Commandes' },
    });
    expect(splitLocalized({ en: 'Orders', ar: 'الطلبات' })).toEqual({
      en: 'Orders',
      ar: 'الطلبات',
    });
  });

  it('keeps the other languages when only English and Arabic are sent', () => {
    expect(joinLocalized({ en: 'a', fr: 'Commandes' }, { en: 'b', ar: '' }, enabled)).toEqual({
      en: 'b',
      ar: '',
      fr: 'Commandes',
    });
  });
});
