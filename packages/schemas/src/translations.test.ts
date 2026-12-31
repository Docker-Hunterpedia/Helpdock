import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { hasHiddenCharacters, translationsOf } from './translations.js';

const schema = translationsOf(z.string().trim().max(5));

describe('translationsOf', () => {
  it('keeps the languages written, trimmed as the English text is', () => {
    expect(schema.parse({ fr: ' oui ', 'pt-BR': 'sim' })).toEqual({ fr: 'oui', 'pt-BR': 'sim' });
  });

  it('drops a blank text', () => {
    expect(schema.parse({ fr: '   ', de: '', tr: 'evet' })).toEqual({ tr: 'evet' });
  });

  it.each(['en', 'ar', 'xx'])('refuses %s, which is not a language it holds', (locale) => {
    expect(schema.safeParse({ [locale]: 'oui' }).success).toBe(false);
  });

  it('refuses a text longer than the English one may be', () => {
    expect(schema.safeParse({ fr: 'toolong' }).success).toBe(false);
  });
});

describe('hasHiddenCharacters', () => {
  it('allows the joiners Persian is spelled with', () => {
    expect(hasHiddenCharacters('می\u200cشود')).toBe(false);
  });

  it('refuses a bidi override', () => {
    expect(hasHiddenCharacters('a\u202eb')).toBe(true);
  });
});
