import { describe, expect, it } from 'vitest';
import { importLocale } from './import-locale.js';

describe('importLocale', () => {
  it.each([
    ['en-US', 'en'],
    ['ar_SY', 'ar'],
  ])('takes %s whether or not the brand enables it', (source, locale) => {
    expect(importLocale(source)).toBe(locale);
  });

  it.each([
    ['fr-ca', 'fr'],
    ['pt-br', 'pt-BR'],
    ['pt_BR', 'pt-BR'],
    ['pt-PT', 'pt-BR'],
    ['fa-IR', 'fa'],
  ])('reads the vendor spelling %s as %s while the brand enables it', (source, locale) => {
    expect(importLocale(source, ['en', 'fr', 'pt-BR', 'fa'])).toBe(locale);
    expect(importLocale(source, ['en', 'ar'])).toBeNull();
  });

  it.each(['it', 'english', '', 'en-../../private', 'fr/../x'])(
    'takes nothing from "%s"',
    (tag) => {
      expect(importLocale(tag, ['en', 'fr'])).toBeNull();
    },
  );
});
