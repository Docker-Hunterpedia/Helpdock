import type { DbTransaction } from '@helpdock/db';
import type { CustomerLocale } from '@helpdock/i18n';
import { describe, expect, it } from 'vitest';
import { readAutoReplySettings } from './auto-reply-settings.js';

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

  it('answers a French contact in French', async () => {
    const message = await handoffOf(written);

    expect(message('en', reader('fr'))).toBe('Un instant.');
  });

  it('answers an Arabic message in Arabic whatever the contact speaks', async () => {
    const message = await handoffOf(written);

    expect(message('ar', reader('fr'))).toBe('لحظة.');
  });

  it('skips the French wording once the brand stops French', async () => {
    const message = await handoffOf(written);

    expect(message('en', reader('fr', ['en', 'ar']))).toBe('One moment.');
  });
});
