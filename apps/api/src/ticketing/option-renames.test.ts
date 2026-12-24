import { describe, expect, it } from 'vitest';
import {
  type Rename,
  renameInActions,
  renameInConditions,
  renameInDefaults,
  renameInViewFilters,
} from './option-renames.js';

const rename: Rename = {
  key: 'center',
  renames: [{ from: 'Mina', to: 'Tent City' }],
  oldOptions: ['Mina', 'Arafat'],
};

const conditions = (operator: string, value: string, key = 'center') => ({
  match: 'all',
  groups: [
    { match: 'any', conditions: [{ field: 'custom_field', operator, key, values: [value] }] },
  ],
});

const valueAfter = (stored: unknown, with_: Rename = rename): unknown => {
  const next = renameInConditions(stored, with_) as
    | { groups: { conditions: { values: string[] }[] }[] }
    | undefined;

  return next?.groups[0]?.conditions[0]?.values[0];
};

describe('renameInConditions', () => {
  it.each(['is', 'is_not', 'contains', 'not_contains'])(
    'rewrites the value of "%s", ignoring case as the engine does',
    (operator) => {
      expect(valueAfter(conditions(operator, 'mina'))).toBe('Tent City');
    },
  );

  it('leaves a part of the old text alone', () => {
    expect(valueAfter(conditions('contains', 'Min'))).toBeUndefined();
  });

  it('leaves a text another option also answers', () => {
    const twoMinas = { ...rename, oldOptions: ['Mina', 'Mina North'] };

    expect(valueAfter(conditions('contains', 'Mina'), twoMinas)).toBeUndefined();
    expect(valueAfter(conditions('is', 'Mina'), twoMinas)).toBe('Tent City');
  });

  it('leaves the conditions of another field', () => {
    expect(renameInConditions(conditions('is', 'Mina', 'gate'), rename)).toBeUndefined();
  });

  it('leaves what is not a condition tree', () => {
    expect(renameInConditions({ groups: 'no' }, rename)).toBeUndefined();
  });
});

describe('renameInActions', () => {
  it('rewrites "set field" on this field and nothing else', () => {
    const note = { type: 'add_note', body: 'Mina' };
    const other = { type: 'set_field', key: 'gate', value: 'Mina' };

    expect(
      renameInActions([note, other, { type: 'set_field', key: 'center', value: 'Mina' }], rename),
    ).toEqual([note, other, { type: 'set_field', key: 'center', value: 'Tent City' }]);
  });

  it('says nothing changed when nothing did', () => {
    expect(
      renameInActions([{ type: 'set_field', key: 'center', value: null }], rename),
    ).toBeUndefined();
  });
});

describe('renameInDefaults', () => {
  it.each([
    ['a select', 'Mina', 'Tent City'],
    ['a multi-select', ['Arafat', 'Mina'], ['Arafat', 'Tent City']],
  ])('rewrites the default of %s', (_name, before, after) => {
    expect(renameInDefaults({ center: before, gate: 'Mina' }, rename)).toEqual({
      center: after,
      gate: 'Mina',
    });
  });

  it('says nothing changed for another option or no default', () => {
    expect(renameInDefaults({ center: 'Arafat' }, rename)).toBeUndefined();
    expect(renameInDefaults({}, rename)).toBeUndefined();
  });
});

describe('renameInViewFilters', () => {
  it('rewrites the field filter and keeps the rest of the view', () => {
    const filters = {
      priority: ['high'],
      fieldFilter: [{ key: 'center', op: 'any_of', values: ['Mina', 'Arafat'] }],
    };

    expect(renameInViewFilters(filters, rename)).toEqual({
      priority: ['high'],
      fieldFilter: [{ key: 'center', op: 'any_of', values: ['Tent City', 'Arafat'] }],
    });
  });

  it('says nothing changed for a view with no such filter', () => {
    expect(
      renameInViewFilters({ fieldFilter: [{ key: 'center', op: 'not_set' }] }, rename),
    ).toBeUndefined();
    expect(renameInViewFilters({}, rename)).toBeUndefined();
  });
});
