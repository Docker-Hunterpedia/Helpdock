import { describe, expect, it } from 'vitest';
import { matchedCustomField, planCustomSearch, type SearchableField } from './contact-search.js';

const field = (over: Partial<SearchableField> & { key: string }): SearchableField => ({
  type: 'text',
  options: [],
  optionCodes: {},
  agentVisible: true,
  ...over,
});

const center = field({
  key: 'center',
  type: 'select',
  options: ['Mina', 'Arafat'],
  optionCodes: { Mina: 'MN-7' },
});
const fields = [
  field({ key: 'pilgrim' }),
  center,
  field({ key: 'sites', type: 'multi_select', options: ['Mina', 'Arafat'] }),
  field({ key: 'nationality', type: 'country' }),
  field({ key: 'passport', agentVisible: false }),
  field({ key: 'born', type: 'date' }),
  field({ key: 'vip', type: 'checkbox' }),
  field({ key: 'owner', type: 'person' }),
];

const plan = (term: string, seesHidden = true) => planCustomSearch(fields, term, { seesHidden });
const keys = (term: string, seesHidden = true) =>
  plan(term, seesHidden).map((matcher) => matcher.key);

describe('planCustomSearch', () => {
  it('searches free text, and leaves out what the term cannot mean', () => {
    expect(keys('PL-1')).toEqual(['pilgrim', 'passport']);
  });

  it('leaves out a field hidden from the reader', () => {
    expect(keys('PL-1', false)).toEqual(['pilgrim']);
  });

  it('means an option by part of its text or of its code', () => {
    expect(plan('n-7')).toContainEqual({ key: 'center', kind: 'equals', values: ['Mina'] });
    expect(plan('raf')).toContainEqual({ key: 'sites', kind: 'anyOf', values: ['Arafat'] });
  });

  it.each(['egypt', 'مصر', 'eg'])('means a country by "%s"', (term) => {
    const country = plan(term).find((matcher) => matcher.key === 'nationality');

    expect(country).toMatchObject({ kind: 'equals' });
    expect(country && 'values' in country && country.values).toContain('EG');
  });
});

describe('matchedCustomField', () => {
  it('answers the first matching field in the editor’s order', () => {
    expect(matchedCustomField(plan('mina'), { sites: ['Mina'], center: 'Mina' })).toEqual({
      key: 'center',
      value: 'Mina',
    });
  });

  it('names the one choice of a multi-select that matched', () => {
    expect(matchedCustomField(plan('ara'), { sites: ['Mina', 'Arafat'] })).toEqual({
      key: 'sites',
      value: 'Arafat',
    });
  });

  it('answers a stored number as text', () => {
    expect(matchedCustomField(plan('42'), { pilgrim: 1423 })).toEqual({
      key: 'pilgrim',
      value: '1423',
    });
  });

  it('answers nothing for a hidden value, an unsearched field or an empty object', () => {
    expect(matchedCustomField(plan('secret', false), { passport: 'secret' })).toBeNull();
    expect(matchedCustomField(plan('2026'), { born: '2026-01-01' })).toBeNull();
    expect(matchedCustomField(plan('mina'), {})).toBeNull();
  });
});
