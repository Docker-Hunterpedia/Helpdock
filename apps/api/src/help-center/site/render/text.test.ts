import { describe, expect, it } from 'vitest';
import { markFallbackWords, pageTranslator } from './text.js';

/** A key the French `hcSite` catalog does not have yet, and one it does. */
const UNTRANSLATED = 'portal.newTicket.title';
const TRANSLATED = 'nav.skip';

const MARKED = '<span lang="en" dir="ltr">New ticket</span>';

describe('the words of a page a catalog does not cover (M17-03)', () => {
  const t = pageTranslator('fr');

  it('marks the English words as English and leaves the page’s own alone', () => {
    const html = markFallbackWords(`<h1>${t(UNTRANSLATED)}</h1><a>${t(TRANSLATED)}</a>`);

    expect(html).toBe(`<h1>${MARKED}</h1><a>Aller au contenu</a>`);
  });

  it('puts no element where html takes none: titles, options, attributes and scripts', () => {
    const word = t(UNTRANSLATED);
    const html = markFallbackWords(
      `<title>${word}</title><select><option value="a">${word}</option></select>` +
        `<input aria-label="${word}"><script>var label="${word}<b>"</script>`,
    );

    expect(html).toBe(
      '<title>New ticket</title><select><option value="a">New ticket</option></select>' +
        '<input aria-label="New ticket"><script>var label="New ticket<b>"</script>',
    );
  });

  it('keeps one span around a sentence with markup put into it', () => {
    const html = markFallbackWords(
      `<p>${t('portal.newTicket.replyTo', { email: '<bdi>mona@example.com</bdi>' })}</p>`,
    );

    expect(html.match(/<span lang="en" dir="ltr">/g)).toHaveLength(1);
    expect(html).toMatch(
      /^<p><span lang="en" dir="ltr">.*<bdi>mona@example\.com<\/bdi>.*<\/span><\/p>$/,
    );
  });

  it('marks nothing on an English or an Arabic page', () => {
    for (const locale of ['en', 'ar'] as const) {
      const word = pageTranslator(locale)(UNTRANSLATED);

      expect(markFallbackWords(word)).toBe(word);
    }
  });
});
