import type { DbTransaction } from '@helpdock/db';
import { describe, expect, it } from 'vitest';
import { isRecordAnswer, mayShowMessage, visibleRecordAnswers } from './record-visibility.js';

const IDENTITY = '01900000-0000-7000-8000-00000000000a';
const VIEWER = '01900000-0000-7000-8000-00000000000c';
const row = { id: 'm1', aiMeta: { recordsFor: { identityId: IDENTITY } } };

/** Answers every identity query with `rows`. */
const identities = (
  rows: { id: string; contactId: string; verified?: boolean; source?: string }[],
): DbTransaction => ({ select: () => ({ from: () => ({ where: async () => rows }) }) }) as never;

const widget = (signedContactId: string | null) =>
  ({ surface: 'widget', signedContactId, visitorId: 'v1' }) as const;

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

    expect(await visibleRecordAnswers(tx, [row], widget(VIEWER))).toEqual(new Set(['m1']));
  });

  const portal = (identityId: string | null) =>
    ({ surface: 'portal', contactId: VIEWER, identityId }) as const;

  it.each([
    ['signed in with that very identity', IDENTITY, 'portal.sign_in'],
    ['signed in with an address an email verified', 'other', 'email.inbound'],
  ])('shows the portal customer the answer when they %s', async (_, signedInWith, source) => {
    const tx = identities([{ id: IDENTITY, contactId: VIEWER, verified: true, source }]);

    expect(await visibleRecordAnswers(tx, [row], portal(signedInWith))).toEqual(new Set(['m1']));
  });

  it.each([
    ['only a portal sign-in verified the address', 'other', 'portal.sign_in', true],
    ['the address is not verified', 'other', 'email.inbound', false],
    ['the session names no identity', null, 'email.inbound', true],
  ])('hides it in the portal when %s', async (_, signedInWith, source, verified) => {
    const tx = identities([{ id: IDENTITY, contactId: VIEWER, verified, source }]);

    expect(await visibleRecordAnswers(tx, [row], portal(signedInWith))).toEqual(new Set());
  });

  it('shows an answer proven by a code to nobody without the key', async () => {
    const coded = {
      id: 'm2',
      ticketId: 't1',
      aiMeta: { recordsFor: { ticketId: VIEWER, visitorId: VIEWER, addressDigest: 'd' } },
    };

    expect(await visibleRecordAnswers(identities([]), [coded], widget(VIEWER))).toEqual(new Set());
  });

  it.each([
    ['another contact holds the identity', [{ id: IDENTITY, contactId: 'someone-else' }], VIEWER],
    ['the identity is gone', [], VIEWER],
    ['nobody is proven', [{ id: IDENTITY, contactId: VIEWER }], null],
  ])('shows it to nobody when %s', async (_, rows, viewer) => {
    expect(await visibleRecordAnswers(identities(rows), [row], widget(viewer))).toEqual(new Set());
  });
});
