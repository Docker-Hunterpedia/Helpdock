import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createI18n } from './index.js';
import { NAMESPACES, SUPPORTED_LNGS } from './resources.js';

const localesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../locales');

/**
 * `zero`, `two`, `few` and `many` only exist in some languages; i18next asks
 * `Intl.PluralRules` which of them a locale uses.
 */
const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const PLURAL_PATTERN = new RegExp(`_(${PLURAL_SUFFIXES.join('|')})$`);

const ENGLISH_PLURAL_FORMS = ['one', 'other'];
const ARABIC_PLURAL_FORMS = [...PLURAL_SUFFIXES];
const INVARIANT_PRODUCT_NAMES = new Set([
  'Zoho Desk',
  'Help Scout',
  'Google Workspace (OIDC)',
  'Microsoft Entra ID (OIDC)',
]);

type Catalog = Record<string, unknown>;

function flatten(value: Catalog, prefix = ''): Map<string, string> {
  const flat = new Map<string, string>();

  for (const [key, child] of Object.entries(value)) {
    const dotted = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'string') {
      flat.set(dotted, child);
    } else if (child && typeof child === 'object') {
      for (const [nested, text] of flatten(child as Catalog, dotted)) {
        flat.set(nested, text);
      }
    } else {
      throw new Error(`${dotted} is neither a string nor an object`);
    }
  }

  return flat;
}

async function readCatalog(locale: string, namespace: string): Promise<Map<string, string>> {
  const file = path.join(localesDir, locale, `${namespace}.json`);

  return flatten(JSON.parse(await readFile(file, 'utf8')) as Catalog);
}

/** The base key of a plural set: `peopleCount_other` and `peopleCount` alike. */
const baseKey = (key: string): string => key.replace(PLURAL_PATTERN, '');
const isPlural = (key: string): boolean => PLURAL_PATTERN.test(key);

const formsFor = (keys: Iterable<string>, base: string): string[] =>
  [...keys]
    .filter((key) => isPlural(key) && baseKey(key) === base)
    .map((key) => key.slice(base.length + 1))
    .sort();

const catalogs = new Map<string, Map<string, string>>();
for (const locale of SUPPORTED_LNGS) {
  for (const namespace of NAMESPACES) {
    catalogs.set(`${locale}/${namespace}`, await readCatalog(locale, namespace));
  }
}

const keysOf = (locale: string, namespace: string): Map<string, string> => {
  const catalog = catalogs.get(`${locale}/${namespace}`);
  if (!catalog) {
    throw new Error(`no catalog for ${locale}/${namespace}`);
  }

  return catalog;
};

describe('catalog files', () => {
  it.each(SUPPORTED_LNGS)('%s has exactly the declared namespaces', async (locale) => {
    const files = (await readdir(path.join(localesDir, locale))).sort();

    expect(files).toEqual([...NAMESPACES].map((namespace) => `${namespace}.json`).sort());
  });
});

describe.each(NAMESPACES)('%s namespace', (namespace) => {
  const en = keysOf('en', namespace);
  const ar = keysOf('ar', namespace);

  const baseKeys = (catalog: Map<string, string>): string[] =>
    [...new Set([...catalog.keys()].map(baseKey))].sort();

  it('has the same keys in en and ar', () => {
    expect(baseKeys(ar)).toEqual(baseKeys(en));
  });

  it.each(SUPPORTED_LNGS)('has no empty string in %s', (locale) => {
    const empty = [...keysOf(locale, namespace)]
      .filter(([, text]) => text.trim() === '')
      .map(([key]) => key);

    expect(empty).toEqual([]);
  });

  /**
   * `count` is excluded: a plural form may spell the number out — Arabic's
   * dual is "شخصان", English's is "one other brand" — and then the placeholder
   * is correctly absent. The `_other` form is checked for it below.
   */
  it('keeps the same interpolation placeholders in both languages', () => {
    const placeholders = (text: string): string[] =>
      [...text.matchAll(/\{\{(\w+)\}\}/g)]
        .map(([, name = '']) => name)
        .filter((name) => name !== 'count')
        .sort();

    for (const [key, english] of en) {
      const arabic = ar.get(key) ?? ar.get(`${baseKey(key)}_other`);
      if (!arabic) {
        continue;
      }

      expect(placeholders(arabic), `${namespace}:${key}`).toEqual(placeholders(english));
    }
  });

  it('interpolates the count in the catch-all plural form of both languages', () => {
    for (const base of new Set([...en.keys(), ...ar.keys()].filter(isPlural).map(baseKey))) {
      // `{{count, number(...)}}` is the same placeholder with a number format.
      expect(en.get(`${base}_other`), `en ${namespace}:${base}`).toMatch(/\{\{count[,}]/);
      expect(ar.get(`${base}_other`), `ar ${namespace}:${base}`).toMatch(/\{\{count[,}]/);
    }
  });

  it('gives English both plural forms', () => {
    for (const base of new Set([...en.keys()].filter(isPlural).map(baseKey))) {
      expect(formsFor(en.keys(), base), `${namespace}:${base}`).toEqual(ENGLISH_PLURAL_FORMS);
    }
  });

  it('gives Arabic all six plural forms for every plural key', () => {
    const pluralBases = new Set([...en.keys(), ...ar.keys()].filter(isPlural).map(baseKey));

    for (const base of pluralBases) {
      expect(formsFor(ar.keys(), base), `${namespace}:${base}`).toEqual(
        [...ARABIC_PLURAL_FORMS].sort(),
      );
    }
  });
});

// #343: the call sites pass only `count`, so any other placeholder would print raw.
it.each(SUPPORTED_LNGS)('interpolates nothing but count in the %s sign-in wait', (locale) => {
  const catalog = keysOf(locale, 'auth');
  for (const form of formsFor(catalog.keys(), 'signIn.rateLimited')) {
    const text = catalog.get(`signIn.rateLimited_${form}`) ?? '';
    const names = [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
    expect(
      names.filter((name) => name !== 'count'),
      `${locale} rateLimited_${form}`,
    ).toEqual([]);
  }
});

describe('the catalogs as a whole', () => {
  it('carries at least one plural key, so the rules above are exercised', () => {
    const plurals = [...catalogs.values()].flatMap((catalog) =>
      [...catalog.keys()].filter(isPlural),
    );

    expect(plurals.length).toBeGreaterThan(0);
  });

  /**
   * The reference screens were drawn with a placeholder brand before the sample
   * brand became Helpdock. A catalog string is shipped copy, so a leftover
   * placeholder would reach an installer's screen.
   */
  it('carries no leftover placeholder brand', () => {
    const offenders: string[] = [];

    for (const [catalogName, catalog] of catalogs) {
      for (const [key, text] of catalog) {
        if (/swapforless|SFL-/i.test(text)) {
          offenders.push(`${catalogName}:${key}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('never leaves an English string in the Arabic catalogs', () => {
    const untranslated: string[] = [];

    for (const namespace of NAMESPACES) {
      const en = keysOf('en', namespace);
      for (const [key, arabic] of keysOf('ar', namespace)) {
        const english = en.get(key);
        // Brand names, product names and technical placeholders are the same in
        // both languages, so only Latin-script prose counts as untranslated.
        if (
          english &&
          english === arabic &&
          !INVARIANT_PRODUCT_NAMES.has(english) &&
          /[a-z]{4,}\s+[a-z]{4,}/i.test(english)
        ) {
          untranslated.push(`${namespace}:${key}`);
        }
      }
    }

    expect(untranslated).toEqual([]);
  });
});

// #361: a count in the status-state dialog reads "1,284" in both languages, in Latin digits.
it.each([
  ['en', 'Close 1,284 tickets?'],
  ['ar', 'إغلاق 1,284 تذكرة؟'],
] as const)('groups the digits of a large count in the %s status-state title', (lng, expected) => {
  const instance = createI18n({ lng });
  expect(instance.t('ticketing:statuses.confirm.stateChange.title', { count: 1284 })).toBe(
    expected,
  );
});

/**
 * ADR 0047 §5: a locale outside SUPPORTED_LNGS may be partial and fall back
 * key by key to English, but what it does carry must be safe to ship.
 */
const PARTIAL_LOCALES = (await readdir(localesDir)).filter(
  (locale) => !(SUPPORTED_LNGS as readonly string[]).includes(locale),
);

describe.each(PARTIAL_LOCALES)('the partial %s catalogs', (locale) => {
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;

  it.each(NAMESPACES)(
    '%s only carries English keys, with their placeholders',
    async (namespace) => {
      const file = path.join(localesDir, locale, `${namespace}.json`);
      const present = await readFile(file, 'utf8').then(
        (text) => flatten(JSON.parse(text) as Catalog),
        () => new Map<string, string>(),
      );
      const en = keysOf('en', namespace);
      const placeholders = (text: string): string[] =>
        [...text.matchAll(/\{\{([\w.]+)[,}]/g)]
          .map(([, name = '']) => name)
          .filter((name) => name !== 'count')
          .sort();

      for (const [key, text] of present) {
        const base = baseKey(key);
        const english = en.get(key) ?? en.get(`${base}_other`);
        expect(english, `${locale} ${namespace}:${key} is not an English key`).toBeDefined();
        expect(text.trim(), `${locale} ${namespace}:${key}`).not.toBe('');
        expect(placeholders(text), `${locale} ${namespace}:${key}`).toEqual(
          placeholders(english ?? ''),
        );
        if (isPlural(key)) {
          expect(formsFor(present.keys(), base), `${locale} ${namespace}:${base}`).toEqual(
            [...forms].sort(),
          );
          expect(present.get(`${base}_other`), `${locale} ${namespace}:${base}`).toMatch(
            /\{\{count[,}]/,
          );
        }
      }
    },
  );
});

describe('the customer portal copy (M21-02)', () => {
  it.each([
    ['hcSite', 'portal'],
    ['email', 'portalSignIn'],
  ])('has a real Arabic sentence for every key of %s.%s', async (namespace, section) => {
    const english = [...(await readCatalog('en', namespace))].filter(([key]) =>
      key.startsWith(`${section}.`),
    );
    const arabic = await readCatalog('ar', namespace);

    expect(english.length).toBeGreaterThan(0);
    for (const [key, text] of english) {
      const translated = arabic.get(key) ?? '';
      // Not empty, not bare punctuation, and carrying every placeholder the English has.
      expect(translated.replace(/[\s.،:؟?!]/g, ''), key).not.toBe('');
      for (const [placeholder] of text.matchAll(/\{\{\w+\}\}/g)) {
        expect(translated, key).toContain(placeholder);
      }
    }
  });
});
