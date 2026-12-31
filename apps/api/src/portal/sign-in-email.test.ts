import { inspect } from 'node:util';
import { createKeyring, encryptSecret } from '@helpdock/config';
import { describe, expect, it, vi } from 'vitest';
import { SystemMailError } from '../email/send-system-mail.js';
import { createSignInEmailHandler, renderSignInEmail } from './sign-in-email.js';

vi.mock('../email/can-send.js', () => ({
  brandSender: async () => ({ server: {}, sender: { from: 'help@acme.test', replyTo: null } }),
}));

const URL_TO_OPEN = 'https://help.acme.test/sign-in/confirm?token=abc&lang=en';

describe('renderSignInEmail', () => {
  it('writes the English message of Email/Portal-SignIn, in both parts, with the link', () => {
    const message = renderSignInEmail({
      locale: 'en',
      brandName: 'Helpdock',
      address: 'mona@acme.example',
      url: URL_TO_OPEN,
    });

    expect(message.subject).toBe('Your sign-in link for Helpdock Help');
    expect(message.text).toContain(
      'Someone asked to sign in to Helpdock Help with mona@acme.example. If it was you, use this link within 15 minutes:',
    );
    expect(message.text).toContain(URL_TO_OPEN);
    expect(message.text).toContain(
      'The link works once. If you did not ask for it, ignore this email',
    );
    expect(message.html).toContain('dir="ltr"');
    expect(message.html).toContain(`href="${URL_TO_OPEN.replaceAll('&', '&amp;')}"`);
    expect(message.html).toContain('Sign in to see your tickets');
    expect(message.html).toContain(
      '<bdi dir="ltr" style="font-weight:600">mona@acme.example</bdi>',
    );
    expect(message.locale).toBe('en');
  });

  it('writes the Arabic message right to left', () => {
    const message = renderSignInEmail({
      locale: 'ar',
      brandName: 'Helpdock',
      address: 'mona@acme.example',
      url: URL_TO_OPEN,
    });

    expect(message.subject).toBe('رابط دخولك إلى مساعدة Helpdock');
    expect(message.html).toContain('dir="rtl"');
    expect(message.html).toContain('lang="ar"');
    expect(message.html).toContain('سجّل الدخول لترى تذاكرك');
    expect(message.text).toContain('خلال 15 دقيقة');
  });

  it('writes the French message, the site named in French too (M17-03)', () => {
    const message = renderSignInEmail({
      locale: 'fr',
      brandName: 'Helpdock',
      address: 'mona@acme.example',
      url: URL_TO_OPEN,
    });

    expect(message.subject).toBe('Votre lien de connexion à Aide Helpdock');
    expect(message.text).toContain('Quelqu’un a demandé à se connecter');
    expect(message.html).toContain('<html lang="fr" dir="ltr">');
    expect(message.html).toContain('Se connecter pour voir vos tickets');
  });

  it('escapes a brand name and carries nothing about any ticket', () => {
    const message = renderSignInEmail({
      locale: 'en',
      brandName: '<img src=x onerror=1>',
      address: 'mona@acme.example',
      url: URL_TO_OPEN,
    });

    expect(message.html).not.toContain('<img src=x');
    expect(message.html).toContain('&lt;img src=x onerror=1&gt;');
    expect(message.text.toLowerCase()).not.toContain('ticket #');
  });
});

describe('sending the sign-in email', () => {
  it('fails with the reason alone when the relay refuses the address', async () => {
    const address = 'mona@acme.example';
    const keyring = createKeyring({ APP_MASTER_KEY: Buffer.alloc(32, 7).toString('base64') });
    const transport = {
      send: async () => {
        throw Object.assign(new Error(`all recipients were rejected: <${address}>`), {
          code: 'EENVELOPE',
          response: `550 5.1.1 <${address}>: user unknown`,
          rejected: [address],
          rejectedErrors: [new Error(`550 <${address}>`)],
        });
      },
      close: vi.fn(),
    };
    const handler = createSignInEmailHandler({
      repository: { settings: async () => undefined },
      keyring,
      installSmtp: { read: async () => undefined },
      transports: () => transport,
    });
    const brand = [{ name: 'Acme', status: 'active' }];

    const error = await handler({
      brandId: 'b',
      log: { info: () => {}, warn: () => {}, error: () => {} },
      tx: { select: () => ({ from: () => ({ where: () => ({ limit: async () => brand }) }) }) },
      payload: {
        locale: 'en',
        sealed: encryptSecret(JSON.stringify({ to: address, url: URL_TO_OPEN }), keyring),
      },
    } as unknown as Parameters<typeof handler>[0]).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(SystemMailError);
    expect((error as Error).cause).toBeUndefined();
    expect(inspect(error, { depth: 5, showHidden: true })).not.toContain('mona');
    expect(transport.close).toHaveBeenCalledOnce();
  });
});
