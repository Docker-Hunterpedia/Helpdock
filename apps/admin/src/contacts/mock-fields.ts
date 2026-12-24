import {
  type CustomFieldDef,
  type CustomFieldTarget,
  findCountryCodes,
  optionCodeOf,
} from '@helpdock/schemas';
import {
  MOCK_CONTACT_FIELDS_STORAGE,
  type MockRenameListener,
} from '../ticketing/mock-contact-fields.js';

/** What the contact fixture reads of the ticketing one, which owns the definitions. */
export interface MockContactFields {
  customFields(
    brandId: string,
    target?: CustomFieldTarget,
  ): Promise<{ readonly fields: readonly CustomFieldDef[] }>;
  onOptionsRenamed?(listener: MockRenameListener): void;
}

/** The text of a stored value that holds `term`, as the api's search matches it (M23-01). */
const matchedText = (def: CustomFieldDef, value: unknown, term: string): string | null => {
  const holds = (text: string): boolean => text.toLowerCase().includes(term);
  switch (def.type) {
    case 'text':
    case 'long_text':
    case 'number':
    case 'email':
    case 'link':
      return (typeof value === 'string' || typeof value === 'number') && holds(String(value))
        ? String(value)
        : null;
    case 'select':
    case 'multi_select': {
      const chosen = (Array.isArray(value) ? value : [value]).find(
        (option) =>
          typeof option === 'string' &&
          (holds(option) || holds(optionCodeOf(def.optionCodes, option) ?? '')),
      );

      return typeof chosen === 'string' ? chosen : null;
    }
    case 'country': {
      return findCountryCodes(term).find((code) => code === value) ?? null;
    }
    default:
      return null;
  }
};

/** The first of the fields, in Settings order, whose value holds the search. */
export const matchedFieldOf = (
  fields: readonly CustomFieldDef[],
  custom: Readonly<Record<string, unknown>>,
  term: string,
): { key: string; value: string } | null => {
  for (const def of fields) {
    const value = matchedText(def, custom[def.key], term);
    if (value !== null) {
      return { key: def.key, value };
    }
  }

  return null;
};

/** The values the board's contacts carry, when a browser test asks for its fields. */
export const seededValues = (): Readonly<Record<string, Record<string, unknown>>> => {
  const board = globalThis.localStorage?.getItem(MOCK_CONTACT_FIELDS_STORAGE) === 'board';

  return board
    ? {
        'Mona Khalil': {
          pilgrim_number: '1447-00312',
          nationality: 'EG',
          center: 'Cairo center',
        },
        'Jonas Weber': { pilgrim_number: '1447-00318', nationality: 'DE' },
      }
    : {};
};
