import { type CustomerLocale, negotiateLocale } from '@helpdock/i18n/registry';

/** A language tag and nothing else: it goes into vendor request paths. */
const LANGUAGE_TAG = /^[a-z]{2,3}(?:[-_][a-z0-9]{1,8})*$/i;

/**
 * The Helpdock language an article in a source's language is imported as, or
 * null when it is not imported (M17-04).
 *
 * `enabled` is the brand's enabled languages. English and Arabic are taken
 * whether or not the brand enables them, as every import before 1.11 did.
 * Vendors spell tags their own way (`fr-ca`, `pt_BR`), and a tag that is not
 * an exact registry code falls to the language's code (`pt-PT` is `pt-BR`).
 */
export const importLocale = (
  source: string,
  enabled: readonly CustomerLocale[] = [],
): CustomerLocale | null => {
  if (!LANGUAGE_TAG.test(source)) {
    return null;
  }
  const locale = negotiateLocale(source.replaceAll('_', '-'));
  if (locale === undefined) {
    return null;
  }
  return locale === 'en' || locale === 'ar' || enabled.includes(locale) ? locale : null;
};
