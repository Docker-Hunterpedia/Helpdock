import ar from '@helpdock/i18n/locales/ar/widget.json';
import en from '@helpdock/i18n/locales/en/widget.json';
import { dir, negotiateLocale } from '@helpdock/i18n/registry';
import type { WidgetLocale } from '../transport/types.js';
import { type Catalog, createTranslator, type Translate } from './translator.js';

/** Bundled: first paint in either language needs no second request. */
const BUNDLED: Partial<Record<WidgetLocale, Catalog>> = { en, ar };

/**
 * Every other language with a `widget.json` is a lazy chunk of its own
 * (ADR 0047). The glob finds them, so a new catalog file needs no edit here.
 */
const LAZY = import.meta.glob<Catalog>(
  [
    '../../../../packages/i18n/locales/*/widget.json',
    '!../../../../packages/i18n/locales/{en,ar}/widget.json',
  ],
  { import: 'default' },
);

const lazyCatalog = (locale: WidgetLocale) =>
  Object.entries(LAZY).find(([path]) => path.endsWith(`/${locale}/widget.json`))?.[1];

/** The words at hand without a request: the language's own, else English. */
export function translatorFor(locale: WidgetLocale): Translate {
  const catalog = BUNDLED[locale];
  return catalog ? createTranslator(catalog, locale) : createTranslator(en, 'en');
}

/**
 * The words for a language, fetching its chunk when it has one. A chunk that
 * cannot be fetched leaves the widget in English rather than closed.
 */
export async function loadTranslator(locale: WidgetLocale): Promise<Translate> {
  const load = lazyCatalog(locale);
  if (!load) {
    return translatorFor(locale);
  }
  try {
    return createTranslator(await load(), locale, { catalog: en, locale: 'en' });
  } catch {
    return translatorFor(locale);
  }
}

export function direction(locale: WidgetLocale): 'ltr' | 'rtl' {
  return dir(locale);
}

/** The config request's `locales` is cut to this many. */
const MAX_CANDIDATES = 5;

/** The registry's languages the visitor asks for, best first, without repeats. */
export function localeCandidates(tags: readonly (string | null | undefined)[]): WidgetLocale[] {
  const found = tags.flatMap((tag) => (tag ? (negotiateLocale(tag) ?? []) : []));
  return [...new Set(found)].slice(0, MAX_CANDIDATES);
}

/** The page's language when it is bundled, otherwise the fallback. */
export function pickLocale(
  requested: string | null | undefined,
  fallback: WidgetLocale,
): WidgetLocale {
  const language = (requested ?? '').toLowerCase().split(/[-_]/)[0];
  return language === 'en' || language === 'ar' ? language : fallback;
}
