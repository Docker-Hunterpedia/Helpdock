import type { CustomerLocale } from '@helpdock/i18n/registry';

/** How a prompt names each customer language: in English, as the rest of it is written. */
const NAMES: Readonly<Record<CustomerLocale, string>> = {
  en: 'English',
  ar: 'Arabic',
  fr: 'French',
  es: 'Spanish',
  de: 'German',
  'pt-BR': 'Brazilian Portuguese',
  tr: 'Turkish',
  id: 'Indonesian',
  fa: 'Persian',
};

export const languageName = (locale: CustomerLocale): string => NAMES[locale];

/**
 * The sentence that tells the model which language to answer in.
 *
 * `mirror` is for a brand that offers more than English and Arabic: the script
 * detector cannot tell its Latin-script languages apart, so the message itself
 * decides and `locale` is only the fallback.
 */
export const languageInstruction = (
  verb: 'Reply' | 'Write it',
  locale: CustomerLocale,
  mirror: boolean,
): string =>
  mirror
    ? `${verb} in the language of the customer's latest message. If you cannot tell which it is, use ${NAMES[locale]}.`
    : `${verb} in ${NAMES[locale]}, the language of the customer's message.`;
