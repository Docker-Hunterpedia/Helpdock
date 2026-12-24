import {
  COUNTRY_CODES,
  type CustomFieldDef,
  type CustomFieldTarget,
  countryName,
  optionCodeOf,
} from '@helpdock/schemas';

/**
 * What a list of choices is made of (M23-03, M23-04): the countries and the
 * options of a choice field, as one searchable shape.
 */

/** A choice field with more options than this is searched rather than scrolled. */
export const SEARCHABLE_OPTIONS_FROM = 11;

export interface Choice {
  readonly value: string;
  readonly label: string;
  /** Drawn at the end of the row: a country's code or an option's. */
  readonly code: string | null;
  /** Lower case; everything a search for this choice may type. */
  readonly terms: readonly string[];
}

const choiceOf = (
  value: string,
  label: string,
  code: string | null,
  also: readonly string[] = [],
): Choice => ({
  value,
  label,
  code,
  terms: [label, ...(code === null ? [] : [code]), ...also].map((term) => term.toLowerCase()),
});

export const optionChoices = (def: Pick<CustomFieldDef, 'options' | 'optionCodes'>): Choice[] =>
  def.options.map((option) =>
    choiceOf(option, option, optionCodeOf(def.optionCodes, option) ?? null),
  );

const countries = new Map<string, readonly Choice[]>();

/** Every country in the reader's language, found by either language's name or the code. */
export const countryChoices = (locale: 'en' | 'ar'): readonly Choice[] => {
  let choices = countries.get(locale);
  if (choices === undefined) {
    const other = locale === 'ar' ? 'en' : 'ar';
    const collator = new Intl.Collator(locale);
    choices = COUNTRY_CODES.map((code) =>
      choiceOf(code, countryName(code, locale), code, [countryName(code, other)]),
    ).sort((a, b) => collator.compare(a.label, b.label));
    countries.set(locale, choices);
  }

  return choices;
};

export const filterChoices = (choices: readonly Choice[], query: string): Choice[] => {
  const needle = query.trim().toLowerCase();

  return needle === ''
    ? [...choices]
    : choices.filter((choice) => choice.terms.some((term) => term.includes(needle)));
};

/** Whether this field's control is the searchable one. */
export const isSearchableChoice = (def: Pick<CustomFieldDef, 'type' | 'options'>): boolean =>
  def.type === 'country' ||
  ((def.type === 'select' || def.type === 'multi_select') &&
    def.options.length >= SEARCHABLE_OPTIONS_FROM);

/** A stored value in the reader's words; `null` when there is none. */
export const customValueText = (
  def: Pick<CustomFieldDef, 'type'>,
  value: unknown,
  locale: 'en' | 'ar',
): string | null => {
  if (Array.isArray(value)) {
    return value.length === 0 ? null : value.join(locale === 'ar' ? '، ' : ', ');
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }
  const text = String(value);
  if (text === '') {
    return null;
  }

  return def.type === 'country' ? countryName(text, locale) : text;
};

/** Who is shown a field marked "Admins only" (the api decides the same way). */
export const seesHiddenFields = (role: string): boolean =>
  role === 'admin' || role === 'teamLeader';

/** A target's definitions this reader may see, in the order Settings holds them. */
export const fieldsFor = (
  defs: readonly CustomFieldDef[],
  target: CustomFieldTarget,
  seesHidden: boolean,
): CustomFieldDef[] =>
  defs
    .filter((def) => def.target === target && (seesHidden || def.agentVisible))
    .sort((a, b) => a.sortOrder - b.sortOrder);
