import { type CustomerLocale, LOCALE_REGISTRY, type Locale } from '@helpdock/i18n';

/** A customer language's name in the staff app's language: "French", "الفرنسية". */
export const languageName = (locale: CustomerLocale, ui: Locale): string =>
  new Intl.DisplayNames([ui], { type: 'language' }).of(locale) ??
  LOCALE_REGISTRY[locale].nativeName;
