/**
 * The checks that make an outside translation safe to merge (ADR 0048, M17-02).
 * Every `packages/i18n/locales/<locale>/` folder except `en` is compared with
 * `en`. The messages are read by translators, so each one names the file, the
 * key and what to change.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_LOCALE = 'en';

/** Locales that may not miss a key. Every other one falls back to English key by key. */
const STRICT_LOCALES: readonly string[] = ['ar'];

/** Only the widget has a fixed, narrow layout, so only its strings have a length budget. */
const BUDGETED_NAMESPACE = 'widget';

export const PLURAL_PATTERN = /_(zero|one|two|few|many|other)$/;

const PLACEHOLDER = /\{\{[^{}]*\}\}/g;
const TAG = /<[^<>]*>/g;
/** C0 and C1 controls and the two Unicode line separators. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: finding them is the point.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
/**
 * Embeddings, overrides and isolates, which can reorder the text around them.
 * The plain direction marks (U+200E, U+200F, U+061C) stay allowed: the Arabic
 * catalogs need them, and Persian needs the zero-width non-joiner.
 */
const BIDI_CONTROL = /[\u202a-\u202e\u2066-\u2069]/g;
/** A web or email address, with or without `https://`. */
const ADDRESS =
  /(?:https?:\/\/|www\.)[^\s<>"'،؛]+|[\w.+-]*@?[a-z0-9-]+\.[a-z]{2,}(?:\/[^\s<>"'،؛]*)?/gi;
const INVISIBLE = /[\u061c\u200b-\u200f\u2060\ufeff]/g;

export interface Catalog {
  entries: Map<string, string>;
  /** Keys whose value is neither a string nor an object. */
  invalid: string[];
}

export function flattenCatalog(value: unknown): Catalog {
  const entries = new Map<string, string>();
  const invalid: string[] = [];
  const walk = (node: object, prefix: string): void => {
    for (const [key, child] of Object.entries(node)) {
      const dotted = prefix ? `${prefix}.${key}` : key;
      if (typeof child === 'string') entries.set(dotted, child);
      else if (isObject(child)) walk(child, dotted);
      else invalid.push(dotted);
    }
  };

  if (isObject(value)) walk(value, '');
  else invalid.push('(the whole file)');

  return { entries, invalid };
}

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const baseKey = (key: string): string => key.replace(PLURAL_PATTERN, '');

/** English has two forms, so a key that merely ends in `_other` is not a set. */
const isPluralSet = (english: ReadonlyMap<string, string>, base: string): boolean =>
  english.has(`${base}_one`) && english.has(`${base}_other`);

/** Whether `key` is one form of a plural set that English has. */
const isPluralOf = (english: ReadonlyMap<string, string>, key: string): boolean =>
  PLURAL_PATTERN.test(key) && isPluralSet(english, baseKey(key));

/** The keys English has, counting a plural set once. */
const logicalKeys = (english: ReadonlyMap<string, string>, keys: Iterable<string>): Set<string> =>
  new Set([...keys].map((key) => (isPluralOf(english, key) ? baseKey(key) : key)));

const matches = (text: string, pattern: RegExp): string[] => text.match(pattern) ?? [];

/** The values of `found` that appear more often than in `allowed`. */
function surplus(found: string[], allowed: string[]): string[] {
  const left = [...allowed];
  return found.filter((value) => {
    const index = left.indexOf(value);
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

/** Without the punctuation of the sentence around them. */
const addressesIn = (text: string): string[] =>
  matches(text, ADDRESS).map((address) => address.replace(/[.,;:!?)\]]+$/, ''));

const codePoint = (character: string): string =>
  `U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

const isCount = (placeholder: string): boolean => /^\{\{-?\s*count\s*[,}]/.test(placeholder);

/**
 * A plural form other than `_other` may spell the number out ("شخصان", "one
 * other brand"), so `{{count}}` is optional there; a `_zero` form may leave out
 * any placeholder. Everywhere else the placeholders are exactly English's,
 * format included.
 */
function placeholderProblems(
  english: ReadonlyMap<string, string>,
  key: string,
  source: string,
  text: string,
): string[] {
  const found = matches(text, PLACEHOLDER);
  const expected = matches(source, PLACEHOLDER);
  const plural = isPluralOf(english, key);
  const compared = (all: string[]): string[] =>
    plural ? all.filter((placeholder) => !isCount(placeholder)) : all;

  // A `_zero` form says "nothing", which may leave out what the others name.
  const missing =
    plural && key.endsWith('_zero') ? [] : surplus(compared(expected), compared(found));
  const extra = surplus(compared(found), compared(expected));

  if (plural) {
    const other = english.get(`${baseKey(key)}_other`) ?? '';
    const counts = [...matches(source, PLACEHOLDER), ...matches(other, PLACEHOLDER)].filter(
      isCount,
    );
    extra.push(
      ...found.filter((placeholder) => isCount(placeholder) && !counts.includes(placeholder)),
    );
    if (key.endsWith('_other') && counts.length > 0 && !found.some(isCount)) {
      missing.push(counts[0] ?? '{{count}}');
    }
  }

  return [
    ...missing.map((placeholder) => `add ${placeholder}, copied exactly from the English text`),
    ...extra.map(
      (placeholder) => `remove ${placeholder}, or copy it exactly from the English text`,
    ),
  ];
}

/** Catalog strings are text. Anything English itself uses in the same key is allowed. */
function unsafeTextProblems(source: string, text: string): string[] {
  const problems: string[] = [];

  const tags = surplus(matches(text, TAG), matches(source, TAG));
  for (const tag of tags) {
    problems.push(`remove the markup ${tag}; only the tags in the English text may be used`);
  }
  if (tags.length === 0) {
    for (const bracket of ['<', '>']) {
      if (text.split(bracket).length > source.split(bracket).length) {
        problems.push(`remove the extra "${bracket}"; translations are plain text, not markup`);
      }
    }
  }
  for (const [name, pattern] of [
    ['javascript:', /javascript:/gi],
    // i18next would replace `$t(key)` with another catalog string.
    ['$t(', /\$t\(/g],
  ] as const) {
    if (matches(text, pattern).length > matches(source, pattern).length) {
      problems.push(`remove "${name}"`);
    }
  }

  // These strings reach customers by email: a translation may not send them elsewhere.
  // The sample address of a form field (`you@example.com`) may be translated.
  const hasSampleEmail = /@example\./i.test(source);
  for (const address of surplus(addressesIn(text), addressesIn(source))) {
    if (hasSampleEmail && address.includes('@') && !address.includes('/')) continue;
    problems.push(`remove "${address}"; only addresses in the English text may be used`);
  }

  const hidden = [...matches(text, CONTROL), ...matches(text, BIDI_CONTROL)];
  for (const character of new Set(hidden.filter((found) => !source.includes(found)))) {
    problems.push(
      character === '\n'
        ? 'remove the line break; the English text is one line'
        : `remove the invisible control character ${codePoint(character)}`,
    );
  }

  return problems;
}

const visibleLength = (text: string): number =>
  [...text.replace(PLACEHOLDER, '').replace(INVISIBLE, '').normalize('NFC')].length;

/**
 * Half as long again as English, plus 20 characters. Short strings grow the
 * most: the widest French one is 26 characters against 7, and the widest longer
 * one is 59 against 33. Placeholders are not counted.
 */
export const widgetBudget = (source: string): number => Math.ceil(visibleLength(source) * 1.5) + 20;

export interface FileInput {
  locale: string;
  namespace: string;
  english: ReadonlyMap<string, string>;
  translation: ReadonlyMap<string, string>;
}

/** What is wrong with one translated file, one `key: what to change` line each. */
export function checkCatalogFile({ locale, namespace, english, translation }: FileInput): string[] {
  const forms: readonly string[] = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const problems: string[] = [];
  const report = (key: string, problem: string) => problems.push(`${key}: ${problem}`);

  for (const [key, text] of translation) {
    const plural = isPluralOf(english, key);
    const source = english.get(key) ?? (plural ? english.get(`${baseKey(key)}_other`) : undefined);
    if (source === undefined) {
      report(
        key,
        isPluralSet(english, key)
          ? `English counts with this key; write ${forms.map((form) => `${key}_${form}`).join(', ')}`
          : 'remove this key; English does not have it',
      );
      continue;
    }
    if (plural && !forms.includes(key.slice(baseKey(key).length + 1))) {
      report(key, `remove this key; "${locale}" only has the plural forms ${forms.join(', ')}`);
      continue;
    }
    if (text.trim() === '') {
      report(key, 'translate this text, or remove the key so that English is shown');
      continue;
    }
    for (const problem of [
      ...placeholderProblems(english, key, source, text),
      ...unsafeTextProblems(source, text),
    ]) {
      report(key, problem);
    }
    if (namespace === BUDGETED_NAMESPACE && visibleLength(text) > widgetBudget(source)) {
      report(
        key,
        `shorten to ${widgetBudget(source)} characters or fewer (now ${visibleLength(text)}); the chat widget is narrow`,
      );
    }
  }

  const translated = logicalKeys(english, translation.keys());
  for (const base of translated) {
    if (!isPluralSet(english, base)) continue;
    for (const form of forms) {
      if (!translation.has(`${base}_${form}`)) {
        report(`${base}_${form}`, `add this plural form; "${locale}" needs ${forms.join(', ')}`);
      }
    }
  }
  if (STRICT_LOCALES.includes(locale)) {
    for (const key of logicalKeys(english, english.keys())) {
      if (!translated.has(key)) report(key, `add this key; "${locale}" must be complete`);
    }
  }

  return problems;
}

export interface LocaleCompleteness {
  locale: string;
  translated: number;
  total: number;
  /** Only the namespaces that have a file. */
  namespaces: Array<{ namespace: string; translated: number; total: number }>;
}

export interface CatalogReport {
  problems: string[];
  completeness: LocaleCompleteness[];
}

function readCatalog(path: string): Catalog | string {
  try {
    return flattenCatalog(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    return `not valid JSON; check the commas and quotes (${(error as Error).message})`;
  }
}

function isLocaleFolder(name: string): boolean {
  try {
    return (
      Intl.getCanonicalLocales(name)[0] === name &&
      Intl.PluralRules.supportedLocalesOf(name).length > 0
    );
  } catch {
    return false;
  }
}

export function checkCatalogs(localesDir: string): CatalogReport {
  const problems: string[] = [];
  const namespaceOf = (file: string): string => file.replace(/\.json$/, '');
  const english = new Map<string, Map<string, string>>();
  for (const file of readdirSync(resolve(localesDir, SOURCE_LOCALE)).sort()) {
    const catalog = readCatalog(resolve(localesDir, SOURCE_LOCALE, file));
    if (typeof catalog === 'string') problems.push(`${SOURCE_LOCALE}/${file}: ${catalog}`);
    else english.set(namespaceOf(file), catalog.entries);
  }

  const completeness: LocaleCompleteness[] = [];
  const locales = readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== SOURCE_LOCALE)
    .map((entry) => entry.name)
    .sort();

  for (const locale of locales) {
    if (!isLocaleFolder(locale)) {
      problems.push(`${locale}/: rename this folder to a language code such as "de" or "pt-BR"`);
      continue;
    }
    const files = readdirSync(resolve(localesDir, locale)).sort();
    const progress: LocaleCompleteness = { locale, translated: 0, total: 0, namespaces: [] };

    for (const file of files) {
      if (!(file.endsWith('.json') && english.has(namespaceOf(file)))) {
        problems.push(`${locale}/${file}: remove this file; there is no en/${file}`);
      }
    }

    for (const [namespace, source] of english) {
      const name = `${locale}/${namespace}.json`;
      const total = logicalKeys(source, source.keys()).size;
      progress.total += total;
      if (!files.includes(`${namespace}.json`)) {
        if (STRICT_LOCALES.includes(locale)) {
          problems.push(`${name}: add this file; "${locale}" must be complete`);
        }
        continue;
      }
      const catalog = readCatalog(resolve(localesDir, locale, `${namespace}.json`));
      if (typeof catalog === 'string') {
        problems.push(`${name}: ${catalog}`);
        continue;
      }
      problems.push(
        ...catalog.invalid.map((key) => `${name}: ${key}: only text and nested groups are allowed`),
        ...checkCatalogFile({
          locale,
          namespace,
          english: source,
          translation: catalog.entries,
        }).map((problem) => `${name}: ${problem}`),
      );
      const known = logicalKeys(source, source.keys());
      const translated = [...logicalKeys(source, catalog.entries.keys())].filter((key) =>
        known.has(key),
      ).length;
      progress.translated += translated;
      progress.namespaces.push({ namespace, translated, total });
    }
    completeness.push(progress);
  }

  return { problems, completeness };
}

/** Rounded down, so 100 % means that nothing is missing. */
const percent = (translated: number, total: number): string =>
  `${total === 0 ? 100 : Math.floor((translated / total) * 100)} %`;

export function formatCompleteness({
  locale,
  translated,
  total,
  namespaces,
}: LocaleCompleteness): string {
  const files = namespaces
    .map((file) => `${file.namespace} ${percent(file.translated, file.total)}`)
    .join(', ');
  return `${locale}: ${percent(translated, total)} of all strings (${translated}/${total}). Files: ${files || 'none'}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const localesDir = resolve(import.meta.dirname, '../packages/i18n/locales');
  const { problems, completeness } = checkCatalogs(localesDir);
  for (const locale of completeness) {
    console.log(formatCompleteness(locale));
  }
  if (problems.length > 0) {
    console.error(`\n${problems.length} problem(s) in packages/i18n/locales:`);
    for (const problem of problems) {
      console.error(`  ${problem}`);
    }
    process.exitCode = 1;
  }
}
