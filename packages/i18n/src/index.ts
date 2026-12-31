import { createInstance, type i18n, type Resource } from 'i18next';
import { DEFAULT_NS, FALLBACK_LNG, NAMESPACES, resources, SUPPORTED_LNGS } from './resources.js';
import './types.js';
import { CUSTOMER_LOCALES, type CustomerLocale, LOCALE_REGISTRY } from './locales.js';

export interface CreateI18nOptions {
  /** A customer language without catalogs reads in English, key by key. */
  readonly lng?: CustomerLocale;
  /** Replaces the bundled catalogs. Tests and Storybook use this. */
  readonly resources?: Resource;
}

/**
 * A ready i18next instance, configured once for every Helpdock app. It is its
 * own instance rather than the i18next singleton so the api can hold one per
 * request while rendering the help center.
 */
export function createI18n({
  lng = FALLBACK_LNG,
  resources: catalogs = resources,
}: CreateI18nOptions = {}): i18n {
  const instance = createInstance();

  void instance.init({
    lng,
    fallbackLng: FALLBACK_LNG,
    supportedLngs: [...CUSTOMER_LOCALES],
    ns: [...NAMESPACES],
    defaultNS: DEFAULT_NS,
    resources: catalogs,
    returnNull: false,
    // Everything is bundled, so there is nothing to await: the instance is
    // usable the moment this function returns, on the server and in tests.
    initAsync: false,
    interpolation: {
      // React and Preact escape what they render, and no Helpdock code passes
      // a translation to `innerHTML`. Escaping here would double-encode.
      escapeValue: false,
    },
  });
  applyRegistryDigits(instance, lng);

  return instance;
}

/**
 * Where a language's `Intl` locale is not its own code (Persian, which would
 * otherwise print Persian digits), `{{count, number}}` and `{{date, datetime}}`
 * format with the registry's.
 */
function applyRegistryDigits(instance: i18n, lng: CustomerLocale): void {
  const { intlLocale } = LOCALE_REGISTRY[lng];
  if (intlLocale === lng) {
    return;
  }
  instance.services.formatter?.add('number', (value, _lng, options) =>
    new Intl.NumberFormat(intlLocale, options).format(value),
  );
  instance.services.formatter?.add('datetime', (value, _lng, options) =>
    new Intl.DateTimeFormat(intlLocale, options).format(value),
  );
}

/**
 * The Telegram bot's language prompt when its bot has none of its own: the
 * question in each language, English first. It is sent before the contact's
 * language is known, so it has to be read in both. The bot and the admin
 * screen's placeholder both call this, so what the screen shows is what
 * Telegram gets.
 */
export function defaultLanguagePrompt(): string {
  return SUPPORTED_LNGS.map((lng) => resources[lng].telegram.bot.languagePrompt).join(' · ');
}

export {
  customerNumberLocale,
  formatCustomerDate,
  formatCustomerDateTime,
  formatCustomerMessageTime,
  zoneOrUtc,
} from './dates.js';
export type {
  BrandLocales,
  BrandTexts,
  CustomerLocale,
  LocaleEntry,
  ResolvedBrandText,
  StoredBrandText,
  TextDirection,
  TranslationLocale,
} from './locales.js';
export {
  acceptedLanguages,
  CUSTOMER_LOCALES,
  customerLocaleFor,
  dir,
  firstEnabledLocale,
  isCustomerLocale,
  LOCALE_REGISTRY,
  negotiateLocale,
  offeredTexts,
  resolveBrandText,
  resolveStoredText,
  staffLocaleOf,
  storedTextLocale,
  TRANSLATION_LOCALES,
  writtenTextFor,
} from './locales.js';
export type { CatalogShape, Locale, Namespace, Resources } from './resources.js';
export {
  DEFAULT_NS,
  FALLBACK_LNG,
  NAMESPACES,
  resources,
  SUPPORTED_LNGS,
} from './resources.js';
