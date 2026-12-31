/**
 * A translator over the `widget` namespace of `@helpdock/i18n`, reading the
 * same i18next JSON catalogs with the same rules: nested keys, `{{name}}`
 * interpolation, and plural keys suffixed `_one`, `_other`, … chosen by
 * `Intl.PluralRules` from `count`. It is not i18next itself because i18next
 * alone would spend a third of the widget's 40 KB budget (ADR 0012).
 */
export type Catalog = { readonly [key: string]: string | Catalog };
export type Vars = Readonly<Record<string, string | number>>;

export interface Translate {
  (key: string, vars?: Vars): string;
  /** The language the words for `key` are in: the fallback's when this one lacks it. */
  localeOf(key: string): string;
}

export interface Words {
  readonly catalog: Catalog;
  readonly locale: string;
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;

function lookup(catalog: Catalog, key: string): string | Catalog | undefined {
  let node: string | Catalog | undefined = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') {
      return undefined;
    }
    node = node[part];
  }
  return node;
}

/**
 * With a `fallback`, a key the catalog lacks is read from it, plural forms
 * included: the missing form is taken from the fallback by the fallback's own
 * plural rules, as i18next's `fallbackLng` does.
 */
export function createTranslator(catalog: Catalog, locale: string, fallback?: Words): Translate {
  const source = (words: Words, orOther: boolean) => {
    const plurals = new Intl.PluralRules(words.locale);

    return (key: string, count: string | number | undefined) => {
      const text =
        (typeof count === 'number'
          ? (lookup(words.catalog, `${key}_${plurals.select(count)}`) ??
            (orOther ? lookup(words.catalog, `${key}_other`) : undefined))
          : undefined) ?? lookup(words.catalog, key);

      return typeof text === 'string' ? { text, locale: words.locale } : undefined;
    };
  };
  const own = source({ catalog, locale }, fallback === undefined);
  const spare = fallback === undefined ? undefined : source(fallback, true);
  const find = (key: string, count?: string | number) => own(key, count) ?? spare?.(key, count);

  const translate = (key: string, vars: Vars = {}): string => {
    const found = find(key, vars.count);
    if (found === undefined) {
      // A missing key is a bug the catalog test should have caught; showing the
      // key keeps the widget usable and makes the gap obvious.
      return key;
    }

    return found.text.replace(PLACEHOLDER, (match, name: string) =>
      name in vars ? String(vars[name]) : match,
    );
  };

  return Object.assign(translate, {
    localeOf: (key: string) => find(key)?.locale ?? locale,
  });
}
