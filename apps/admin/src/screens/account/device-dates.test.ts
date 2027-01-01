import { describe, expect, it } from 'vitest';
import { lastUsedOf, shortDate } from './device-dates.js';

describe('lastUsedOf', () => {
  const now = new Date(2026, 9, 14, 0, 30);

  it.each([
    [new Date(2026, 9, 14, 0, 1), 'today'],
    [new Date(2026, 9, 13, 23, 59), 'yesterday'],
    [new Date(2026, 9, 12, 12, 0), 'earlier'],
  ])('counts calendar days, not 24 hours: %s', (at, expected) => {
    expect(lastUsedOf(at.toISOString(), now)).toBe(expected);
  });
});

describe('shortDate', () => {
  it('writes the day before the month, with Latin digits in Arabic', () => {
    const at = new Date(2026, 9, 12, 12).toISOString();

    expect(shortDate(at, 'en')).toBe('12 Oct');
    expect(shortDate(at, 'ar')).toMatch(/^12 /);
  });
});
