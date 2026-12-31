import type { DbTransaction } from '@helpdock/db';
import type { CustomerLocale } from '@helpdock/i18n';
import { describe, expect, it } from 'vitest';
import { builtInHandoff, readAutoReplySettings } from './auto-reply-settings.js';

const handoffOf = async (handoffMessage: unknown) => {
  const modes = { autoReply: { widget: { enabled: true, threshold: 0.5 } }, handoffMessage };
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ modes }] }) }) }),
  } as unknown as DbTransaction;
  const settings = await readAutoReplySettings(tx, 'brand', 'chat');
  if (settings === null) {
    throw new Error('auto-reply is off');
  }
  return settings.handoffMessage.bind(settings);
};

const reader = (locale: CustomerLocale, enabledLocales: CustomerLocale[] = ['en', 'ar', 'fr']) => ({
  locale,
  enabledLocales,
  defaultLocale: 'en' as const,
});

describe('the handoff message in another language (M17-10)', () => {
  const written = { en: 'One moment.', ar: 'لحظة.', translations: { fr: 'Un instant.' } };

  it.each([
    ['fr', 'Un instant.'],
    ['ar', 'لحظة.'],
    ['en', 'One moment.'],
  ] as const)('answers a %s conversation in its language', async (locale, expected) => {
    const message = await handoffOf(written);

    expect(message(reader(locale))).toBe(expected);
  });

  it('answers in the brand’s English when it wrote none in the language', async () => {
    const message = await handoffOf({ ...written, translations: {} });

    expect(message(reader('fr'))).toBe('One moment.');
  });

  it('skips the French wording once the brand stops French', async () => {
    const message = await handoffOf(written);

    expect(message(reader('fr', ['en', 'ar']))).toBe('One moment.');
  });

  it.each([
    ['en', "I'm not sure about this one"],
    ['ar', 'لست متأكداً من الإجابة'],
  ] as const)(
    'sends the built-in wording for %s when the brand wrote none',
    async (locale, text) => {
      const message = await handoffOf({ en: '', ar: '' });

      expect(message(reader(locale))).toContain(text);
    },
  );

  it('takes the built-in wording from the reader’s catalog', async () => {
    const message = await handoffOf({ en: '', ar: '' });

    expect(message(reader('fr'))).toBe(builtInHandoff('fr'));
  });
});
