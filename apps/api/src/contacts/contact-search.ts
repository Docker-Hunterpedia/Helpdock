import { contacts, customFieldDefs, type DbTransaction } from '@helpdock/db';
import { type CustomFieldType, findCountryCodes, optionCodeOf } from '@helpdock/schemas';
import { asc, eq, type SQL, sql } from 'drizzle-orm';

/**
 * Contact search over custom field values (M23-01).
 *
 * The brand's definitions decide what is looked at, never the stored object: a
 * cast of the whole `custom` jsonb to text would match keys, values of deleted
 * fields and values hidden from the reader. The term is first resolved in the
 * process to what each field could store (option texts for a code, country
 * codes for a name), so the statement only compares.
 *
 * Every value from the request reaches SQL as a bound parameter. Text is matched
 * with the same escaped `ILIKE` pattern as the name; there is no index for it,
 * for the reason `tickets/field-filters.ts` gives.
 */

export interface SearchableField {
  readonly key: string;
  readonly type: CustomFieldType;
  readonly options: readonly string[];
  readonly optionCodes: Readonly<Record<string, string>>;
  readonly agentVisible: boolean;
}

/** What one field has to hold to match. */
export type FieldMatcher =
  /** A stored text or number containing the term. */
  | { readonly key: string; readonly kind: 'text'; readonly term: string }
  /** A stored value, or for `anyOf` one of its choices, among these. */
  | {
      readonly key: string;
      readonly kind: 'equals' | 'anyOf';
      readonly values: readonly string[];
    };

const contains = (text: string, term: string): boolean => text.toLowerCase().includes(term);

/**
 * The matchers of a search, in the order of the fields. Dates, checkboxes and
 * people are not searched, and a field whose options or countries the term
 * cannot mean is left out of the query altogether.
 */
export const planCustomSearch = (
  fields: readonly SearchableField[],
  term: string,
  { seesHidden }: { readonly seesHidden: boolean },
): FieldMatcher[] => {
  const needle = term.toLowerCase();
  let countries: string[] | undefined;

  return fields.flatMap((field): FieldMatcher[] => {
    const { key, type } = field;
    if (!(seesHidden || field.agentVisible)) {
      return [];
    }

    switch (type) {
      case 'text':
      case 'long_text':
      case 'number':
      case 'email':
      case 'link':
        return [{ key, kind: 'text', term: needle }];
      case 'select':
      case 'multi_select': {
        const values = field.options.filter(
          (option) =>
            contains(option, needle) ||
            contains(optionCodeOf(field.optionCodes, option) ?? '', needle),
        );

        return values.length === 0
          ? []
          : [{ key, kind: type === 'select' ? 'equals' : 'anyOf', values }];
      }
      case 'country': {
        countries ??= findCountryCodes(term);

        return countries.length === 0 ? [] : [{ key, kind: 'equals', values: countries }];
      }
      // Dates, checkboxes and people are not searched.
      default:
        return [];
    }
  });
};

/** One `OR` operand per matcher. `pattern` is the search's escaped `ILIKE` pattern. */
export const customSearchClauses = (matchers: readonly FieldMatcher[], pattern: string): SQL[] =>
  matchers.map((matcher) => {
    const key = sql`${matcher.key}::text`;
    if (matcher.kind === 'text') {
      return sql`${contacts.custom} ->> ${key} ILIKE ${pattern} ESCAPE '\\'`;
    }

    const values = sql`${JSON.stringify(matcher.values)}::jsonb`;

    return matcher.kind === 'equals'
      ? sql`jsonb_exists(${values}, ${contacts.custom} ->> ${key})`
      : sql`jsonb_exists_any(${contacts.custom} -> ${key}, array(SELECT jsonb_array_elements_text(${values})))`;
  });

/** The stored value a matcher found, or `undefined`. */
const found = (matcher: FieldMatcher, value: unknown): string | undefined => {
  if (matcher.kind === 'anyOf') {
    const choices: unknown[] = Array.isArray(value) ? value : [];

    return matcher.values.find((option) => choices.includes(option));
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const text = String(value);
  const matches =
    matcher.kind === 'text' ? contains(text, matcher.term) : matcher.values.includes(text);

  return matches ? text : undefined;
};

/** The first field, in the editor's order, whose value the search matched. */
export const matchedCustomField = (
  matchers: readonly FieldMatcher[],
  custom: Readonly<Record<string, unknown>>,
): { key: string; value: string } | null => {
  for (const matcher of matchers) {
    const value = Object.hasOwn(custom, matcher.key)
      ? found(matcher, custom[matcher.key])
      : undefined;
    if (value !== undefined) {
      return { key: matcher.key, value };
    }
  }

  return null;
};

/** The brand's contact fields, as the search needs them. Brand-scoped by row-level security. */
export const readSearchableFields = (tx: DbTransaction): Promise<SearchableField[]> =>
  tx
    .select({
      key: customFieldDefs.key,
      type: customFieldDefs.type,
      options: customFieldDefs.options,
      optionCodes: customFieldDefs.optionCodes,
      agentVisible: customFieldDefs.agentVisible,
    })
    .from(customFieldDefs)
    .where(eq(customFieldDefs.target, 'contact'))
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.key));
