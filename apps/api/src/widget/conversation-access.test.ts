import { describe, expect, it } from 'vitest';
import { conversationAccess } from './conversation-access.js';

const VISITOR = '0192c3f0-1a2b-7c3d-8e4f-0000000000a1';
const OTHER_VISITOR = '0192c3f0-1a2b-7c3d-8e4f-0000000000a2';
const CONTACT = '0192c3f0-1a2b-7c3d-8e4f-0000000000c1';
const OTHER_CONTACT = '0192c3f0-1a2b-7c3d-8e4f-0000000000c2';
const IDENTITY = '0192c3f0-1a2b-7c3d-8e4f-0000000000d1';

const ticket = (overrides: Partial<Parameters<typeof conversationAccess>[0]> = {}) => ({
  visitorId: null,
  contactId: CONTACT,
  channel: 'chat' as const,
  deletedAt: null,
  signedIdentityId: null,
  ...overrides,
});

const anonymous = { id: VISITOR, verifiedContactId: null };
const verified = { id: VISITOR, verifiedContactId: CONTACT };
const NARROW = { seesAllChannels: false, signedContactId: null };
const WIDE = { seesAllChannels: true, signedContactId: null };

describe('conversationAccess (DOMAIN-RULES §4.1–4.2)', () => {
  it('lets a visitor write the conversations they opened, and nothing else', () => {
    expect(conversationAccess(ticket({ visitorId: VISITOR }), anonymous, NARROW)).toBe('write');
    expect(conversationAccess(ticket({ visitorId: OTHER_VISITOR }), anonymous, WIDE)).toBe('none');
    expect(conversationAccess(ticket(), anonymous, WIDE)).toBe('none');
  });

  it('gives a verified visitor the contact’s widget conversations, and other channels only when allowed', () => {
    expect(conversationAccess(ticket({ visitorId: OTHER_VISITOR }), verified, NARROW)).toBe(
      'write',
    );
    expect(conversationAccess(ticket({ channel: 'email' }), verified, NARROW)).toBe('none');
    expect(conversationAccess(ticket({ channel: 'email' }), verified, WIDE)).toBe('read');
    expect(conversationAccess(ticket({ contactId: OTHER_CONTACT }), verified, WIDE)).toBe('none');
  });

  it('hides a chat written signed in from everybody but that signed-in customer (M24-14)', () => {
    const signed = ticket({ visitorId: VISITOR, signedIdentityId: IDENTITY });
    const held = { seesAllChannels: false, signedContactId: CONTACT };

    expect(conversationAccess(signed, verified, held)).toBe('write');
    expect(conversationAccess(signed, anonymous, held)).toBe('none');
    expect(
      conversationAccess(signed, { id: VISITOR, verifiedContactId: OTHER_CONTACT }, held),
    ).toBe('none');
    // A removed identity has no holder.
    expect(conversationAccess(signed, verified, { ...held, signedContactId: null })).toBe('none');
  });

  it('gives the holder of the mark the visitor’s own chat though its contact is another (M24-14)', () => {
    const continued = ticket({
      visitorId: VISITOR,
      contactId: OTHER_CONTACT,
      signedIdentityId: IDENTITY,
    });

    expect(
      conversationAccess(continued, verified, {
        seesAllChannels: false,
        signedContactId: CONTACT,
      }),
    ).toBe('write');
  });

  it('hides a deleted ticket from everybody', () => {
    expect(
      conversationAccess(ticket({ visitorId: VISITOR, deletedAt: new Date() }), anonymous, WIDE),
    ).toBe('none');
  });
});
