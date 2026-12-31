import { describe, expect, it } from 'vitest';
import { widgetConfigLocale } from './widget-settings.repository.js';

const brand = { defaultLocale: 'ar', enabledLocales: ['ar', 'en', 'fr'] } as const;

describe('widgetConfigLocale', () => {
  it.each([
    ['the first offered of the list', undefined, 'de,fr,en', 'fr'],
    ['the list before the single language', 'en' as const, 'fr', 'fr'],
    ['the single language when the list offers none', 'en' as const, 'de,he', 'en'],
    ['the default when nothing is offered', 'de' as const, 'tr', 'ar'],
    ['only the first five of the list', undefined, 'de,es,tr,id,fa,en', 'ar'],
  ])('takes %s', (_name, locale, locales, expected) => {
    expect(widgetConfigLocale(brand, locale, locales)).toBe(expected);
  });
});
