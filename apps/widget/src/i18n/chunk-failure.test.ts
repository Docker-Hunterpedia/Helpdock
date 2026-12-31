import en from '@helpdock/i18n/locales/en/widget.json';
import { describe, expect, it, vi } from 'vitest';
import { loadTranslator } from './catalogs.js';

vi.mock('@helpdock/i18n/locales/fr/widget.json', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

describe('a language chunk that cannot be fetched', () => {
  it('leaves the widget in English', async () => {
    const t = await loadTranslator('fr');

    expect(t('launcher.text')).toBe(en.launcher.text);
    expect(t.localeOf('launcher.text')).toBe('en');
  });
});
