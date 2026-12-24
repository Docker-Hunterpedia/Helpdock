import { describe, expect, it } from 'vitest';
import { type OptionRow, optionProblems, optionRowsOf, optionsOfRows } from './option-rows.js';

const stored = optionRowsOf({ options: ['Cairo', 'Giza'], optionCodes: { Cairo: 'CAI' } });

const renamed = (rows: readonly OptionRow[], id: number, name: string): OptionRow[] =>
  rows.map((row) => (row.id === id ? { ...row, name } : row));

describe('optionsOfRows', () => {
  it('reports two renames of one option as one, from the stored name', () => {
    const rows = renamed(renamed(stored, 0, 'Nasr'), 0, 'Maadi');

    expect(optionsOfRows(rows).renamedOptions).toEqual([{ from: 'Cairo', to: 'Maadi' }]);
  });

  it('reports nothing for an option renamed back', () => {
    expect(optionsOfRows(renamed(renamed(stored, 0, 'Nasr'), 0, 'Cairo')).renamedOptions).toEqual(
      [],
    );
  });

  it('keeps the code with a renamed option', () => {
    expect(optionsOfRows(renamed(stored, 0, 'Maadi')).optionCodes).toEqual({ Maadi: 'CAI' });
  });

  it('does not call a removal and an addition a rename', () => {
    const rows = [...stored.slice(1), { id: 2, name: 'Luxor', code: '', original: null }];

    expect(optionsOfRows(rows)).toMatchObject({
      options: ['Giza', 'Luxor'],
      renamedOptions: [],
    });
  });

  it('drops a row that has no name', () => {
    expect(optionsOfRows(renamed(stored, 1, '  ')).options).toEqual(['Cairo']);
  });
});

describe('optionProblems', () => {
  const withRow = (name: string, code: string) => [
    ...stored,
    { id: 2, name, code, original: null },
  ];

  it('accepts the stored options', () => {
    expect(optionProblems(stored).size).toBe(0);
  });

  it('refuses a code another option holds, whatever the case, and names that option', () => {
    expect(optionProblems(withRow('Luxor', 'cai')).get(2)).toEqual({
      field: 'code',
      kind: 'used',
      code: 'cai',
      by: 'Cairo',
    });
  });

  it.each(['a b', 'x'.repeat(21), 'é'])('refuses the code %s', (code) => {
    expect(optionProblems(withRow('Luxor', code)).get(2)).toEqual({
      field: 'code',
      kind: 'invalid',
    });
  });

  it('refuses a name listed twice', () => {
    expect(optionProblems(withRow('Giza', '')).get(2)).toMatchObject({ kind: 'duplicate' });
  });

  it('refuses renaming an option to another stored name', () => {
    const rows = renamed(renamed(stored, 1, 'Luxor'), 0, 'Giza');

    expect(optionProblems(rows).get(0)).toMatchObject({ field: 'name', kind: 'taken' });
  });
});
