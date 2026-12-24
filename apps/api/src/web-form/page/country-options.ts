import { COUNTRY_CODES, countryName, type HcLocale } from '@helpdock/schemas';

export interface CountryOption {
  readonly code: string;
  readonly name: string;
}

const lists = new Map<HcLocale, readonly CountryOption[]>();

/**
 * Every country as the hosted form and the portal offer it (M23-03): named and
 * sorted in the page's language. Built once per language, since the list is the
 * same for everybody.
 */
export const countryOptions = (locale: HcLocale): readonly CountryOption[] => {
  let list = lists.get(locale);
  if (list === undefined) {
    const collator = new Intl.Collator(locale);
    list = COUNTRY_CODES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) =>
      collator.compare(a.name, b.name),
    );
    lists.set(locale, list);
  }

  return list;
};
