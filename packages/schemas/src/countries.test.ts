import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES, countryName, findCountryCodes, isCountryCode } from './countries.js';

describe('the country list', () => {
  it('holds the 249 ISO 3166-1 codes, each once', () => {
    expect(new Set(COUNTRY_CODES).size).toBe(249);
    expect(COUNTRY_CODES).toHaveLength(249);
  });

  it('has an English and an Arabic name for every code', () => {
    // A code this returns for itself is one the runtime has no name for.
    const unnamed = COUNTRY_CODES.filter(
      (code) => countryName(code, 'en') === code || countryName(code, 'ar') === code,
    );

    expect(unnamed).toEqual([]);
  });

  it('knows a code only in upper case', () => {
    expect(isCountryCode('EG')).toBe(true);
    expect(isCountryCode('eg')).toBe(false);
    expect(isCountryCode('XK')).toBe(false);
  });
});

describe('countryName', () => {
  it('answers in the locale asked for', () => {
    expect(countryName('EG', 'en')).toBe('Egypt');
    expect(countryName('EG', 'ar')).toBe('مصر');
  });

  it('hands back what is not a code', () => {
    expect(countryName('Egypt', 'en')).toBe('Egypt');
  });
});

describe('findCountryCodes', () => {
  it.each([
    ['egy', 'EG'],
    ['مصر', 'EG'],
    ['  EGYPT ', 'EG'],
    ['sa', 'SA'],
  ])('finds %s', (text, code) => {
    expect(findCountryCodes(text)).toContain(code);
  });

  it.each(['', '   ', '%', 'zzzz'])('finds nothing for "%s"', (text) => {
    expect(findCountryCodes(text)).toEqual([]);
  });
});
