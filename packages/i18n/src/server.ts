import type { Resource } from 'i18next';
import frCsat from '../locales/fr/csat.json' with { type: 'json' };
import frEmail from '../locales/fr/email.json' with { type: 'json' };
import frHcSite from '../locales/fr/hcSite.json' with { type: 'json' };
import frMeta from '../locales/fr/meta.json' with { type: 'json' };
import frTelegram from '../locales/fr/telegram.json' with { type: 'json' };
import frTicket from '../locales/fr/ticket.json' with { type: 'json' };
import frUnsubscribe from '../locales/fr/unsubscribe.json' with { type: 'json' };
import frWebform from '../locales/fr/webform.json' with { type: 'json' };
import frWidget from '../locales/fr/widget.json' with { type: 'json' };
import { type Catalogs, completenessOf } from './completeness.js';
import { type CreateI18nOptions, createI18n as createBaseI18n } from './index.js';
import { CUSTOMER_LOCALES, type CustomerLocale } from './locales.js';
import { resources } from './resources.js';

/**
 * The api's entry point: every catalog the repository has, including the
 * customer languages that the admin and widget bundles must not carry. A
 * language with a folder under `locales/` is imported here; a test compares
 * the two.
 */
export const serverResources = {
  ...resources,
  fr: {
    csat: frCsat,
    email: frEmail,
    hcSite: frHcSite,
    meta: frMeta,
    telegram: frTelegram,
    ticket: frTicket,
    unsubscribe: frUnsubscribe,
    webform: frWebform,
    widget: frWidget,
  },
} satisfies Resource;

const catalogsOf = serverResources as Partial<Record<CustomerLocale, Catalogs>>;

/** Percentage of the customer strings each language has, from its catalog files. */
export const LOCALE_COMPLETENESS = Object.fromEntries(
  CUSTOMER_LOCALES.map((locale) => [
    locale,
    completenessOf(catalogsOf[locale] ?? {}, resources.en),
  ]),
) as Readonly<Record<CustomerLocale, number>>;

export { isBeta, isOffered } from './completeness.js';

/** {@link createBaseI18n} with the server's catalogs; a missing key reads in English. */
export function createI18n(options: CreateI18nOptions = {}) {
  return createBaseI18n({ resources: serverResources, ...options });
}
