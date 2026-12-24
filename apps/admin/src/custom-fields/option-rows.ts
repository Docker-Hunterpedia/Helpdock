import {
  CUSTOM_FIELD_OPTION_CODE_PATTERN,
  type CustomFieldDef,
  type CustomFieldOptionRename,
  optionCodeOf,
} from '@helpdock/schemas';

/**
 * The options of a choice field while somebody edits them (M23-04). A row
 * remembers the name it was stored under, which is what tells a rename from a
 * removal and an addition: A to B to C is one rename from A to C, and back to A
 * is none.
 */
export interface OptionRow {
  readonly id: number;
  readonly name: string;
  readonly code: string;
  /** The stored option this row started as; `null` for one added here. */
  readonly original: string | null;
}

export type OptionProblem =
  | { readonly field: 'code'; readonly kind: 'invalid' }
  | { readonly field: 'code'; readonly kind: 'used'; readonly code: string; readonly by: string }
  | { readonly field: 'name'; readonly kind: 'duplicate' | 'taken'; readonly name: string };

export const optionRowsOf = (
  field: Pick<CustomFieldDef, 'options' | 'optionCodes'> | null,
): OptionRow[] =>
  (field?.options ?? []).map((option, id) => ({
    id,
    name: option,
    code: optionCodeOf(field?.optionCodes ?? {}, option) ?? '',
    original: option,
  }));

export const nextRowId = (rows: readonly OptionRow[]): number =>
  rows.reduce((highest, row) => Math.max(highest, row.id), -1) + 1;

/** What a save sends. A row without a name is not an option. */
export const optionsOfRows = (
  rows: readonly OptionRow[],
): {
  readonly options: string[];
  readonly optionCodes: Record<string, string>;
  readonly renamedOptions: CustomFieldOptionRename[];
} => {
  const named = rows
    .map((row) => ({ ...row, name: row.name.trim(), code: row.code.trim() }))
    .filter((row) => row.name !== '');

  return {
    options: named.map((row) => row.name),
    // `fromEntries`, because an option may be called `__proto__`.
    optionCodes: Object.fromEntries(
      named.filter((row) => row.code !== '').map((row) => [row.name, row.code]),
    ),
    renamedOptions: named.flatMap((row) =>
      row.original === null || row.original === row.name
        ? []
        : [{ from: row.original, to: row.name }],
    ),
  };
};

/**
 * By row id. The api refuses each of these; the editor says so first. `stored`
 * is the field's saved options: a rename may not take one of those names, even
 * one whose row has been removed here.
 */
export const optionProblems = (
  rows: readonly OptionRow[],
  stored: readonly string[],
): ReadonlyMap<number, OptionProblem> => {
  const problems = new Map<number, OptionProblem>();
  const saved = new Set(stored);
  const names = new Set<string>();
  const codes = new Map<string, string>();

  for (const row of rows) {
    const name = row.name.trim();
    const code = row.code.trim();
    if (name === '') {
      continue;
    }
    if (names.has(name)) {
      problems.set(row.id, { field: 'name', kind: 'duplicate', name });
    } else if (row.original !== null && row.original !== name && saved.has(name)) {
      problems.set(row.id, { field: 'name', kind: 'taken', name });
    } else if (code !== '' && !CUSTOM_FIELD_OPTION_CODE_PATTERN.test(code)) {
      problems.set(row.id, { field: 'code', kind: 'invalid' });
    } else if (code !== '' && codes.has(code.toLowerCase())) {
      problems.set(row.id, {
        field: 'code',
        kind: 'used',
        code,
        by: codes.get(code.toLowerCase()) ?? '',
      });
    }
    names.add(name);
    if (code !== '' && !codes.has(code.toLowerCase())) {
      codes.set(code.toLowerCase(), name);
    }
  }

  return problems;
};
