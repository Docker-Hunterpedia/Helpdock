import { inspect } from 'node:util';
import { createKeyring, encryptSecret } from '@helpdock/config';
import { describe, expect, it, vi } from 'vitest';
import { SystemMailError } from '../email/send-system-mail.js';
import { createCodeEmailHandler, renderCodeEmail } from './email-code-email.js';

vi.mock('../email/can-send.js', () => ({
  brandSender: async () => ({ server: {}, sender: { from: 'help@acme.test', replyTo: null } }),
}));
vi.mock('../ticketing/sender-gate.js', () => ({ findBlockingEntry: async () => undefined }));

const ADDRESS = 'mona@acme.example';
const keyring = createKeyring({ APP_MASTER_KEY: Buffer.alloc(32, 7).toString('base64') });

/** What Nodemailer throws when the relay refuses the recipient. */
const refusedRecipient = () =>
  Object.assign(new Error(`Can't send mail - all recipients were rejected: <${ADDRESS}>`), {
    code: 'EENVELOPE',
    response: `550 5.1.1 <${ADDRESS}>: user unknown`,
    rejected: [ADDRESS],
    rejectedErrors: [new Error(`550 <${ADDRESS}>`)],
  });

const run = (send: () => Promise<void>, { ownMailbox = false } = {}) => {
  const transport = { send: vi.fn(send), close: vi.fn() };
  const handler = createCodeEmailHandler({
    repository: { settings: async () => undefined },
    keyring,
    installSmtp: { read: async () => undefined },
    transports: () => transport,
    isOwnMailbox: async () => ownMailbox,
  });
  const brand = [{ name: 'Acme', status: 'active' }];
  const result = handler({
    brandId: 'b',
    log: { info: () => {}, warn: () => {}, error: () => {} },
    tx: { select: () => ({ from: () => ({ where: () => ({ limit: async () => brand }) }) }) },
    payload: {
      locale: 'en',
      sealed: encryptSecret(
        JSON.stringify({ to: ADDRESS, code: '482913', expiresAt: '2999-01-01T00:00:00.000Z' }),
        keyring,
      ),
    },
  } as unknown as Parameters<typeof handler>[0]);
  return { result, transport };
};

describe('sending the chat code email', () => {
  it('fails with the reason alone when the relay refuses the address', async () => {
    const { result, transport } = run(async () => {
      throw refusedRecipient();
    });

    const error = await result.catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SystemMailError);
    expect((error as Error).cause).toBeUndefined();
    expect(inspect(error, { depth: 5, showHidden: true })).not.toContain('mona');
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it('sends nothing to one of the install’s own mailboxes', async () => {
    const { result, transport } = run(async () => {}, { ownMailbox: true });

    await result;

    expect(transport.send).not.toHaveBeenCalled();
  });

  it('marks what it sends as auto-generated', async () => {
    const { result, transport } = run(async () => {});

    await result;

    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'Auto-Submitted': 'auto-generated' } }),
    );
  });
});

describe('the chat code email', () => {
  it.each([
    ['en', 'ltr', 'Your Acme code'],
    ['ar', 'rtl', 'Acme'],
  ] as const)('carries the code in both parts and not in the subject (%s)', (locale, dir, name) => {
    const email = renderCodeEmail({ locale, brandName: 'Acme', code: '482913' });

    expect(email.subject).toContain(name);
    expect(email.subject).not.toContain('482913');
    expect(email.text).toContain('482913');
    expect(email.html).toContain('482913');
    expect(email.html).toContain(`dir="${dir}"`);
  });

  it('has no link, and escapes the brand name', () => {
    const { html, text } = renderCodeEmail({
      locale: 'en',
      brandName: '<a href="https://evil.example">x</a>',
      code: '000000',
    });

    expect(html).not.toMatch(/<a[\s>]/);
    expect(text).not.toContain('http');
  });
});
