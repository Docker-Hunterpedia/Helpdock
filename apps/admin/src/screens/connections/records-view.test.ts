import type { ConnectionRecords, LookedUpRecord } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import {
  cardTitle,
  namedIdentifier,
  newestFirst,
  statusTone,
  unprovedIdentifier,
} from './records-view.js';

const record = (changes: Partial<LookedUpRecord> = {}): LookedUpRecord => ({
  id: '1',
  type: 'Booking',
  title: 'B-1',
  status: 'Confirmed',
  date: '2026-12-01T00:00:00Z',
  url: null,
  fields: [],
  matched: true,
  verified: true,
  ...changes,
});

const found = (kind: 'custom' | 'zid', records: LookedUpRecord[]): ConnectionRecords => ({
  connectionId: '0192d4e0-4c0a-7000-8000-000000000001',
  name: 'x',
  kind,
  status: 'records',
  records,
});

describe('cardTitle', () => {
  it('says Orders when any connection is a shop', () => {
    expect(cardTitle([found('custom', [record()]), found('zid', [record()])])).toEqual({
      kind: 'orders',
    });
  });

  it('takes an own system’s one record type', () => {
    expect(cardTitle([found('custom', [record(), record({ id: '2' })])])).toEqual({
      kind: 'type',
      type: 'Booking',
    });
  });

  it('says Records for several types, or none', () => {
    const mixed = found('custom', [record(), record({ id: '2', type: 'Invoice' })]);
    expect(cardTitle([mixed])).toEqual({ kind: 'records' });
    expect(cardTitle([])).toEqual({ kind: 'records' });
  });
});

describe('newestFirst', () => {
  it('orders by the moment, whatever offset it was written with', () => {
    const early = record({ id: 'early', date: '2026-12-01T12:00:00+03:00' });
    const late = record({ id: 'late', date: '2026-12-01T10:00:00Z' });

    expect(newestFirst([early, late]).map((entry) => entry.id)).toEqual(['late', 'early']);
  });
});

describe('unprovedIdentifier', () => {
  const customer = {
    email: { value: 'mona@example.com', verified: true },
    phone: { value: '+966501234567', verified: false },
  };

  it('names the identifier nobody has proved', () => {
    expect(unprovedIdentifier(customer, [found('zid', [record({ verified: false })])])).toBe(
      '+966501234567',
    );
  });

  it('says nothing when every match is proved', () => {
    expect(unprovedIdentifier(customer, [found('zid', [record()])])).toBeNull();
  });

  it('leaves a record that is not matched to its own warning', () => {
    const other = record({ matched: false, verified: false });

    expect(unprovedIdentifier(customer, [found('zid', [other])])).toBeNull();
  });
});

describe('namedIdentifier and statusTone', () => {
  it('prefers the address, and says nothing when there is nothing', () => {
    expect(
      namedIdentifier({
        externalId: { value: 'u_1', verified: false },
        email: { value: 'a@b.co', verified: false },
      }),
    ).toBe('a@b.co');
    expect(namedIdentifier({})).toBeNull();
  });

  it('colours the common words only', () => {
    expect(statusTone(' Shipped ')).toBe('info');
    expect(statusTone('تم الشحن')).toBe('neutral');
  });
});

describe('statusTone of a word an object already has', () => {
  it.each(['constructor', 'toString', '__proto__'])('gives %s no hue', (word) => {
    expect(statusTone(word)).toBe('neutral');
  });
});
