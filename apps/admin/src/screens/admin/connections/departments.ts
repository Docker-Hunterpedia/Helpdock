/**
 * A connection's stored departments may include one that has since been
 * deleted. The api refuses such an id on resubmit, and an empty list means
 * every department, so the list is sent only when the admin changed it and is
 * never emptied to get rid of a dead id.
 */
export type DepartmentChoice =
  /** The stored ids name only departments that are gone: the admin has to choose. */
  | { readonly mode: 'unchosen' }
  | { readonly mode: 'every' }
  | { readonly mode: 'some'; readonly ids: readonly string[] };

export const departmentChoice = (
  stored: readonly string[],
  known: ReadonlySet<string>,
): DepartmentChoice => {
  if (stored.length === 0) {
    return { mode: 'every' };
  }
  const alive = stored.filter((id) => known.has(id));
  return alive.length === 0 ? { mode: 'unchosen' } : { mode: 'some', ids: alive };
};

export type DepartmentProblem = 'unchosen' | 'empty';

export const departmentProblem = (choice: DepartmentChoice): DepartmentProblem | null => {
  if (choice.mode === 'unchosen') {
    return 'unchosen';
  }
  return choice.mode === 'some' && choice.ids.length === 0 ? 'empty' : null;
};

/** What to send, or `undefined` for "leave the stored list as it is". */
export const departmentsToSend = (
  changed: DepartmentChoice | null,
): readonly string[] | undefined => {
  if (changed === null || changed.mode === 'unchosen') {
    return undefined;
  }
  return changed.mode === 'every' ? [] : changed.ids;
};
