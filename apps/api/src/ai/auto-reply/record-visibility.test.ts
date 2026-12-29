import type { DbTransaction } from '@helpdock/db';
import { describe, expect, it } from 'vitest';
import { isRecordAnswer, mayShowMessage, visibleRecordAnswers } from './record-visibility.js';

const IDENTITY = '01900000-0000-7000-8000-00000000000a';
const VIEWER = '01900000-0000-7000-8000-00000000000c';
const row = { id: 'm1', aiMeta: { recordsFor: { identityId: IDENTITY } } };

/** Answers the one identity query with `rows`. */
const identities = (rows: { id: string; contactId: string }[]): DbTransaction =>
  ({ select: () => ({ from: () => ({ where: async () => rows }) }) }) as never;

describe('who may read a record answer (DOMAIN-RULES §22)', () => {
  it.each([
    ['has no owner at all', { kind: 'answer' }],
    ['was stored without AI data', null],
  ])('shows anybody a message that %s', (_, aiMeta) => {
    expect(mayShowMessage({ id: 'm1', aiMeta }, new Set())).toBe(true);
  });

  it.each([
    ['owned', row.aiMeta],
    ['unreadable', { recordsFor: 'somebody' }],
  ])('counts a message whose owner is %s as a record answer', (_, aiMeta) => {
    expect(isRecordAnswer(aiMeta)).toBe(true);
    expect(mayShowMessage({ id: 'm1', aiMeta }, new Set())).toBe(false);
  });

  it('shows it to the contact holding the identity now', async () => {
    const tx = identities([{ id: IDENTITY, contactId: VIEWER }]);

    expect(await visibleRecordAnswers(tx, [row], VIEWER)).toEqual(new Set(['m1']));
  });

  it.each([
    ['another contact holds the identity', [{ id: IDENTITY, contactId: 'someone-else' }], VIEWER],
    ['the identity is gone', [], VIEWER],
    ['nobody is proven', [{ id: IDENTITY, contactId: VIEWER }], null],
  ])('shows it to nobody when %s', async (_, rows, viewer) => {
    expect(await visibleRecordAnswers(identities(rows), [row], viewer)).toEqual(new Set());
  });
});
