import type { CustomerLocale } from '@helpdock/i18n';
import { describe, expect, it } from 'vitest';
import { type BrandText, missingTextsIn } from './brand-texts.js';

const text = (
  kind: BrandText['kind'],
  id: string,
  written: readonly CustomerLocale[],
): BrandText => ({ kind, id, name: `name ${id}`, written: new Set(written) });

describe('missingTextsIn', () => {
  const texts = [
    text('chat_greeting', '1', ['en', 'fr']),
    text('category_name', '2', ['en']),
    text('category_name', '3', ['en']),
  ];

  it('groups what a language lacks by kind, naming the first', () => {
    expect(missingTextsIn(texts, 'fr')).toEqual([
      { kind: 'category_name', count: 2, id: '2', name: 'name 2' },
    ]);
  });

  it('lists nothing for a language every text is written in', () => {
    expect(missingTextsIn(texts, 'en')).toEqual([]);
  });
});
