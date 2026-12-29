import { describe, expect, it } from 'vitest';
import { departmentChoice, departmentProblem, departmentsToSend } from './departments.js';

const KNOWN = new Set(['a', 'b']);

describe('departmentChoice', () => {
  it('reads an empty list as every department', () => {
    expect(departmentChoice([], KNOWN)).toEqual({ mode: 'every' });
  });

  it('drops a deleted department from what is ticked', () => {
    expect(departmentChoice(['a', 'gone'], KNOWN)).toEqual({ mode: 'some', ids: ['a'] });
  });

  it('asks for a choice when only deleted ones remain, never widening to every', () => {
    expect(departmentChoice(['gone'], KNOWN)).toEqual({ mode: 'unchosen' });
    expect(departmentProblem({ mode: 'unchosen' })).toBe('unchosen');
  });
});

describe('departmentsToSend', () => {
  it('sends nothing the admin did not change', () => {
    expect(departmentsToSend(null)).toBeUndefined();
  });

  it('sends an empty list only for an explicit "every department"', () => {
    expect(departmentsToSend({ mode: 'every' })).toEqual([]);
    expect(departmentsToSend({ mode: 'some', ids: ['b'] })).toEqual(['b']);
  });

  it('refuses "only these" with none ticked', () => {
    expect(departmentProblem({ mode: 'some', ids: [] })).toBe('empty');
  });
});
