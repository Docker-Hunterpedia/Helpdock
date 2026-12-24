import type { CustomFieldDef } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import { changedCustomValues, createCustomValues, customProblems } from './contact-values.js';

const field = (
  key: string,
  type: CustomFieldDef['type'],
  part: Partial<CustomFieldDef> = {},
): CustomFieldDef => ({
  id: `0192c3f0-1a2b-7c3d-8e4f-0000000004${key}`,
  target: 'contact',
  key,
  label: key,
  labelAr: null,
  type,
  options: [],
  optionCodes: {},
  required: false,
  requiredToClose: false,
  agentVisible: true,
  pinned: false,
  sortOrder: 0,
  ...part,
});

const fields = [
  field('number', 'text'),
  field('nationality', 'country', { required: true }),
  field('paid', 'checkbox'),
  field('mail', 'email'),
];

describe('createCustomValues', () => {
  it('sends what is filled in and leaves an unticked optional box out', () => {
    expect(createCustomValues(fields, { number: '1447', paid: false, mail: '' })).toEqual({
      number: '1447',
    });
  });
});

describe('changedCustomValues', () => {
  const stored = { number: '1447', nationality: 'EG' };

  it('sends only the keys that changed, null for one that was emptied', () => {
    expect(changedCustomValues(fields, stored, { number: '', nationality: 'EG' })).toEqual({
      number: null,
    });
  });

  it('sends nothing when nothing was touched', () => {
    expect(changedCustomValues(fields, stored, {})).toEqual({});
  });
});

describe('customProblems', () => {
  it('asks a create for a required value', () => {
    expect([...customProblems(fields, {}, { creating: true })]).toEqual([
      ['nationality', 'required'],
    ]);
  });

  it('never holds an edit up for a value the contact already lacked', () => {
    expect(customProblems(fields, { number: '2' }, { creating: false }).size).toBe(0);
  });

  it('refuses to clear a required value', () => {
    expect([...customProblems(fields, { nationality: null }, { creating: false })]).toEqual([
      ['nationality', 'required'],
    ]);
  });

  it('refuses a value of the wrong shape', () => {
    expect([...customProblems(fields, { mail: 'nobody' }, { creating: false })]).toEqual([
      ['mail', 'invalid'],
    ]);
  });
});
