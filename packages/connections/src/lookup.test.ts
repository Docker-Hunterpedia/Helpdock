import { describe, expect, it } from 'vitest';
import type { LookupQuery } from './connector.js';
import { queryFor } from './lookup.js';

const everything = { searchesBy: ['externalId', 'email', 'phone'] } as const;
const query = (changes: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer: {
    externalId: { value: 'u_42', verified: true },
    email: { value: 'sara@example.com', verified: false },
    phone: { value: '+966501234567', verified: true },
  },
  recordNumber: null,
  limit: 5,
  ...changes,
});
const off = { externalIdIsCustomerId: false };
const on = { externalIdIsCustomerId: true };

describe('the query a connection is asked', () => {
  it('sends the external id only when the brand says it is the customer id', () => {
    expect(Object.keys(queryFor(everything, on, query()).customer)).toEqual([
      'externalId',
      'email',
      'phone',
    ]);
    expect(Object.keys(queryFor(everything, off, query()).customer)).toEqual(['email', 'phone']);
  });

  it('sends only what the system searches by', () => {
    const asked = queryFor({ searchesBy: ['phone'] }, on, query());

    expect(Object.keys(asked.customer)).toEqual(['phone']);
  });

  it('sends the assistant proven identifiers only', () => {
    const asked = queryFor(everything, off, query({ purpose: 'assistant' }));

    expect(Object.keys(asked.customer)).toEqual(['phone']);
  });

  it('refuses when nothing is left to search by, which is not "no records"', () => {
    expect(() => queryFor({ searchesBy: ['email'] }, on, query({ customer: {} }))).toThrow(
      expect.objectContaining({ code: 'no_identifier' }),
    );
    expect(() =>
      queryFor(everything, off, query({ purpose: 'assistant', customer: {}, recordNumber: '1' })),
    ).toThrow(expect.objectContaining({ code: 'no_identifier' }));
  });

  it('lets an agent look a number up with no identifier', () => {
    expect(queryFor(everything, off, query({ customer: {}, recordNumber: '1' })).customer).toEqual(
      {},
    );
  });
});
