import en from '@helpdock/i18n/locales/en/widget.json';
import fr from '@helpdock/i18n/locales/fr/widget.json';
import { CUSTOMER_LOCALES } from '@helpdock/i18n/registry';
import { describe, expect, it } from 'vitest';
import { dayLabel, formatDate, formatTime, listNames, nextOpening, ordinal } from '../format.js';
import { direction, loadTranslator, localeCandidates, translatorFor } from './catalogs.js';
import { createTranslator } from './translator.js';

describe('localeCandidates', () => {
  it('negotiates each tag against the registry, keeping order and dropping repeats', () => {
    expect(localeCandidates(['fa-IR', null, 'pt', 'fr_CA', 'pt-PT', 'zh-TW', '', 'en-US'])).toEqual(
      ['fa', 'pt-BR', 'fr', 'en'],
    );
  });

  it('asks for five at most', () => {
    expect(localeCandidates(['de', 'es', 'tr', 'id', 'fr', 'ar'])).toEqual([
      'de',
      'es',
      'tr',
      'id',
      'fr',
    ]);
  });
});

describe('a key the language lacks', () => {
  const english = { catalog: { only: 'English', n_one: 'one item', n_other: '{{count}} items' } };
  const t = createTranslator({ here: 'Ici', n_other: '{{count}} articles' }, 'fr', {
    ...english,
    locale: 'en',
  });

  it('is read from English, and says so', () => {
    expect([t('here'), t('only')]).toEqual(['Ici', 'English']);
    expect([t.localeOf('here'), t.localeOf('only')]).toEqual(['fr', 'en']);
  });

  it('takes a missing plural form from English, by English’s rules', () => {
    // French picks `one` for 0; English picks `other`.
    expect(t('n', { count: 0 })).toBe('0 items');
    expect(t('n', { count: 1 })).toBe('one item');
  });

  it('keeps the language’s own form when it has it', () => {
    expect(t('n', { count: 5 })).toBe('5 articles');
  });
});

describe('loadTranslator', () => {
  it('brings the French words from their own chunk', async () => {
    const t = await loadTranslator('fr');

    expect(t('launcher.text')).toBe(fr.launcher.text);
    expect(t.localeOf('launcher.text')).toBe('fr');
  });

  it('words a language without a catalog in English, plurals included', async () => {
    for (const locale of CUSTOMER_LOCALES.filter((code) => !['ar', 'fr'].includes(code))) {
      const t = await loadTranslator(locale);

      expect(t('launcher.unread', { count: 1 })).toBe(
        en.launcher.unread_one.replace('{{count}}', '1'),
      );
    }
  });

  it('mirrors Persian as it does Arabic', () => {
    expect(CUSTOMER_LOCALES.filter((code) => direction(code) === 'rtl')).toEqual(['ar', 'fa']);
  });
});

describe('dates, lists and ordinals', () => {
  // Thursday 31 December 2026 is 10 Dey 1405.
  const iso = '2026-12-31T12:00:00Z';

  it('dates Persian by the Persian calendar with Latin digits', () => {
    const t = translatorFor('fa');

    expect(formatDate(iso, 'fa')).toBe('10 دی 1405');
    expect(dayLabel(iso, new Date(2027, 0, 3, 12), 'fa', t)).toBe('پنجشنبه');
    expect(dayLabel(iso, new Date(2027, 0, 20, 12), 'fa', t)).toBe('10 دی');
    expect(nextOpening(iso, 'UTC', 'fa')).toMatchObject({ day: 'پنجشنبه', time: '12:00' });
  });

  it('keeps a 24-hour clock in every language', () => {
    for (const locale of CUSTOMER_LOCALES) {
      expect(formatTime('2026-12-31T21:05:00Z', locale, 'UTC')).toMatch(/^21[:.]05$/);
    }
  });

  it.each([
    ['fr', '31 déc. 2026', 'A, B et C'],
    ['de', '31. Dez. 2026', 'A, B und C'],
    ['pt-BR', '31 de dez. de 2026', 'A, B e C'],
    ['tr', '31 Ara 2026', 'A, B ve C'],
  ] as const)('words dates and lists in %s', (locale, date, list) => {
    expect(formatDate(iso, locale)).toBe(date);
    expect(listNames(['A', 'B', 'C'], locale)).toBe(list);
  });

  it('writes French ordinals in French', async () => {
    const t = await loadTranslator('fr');

    expect([ordinal(1, 'fr', t), ordinal(2, 'fr', t)]).toEqual(['1re', '2e']);
  });

  it('writes English ordinals where the words are English', () => {
    for (const locale of ['de', 'es', 'tr', 'id', 'pt-BR', 'fa'] as const) {
      const t = translatorFor(locale);

      expect([1, 2, 3, 11].map((n) => ordinal(n, locale, t))).toEqual([
        '1st',
        '2nd',
        '3rd',
        '11th',
      ]);
    }
  });
});
