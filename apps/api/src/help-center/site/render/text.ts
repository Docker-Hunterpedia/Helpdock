import { escapeHtml } from '@helpdock/channels';
import { dir, formatCustomerDate, formatCustomerDateTime, LOCALE_REGISTRY } from '@helpdock/i18n';
import { createI18n, LOCALE_COMPLETENESS } from '@helpdock/i18n/server';
import type { HcLocale } from '@helpdock/schemas';

/**
 * The pages' words and numbers. The i18n instance does not escape
 * (`escapeValue: false`), so whatever reaches markup goes through
 * {@link esc}; nothing a brand or a visitor typed is ever built into html
 * any other way.
 */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

const instances = new Map<HcLocale, Translate>();

/** The `hcSite` catalog in one language. Built once per language per process. */
export const translator = (locale: HcLocale): Translate => {
  let t = instances.get(locale);
  if (t === undefined) {
    const fixed = createI18n({ lng: locale }).getFixedT(locale, 'hcSite');
    // Keys are built from codes (`preview.${state}.title`), which i18next's
    // literal key union cannot check, so the call goes through a looser type.
    t = (key, options) => (fixed as unknown as Translate)(key, options);
    instances.set(locale, t);
  }
  return t;
};

export const esc = escapeHtml;

/**
 * The `lang` and `dir` attributes of text that is in another language than its
 * page, or none when it is the page's own. `lang` makes a screen reader switch
 * voice; `dir` gives the text its own base direction, so the punctuation at its
 * end stays at its end.
 */
export const otherLanguage = (lang: HcLocale, page: HcLocale): string =>
  lang === page ? '' : ` lang="${lang}" dir="${dir(lang)}"`;

/** Text in the other language, marked so a screen reader and the bidi algorithm get it right. */
export const inLanguage = (text: string, lang: HcLocale, page: HcLocale): string =>
  lang === page ? esc(text) : `<span${otherLanguage(lang, page)}>${esc(text)}</span>`;

export const formatDate = formatCustomerDate;

/** The same, with the time and the zone, for a scheduled publish. */
export const formatDateTime = formatCustomerDateTime;

/**
 * The name of a language, in the language the page's words are written in. A
 * page without catalogs of its own reads in English, so it names languages in
 * English too.
 */
export const languageName = (t: Translate, page: HcLocale, language: HcLocale): string => {
  if (language === 'en' || language === 'ar') {
    return t(`languageName.${language}`);
  }
  const written = LOCALE_COMPLETENESS[page] > 0 ? LOCALE_REGISTRY[page].intlLocale : 'en';
  return new Intl.DisplayNames([written], { type: 'language' }).of(language) ?? language;
};

/** Words per minute a reader is assumed to manage. */
const READING_SPEED = 200;

/** Minutes to read an article's html, at least one. */
export const readingMinutes = (html: string): number => {
  const words = html
    .replace(/<[^>]*>/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '').length;
  return Math.max(1, Math.ceil(words / READING_SPEED));
};
