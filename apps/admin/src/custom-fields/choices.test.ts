import type { CustomFieldDef } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import {
  countryChoices,
  customValueText,
  fieldsFor,
  filterChoices,
  isSearchableChoice,
  optionChoices,
  SEARCHABLE_OPTIONS_FROM,
  seesHiddenFields,
} from './choices.js';

const field = (part: Partial<CustomFieldDef> = {}): CustomFieldDef => ({
  id: '0192c3f0-1a2b-7c3d-8e4f-000000000301',
  target: 'contact',
  key: 'center',
  label: 'Center',
  labelAr: null,
  type: 'select',
  options: ['Cairo center', 'Giza center'],
  optionCodes: { 'Cairo center': 'CAI' },
  required: false,
  requiredToClose: false,
  agentVisible: true,
  pinned: false,
  sortOrder: 0,
  ...part,
});

const values = (choices: readonly { value: string }[]): string[] =>
  choices.map((choice) => choice.value);

describe('country search', () => {
  it('finds a country by a part of its name or by its code, in the reading language', () => {
    expect(values(filterChoices(countryChoices('en'), 'eg'))).toEqual(
      expect.arrayContaining(['EG', 'ME', 'SN']),
    );
  });

  it.each([
    ['en', 'مصر'],
    ['ar', 'egypt'],
  ] as const)('finds Egypt by the other language when reading %s', (locale, query) => {
    expect(values(filterChoices(countryChoices(locale), query))).toContain('EG');
  });

  it('names each country in the reading language', () => {
    expect(countryChoices('ar').find((choice) => choice.value === 'EG')?.label).toBe('مصر');
  });
});

describe('options', () => {
  it('are found by name or by code, whatever the case', () => {
    expect(values(filterChoices(optionChoices(field()), 'cai'))).toEqual(['Cairo center']);
    expect(values(filterChoices(optionChoices(field()), 'GIZA'))).toEqual(['Giza center']);
  });

  it('are searched only from the eleventh', () => {
    const of = (count: number) =>
      field({ options: Array.from({ length: count }, (_unused, index) => `o${String(index)}`) });

    expect(isSearchableChoice(of(SEARCHABLE_OPTIONS_FROM - 1))).toBe(false);
    expect(isSearchableChoice(of(SEARCHABLE_OPTIONS_FROM))).toBe(true);
  });
});

describe('customValueText', () => {
  it('prints a country by name and a list joined in the reading language', () => {
    expect(customValueText(field({ type: 'country' }), 'EG', 'en')).toBe('Egypt');
    expect(customValueText(field({ type: 'multi_select' }), ['a', 'b'], 'ar')).toBe('a، b');
  });

  it('has nothing to print for an empty value', () => {
    expect(customValueText(field(), undefined, 'en')).toBeNull();
    expect(customValueText(field({ type: 'multi_select' }), [], 'en')).toBeNull();
  });
});

describe('who sees which fields', () => {
  const fields = [
    field({ key: 'b', sortOrder: 2 }),
    field({ key: 'hidden', sortOrder: 1, agentVisible: false }),
    field({ key: 'ticket', target: 'ticket' }),
  ];

  it('keeps a hidden field from an agent', () => {
    expect(seesHiddenFields('agent')).toBe(false);
    expect(fieldsFor(fields, 'contact', false).map((def) => def.key)).toEqual(['b']);
  });

  it('shows an admin every field of the target, in Settings order', () => {
    expect(seesHiddenFields('admin')).toBe(true);
    expect(fieldsFor(fields, 'contact', true).map((def) => def.key)).toEqual(['hidden', 'b']);
  });
});
