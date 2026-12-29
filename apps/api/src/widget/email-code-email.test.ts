import { describe, expect, it } from 'vitest';
import { renderCodeEmail } from './email-code-email.js';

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
