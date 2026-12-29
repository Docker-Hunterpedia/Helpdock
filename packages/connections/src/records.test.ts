import type { CustomerRecord } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { FoundRecord, LookupQuery } from './connector.js';
import { acceptedRecords, recordForAudience } from './records.js';

const record = (id: string, date = '2026-12-01T00:00:00Z'): CustomerRecord => ({
  id,
  type: 'Order',
  title: `#${id}`,
  status: 'Shipped',
  date,
  url: `https://shop.example.com/admin/orders/${id}`,
  fields: [
    { label: 'Carrier', value: 'Aramex', audience: 'customer' },
    { label: 'Staff note', value: 'fraud check', audience: 'agent' },
  ],
});

const query = (changes: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer: { email: { value: 'sara@example.com', verified: true } },
  recordNumber: null,
  limit: 20,
  ...changes,
});

/** What a connector returned, with nothing resolved. */
const accept = (
  records: readonly FoundRecord[],
  asked: LookupQuery,
  connector: { attributesRecords: boolean },
) => acceptedRecords({ records }, asked, connector);

const attributed = { attributesRecords: true };
const trusted = { attributesRecords: false };

const found = (owner: FoundRecord['owner'], id = '1'): FoundRecord => ({
  record: record(id),
  owner,
});

describe('the second filter', () => {
  it('keeps a record owned by the identifier asked for, ignoring email case', () => {
    const kept = accept([found({ email: 'Sara@Example.com' })], query(), attributed);

    expect(kept).toMatchObject([{ id: '1', verified: true }]);
  });

  it.each([
    ['another address', { email: 'sara@example.co' }],
    ['a longer address a loose search matched', { email: 'xsara@example.com' }],
    ['an identifier of a kind not asked for', { externalId: 'sara@example.com' }],
    ['no owner', null],
  ])('drops a record with %s', (_name, owner) => {
    expect(accept([found(owner)], query(), attributed)).toEqual([]);
  });

  it('matches phones as E.164 and drops a national number', () => {
    const byPhone = query({ customer: { phone: { value: '+966501234567', verified: false } } });

    const kept = accept(
      [found({ phone: '00966 50 123 4567' }, '1'), found({ phone: '0501234567' }, '2')],
      byPhone,
      attributed,
    );

    expect(kept).toMatchObject([{ id: '1', verified: false }]);
  });

  it('matches an external id exactly, case included', () => {
    const byId = query({ customer: { externalId: { value: 'u_42', verified: true } } });

    const kept = accept(
      [found({ externalId: 'u_42' }, '1'), found({ externalId: 'U_42' }, '2')],
      byId,
      attributed,
    );

    expect(kept.map((entry) => entry.id)).toEqual(['1']);
  });

  it('is unproved when only an unverified identifier matched', () => {
    const mixed = query({
      customer: {
        externalId: { value: 'u_42', verified: true },
        email: { value: 'sara@example.com', verified: false },
      },
    });

    expect(accept([found({ email: 'sara@example.com' })], mixed, attributed)).toMatchObject([
      { verified: false },
    ]);
  });

  it('trusts an own system that names no owner, as proof only if everything sent was proven', () => {
    const mixed = query({
      customer: {
        externalId: { value: 'u_42', verified: true },
        email: { value: 'sara@example.com', verified: false },
      },
    });

    expect(accept([found(null)], query(), trusted)).toMatchObject([{ verified: true }]);
    expect(accept([found(null)], mixed, trusted)).toMatchObject([{ verified: false }]);
  });

  it('drops a record an own system says is somebody else’s', () => {
    expect(accept([found({ email: 'other@example.com' })], query(), trusted)).toEqual([]);
  });
});

describe('a look-up by number', () => {
  const byNumber = (purpose: 'agent' | 'assistant') => query({ purpose, recordNumber: '#2041' });

  it('returns that record only', () => {
    const kept = accept(
      [found({ email: 'sara@example.com' }, '2041'), found({ email: 'sara@example.com' }, '7')],
      byNumber('agent'),
      attributed,
    );

    expect(kept.map((entry) => entry.id)).toEqual(['2041']);
  });

  it('shows an agent another address’s record as unproved, and the assistant nothing', () => {
    const other = [found({ email: 'other@example.com' }, '2041')];

    expect(accept(other, byNumber('agent'), attributed)).toMatchObject([{ verified: false }]);
    expect(accept(other, byNumber('assistant'), attributed)).toEqual([]);
  });

  it('gives the assistant nothing from an own system that does not name the owner', () => {
    expect(accept([found(null, '2041')], byNumber('assistant'), trusted)).toEqual([]);
    expect(accept([found(null, '2041')], byNumber('agent'), trusted)).toMatchObject([
      { verified: false },
    ]);
  });
});

describe('order and limit', () => {
  it('returns the newest first, up to the limit', () => {
    const entries = ['2026-01-01', '2026-03-01', '2026-02-01'].map((day, index) => ({
      record: record(String(index), `${day}T00:00:00Z`),
      owner: { email: 'sara@example.com' },
    }));

    const kept = accept(entries, query({ limit: 2 }), attributed);

    expect(kept.map((entry) => entry.id)).toEqual(['1', '2']);
  });
});

describe('the audience allow-list', () => {
  it('gives an agent every field and the link', () => {
    expect(recordForAudience(record('1'), 'agent')).toEqual(record('1'));
  });

  it('gives the assistant no admin link, no staff field and nothing unlisted', () => {
    const withExtra = { ...record('1'), shippingAddress: '1 Main St' };

    expect(recordForAudience(withExtra, 'assistant')).toEqual({
      ...record('1'),
      url: null,
      fields: [{ label: 'Carrier', value: 'Aramex', audience: 'customer' }],
    });
  });

  it('is applied to what a look-up returns', () => {
    const [kept] = accept(
      [found({ email: 'sara@example.com' })],
      query({ purpose: 'assistant' }),
      attributed,
    );

    expect(kept?.url).toBeNull();
    expect(kept?.fields).toHaveLength(1);
  });
});

describe('matched', () => {
  const byNumber = query({ recordNumber: '2041' });

  it('is false only for a record opened by number that is not the customer’s', () => {
    const theirs = accept([found({ email: 'sara@example.com' }, '2041')], byNumber, attributed);
    const other = accept([found({ email: 'other@example.com' }, '2041')], byNumber, attributed);
    const unnamed = accept([found(null, '2041')], byNumber, trusted);

    expect([theirs[0]?.matched, other[0]?.matched, unnamed[0]?.matched]).toEqual([
      true,
      false,
      false,
    ]);
    expect(accept([found(null)], query(), trusted)).toMatchObject([{ matched: true }]);
  });
});

describe('an identifier the system resolved', () => {
  const asked = (verified: boolean) =>
    query({ customer: { email: { value: 'sara@example.com', verified } } });
  const resolved = (email: string) => [
    {
      kind: 'externalId' as const,
      value: '42',
      from: 'email' as const,
      customer: { email, externalId: '42' },
    },
  ];
  const shopRecords = [found({ externalId: '42' })];
  const lookedUp = (email: string, verified = true) =>
    acceptedRecords(
      { records: shopRecords, resolved: resolved(email) },
      asked(verified),
      attributed,
    );

  it('recognises a record when the system’s customer has the asked address exactly', () => {
    expect(lookedUp('SARA@example.com')).toMatchObject([{ matched: true, verified: true }]);
  });

  it('is never proved more than the identifier it came from', () => {
    expect(lookedUp('sara@example.com', false)).toMatchObject([{ verified: false }]);
  });

  it.each([['xsara@example.com'], ['sara@example.co']])(
    'is ignored when the system’s customer is %s',
    (email) => {
      expect(lookedUp(email)).toEqual([]);
    },
  );

  it('is ignored when it came from an identifier that was not asked for', () => {
    const fromPhone = [
      {
        kind: 'externalId' as const,
        value: '42',
        from: 'phone' as const,
        customer: { phone: '+966501234567' },
      },
    ];

    expect(
      acceptedRecords({ records: shopRecords, resolved: fromPhone }, asked(true), attributed),
    ).toEqual([]);
  });
});
