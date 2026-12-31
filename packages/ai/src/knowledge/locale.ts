import { type CustomerLocale, dir } from '@helpdock/i18n/registry';

/**
 * The language of a piece of text nobody labelled: a crawled page, a file, a
 * customer's message. It drives the full-text configuration
 * (`hd_regconfig`), the locale boost of retrieval and the language the
 * assistant is told to answer in. An article needs none of this: its version
 * says which language it is in.
 *
 * The detector only reads the script. It tells Arabic script from Latin, and
 * Persian from Arabic by the letters Persian has and Arabic does not. It cannot
 * tell the Latin-script languages apart, so for those it takes the caller's
 * best hint (M17-04).
 *
 * A text is in Arabic script when at least {@link ARABIC_SHARE} of its letters
 * are in the Arabic blocks; a support article in Arabic quotes product names,
 * URLs and error codes in Latin script, so a simple majority would misfile it.
 */

export type KnowledgeLocale = CustomerLocale;

export const ARABIC_SHARE = 0.3;

/** The share of Persian-only letters past which Arabic script is read as Persian. */
export const PERSIAN_SHARE = 0.05;

export interface LanguageHints {
  /** The brand's enabled languages: nothing else is ever answered. */
  readonly offered: readonly CustomerLocale[];
  /** Who the text is probably from, best first: a contact's language, then the brand's default. */
  readonly preferred?: readonly (CustomerLocale | null | undefined)[];
}

const TWO_LANGUAGES: LanguageHints = { offered: ['en', 'ar'] };

// Arabic, Arabic Supplement, Arabic Extended-A, and both presentation-form blocks.
const ARABIC_LETTER = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/u;
// Peh, tcheh, jeh, gaf, and the Persian kaf and yeh.
const PERSIAN_LETTER = /[پچژگکی]/u;
const LETTER = /\p{L}/u;

export const detectLocale = (
  text: string,
  { offered, preferred = [] }: LanguageHints = TWO_LANGUAGES,
): KnowledgeLocale => {
  let letters = 0;
  let arabic = 0;
  let persian = 0;
  for (const character of text) {
    if (!LETTER.test(character)) {
      continue;
    }
    letters += 1;
    if (ARABIC_LETTER.test(character)) {
      arabic += 1;
      persian += PERSIAN_LETTER.test(character) ? 1 : 0;
    }
  }

  if (letters > 0 && arabic / letters >= ARABIC_SHARE) {
    const readsPersian = persian / arabic >= PERSIAN_SHARE || !offered.includes('ar');
    return offered.includes('fa') && readsPersian ? 'fa' : 'ar';
  }

  const latin = (locale: CustomerLocale): boolean => dir(locale) === 'ltr';
  const hinted = preferred.find(
    (locale): locale is CustomerLocale => !!locale && latin(locale) && offered.includes(locale),
  );
  if (hinted !== undefined) {
    return hinted;
  }
  return offered.includes('en') ? 'en' : (offered.find(latin) ?? 'en');
};

/**
 * Whether a brand offers a language beyond English and Arabic, which is when a
 * detected language can be wrong enough that the model is told to mirror the
 * customer's message instead.
 */
export const offersMoreLanguages = (offered: readonly CustomerLocale[]): boolean =>
  offered.some((locale) => locale !== 'en' && locale !== 'ar');
