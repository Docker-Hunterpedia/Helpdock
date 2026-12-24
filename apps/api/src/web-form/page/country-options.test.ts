import { COUNTRY_CODES } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import { countryOptions } from './country-options.js';

describe('countryOptions', () => {
  it('offers every code once', () => {
    expect(
      countryOptions('en')
        .map((option) => option.code)
        .sort(),
    ).toEqual([...COUNTRY_CODES]);
  });

  it.each([
    ['en', 'Egypt'],
    ['ar', 'مصر'],
  ] as const)('names and sorts them in %s', (locale, egypt) => {
    const names = countryOptions(locale).map((option) => option.name);

    expect(names).toContain(egypt);
    expect(names).toEqual([...names].sort(new Intl.Collator(locale).compare));
  });
});
