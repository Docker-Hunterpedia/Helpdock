import { describe, expect, it } from 'vitest';
import {
  type Asking,
  assistantQuery,
  type EmailFacts,
  type ProofFacts,
  proofFrom,
  sameCustomer,
  type VisitorFacts,
} from './record-proof.js';

const CONTACT = '01900000-0000-7000-8000-00000000000c';
const OTHER = '01900000-0000-7000-8000-00000000000d';
const SENDER = 'sara@example.com';

const meta = (over: Record<string, unknown> = {}) => ({
  from: { address: 'Sara@Example.com', name: 'Sara' },
  to: [{ address: 'help@brand.example', name: null }],
  cc: [],
  date: null,
  quotedHtml: null,
  remoteImages: [],
  remoteImagePolicy: 'block',
  inlineAttachmentIds: [],
  authFailed: false,
  senderCheck: 'aligned',
  mismatch: null,
  ...over,
});

const asking = (
  channel: Asking['ticket']['channel'],
  message: Partial<Asking['message']> = {},
  contactId: string | null = CONTACT,
): Asking => ({
  ticket: {
    id: 't1',
    brandId: 'b1',
    channel,
    contactId,
    visitorId: 'v1',
    visitorClientId: 'c1',
  },
  message: {
    id: 'm1',
    ticketId: 't1',
    kind: 'public',
    authorType: 'contact',
    authorId: CONTACT,
    channel,
    clientId: 'c1',
    email: channel === 'email' ? meta() : null,
    ...message,
  },
});

const visitor = (over: Partial<VisitorFacts> = {}): ProofFacts => ({
  contactAnonymised: false,
  visitor: {
    writerVerifiedContactId: CONTACT,
    signedIdentityEnabled: true,
    signedIds: [{ id: 'i-ext', value: 'u_42' }],
    ...over,
  },
});

const email = (over: Partial<EmailFacts> = {}): ProofFacts => ({
  contactAnonymised: false,
  email: {
    senderIdentityId: 'i-mail',
    deliveredTo: SENDER,
    deliveredCc: [],
    hasParticipants: false,
    ownAddresses: new Set(['help@brand.example']),
    customerMessages: [{ authorId: CONTACT, email: meta() }],
    ...over,
  },
});

describe('proofFrom (DOMAIN-RULES §22)', () => {
  it('proves a signed-in widget visitor by the signed user id', () => {
    expect(proofFrom(asking('chat'), visitor())).toEqual({
      contactId: CONTACT,
      identityId: 'i-ext',
      kind: 'externalId',
      value: 'u_42',
    });
  });

  it.each([
    ['nobody is signed in', { writerVerifiedContactId: null }],
    ['another person is signed in', { writerVerifiedContactId: OTHER }],
    ['the brand switched signed identity off', { signedIdentityEnabled: false }],
    ['the contact has no signed id', { signedIds: [] }],
    [
      'the contact has two signed ids after a merge',
      {
        signedIds: [
          { id: 'i-ext', value: 'u_42' },
          { id: 'i-old', value: 'u_7' },
        ],
      },
    ],
  ])('proves nothing in the widget when %s', (_, over) => {
    expect(proofFrom(asking('chat'), visitor(over))).toBeNull();
  });

  it('proves an aligned email sender who is alone on the ticket', () => {
    expect(proofFrom(asking('email'), email())).toEqual({
      contactId: CONTACT,
      identityId: 'i-mail',
      kind: 'email',
      value: SENDER,
    });
  });

  it.each([
    ['unknown', meta({ senderCheck: 'unknown' })],
    ['misaligned', meta({ senderCheck: 'misaligned' })],
    ['missing (mail stored before it was kept)', meta({ senderCheck: undefined })],
    ['aligned beside an SPF or DKIM failure', meta({ authFailed: true })],
    ['unreadable', { from: 'sara' }],
  ])('proves nothing by email when the sender check is %s', (_, message) => {
    expect(proofFrom(asking('email', { email: message }), email())).toBeNull();
  });

  it.each([
    ['somebody is in Cc of the delivery', { deliveredCc: ['boss@example.com'] }],
    ['the ticket has a participant', { hasParticipants: true }],
    ['the reply goes to another address of the contact', { deliveredTo: 'work@example.com' }],
    ['the reply has nowhere to go', { deliveredTo: null }],
    ['the address is not a verified one of the contact', { senderIdentityId: null }],
    [
      'an earlier message came from somebody else',
      { customerMessages: [{ authorId: OTHER, email: null }] },
    ],
    [
      'an earlier message came from another address',
      {
        customerMessages: [
          { authorId: CONTACT, email: meta({ from: { address: 'x@example.com', name: null } }) },
        ],
      },
    ],
    [
      'an earlier message copied somebody',
      {
        customerMessages: [
          { authorId: CONTACT, email: meta({ cc: [{ address: 'x@example.com', name: null }] }) },
        ],
      },
    ],
    [
      'a message was also written to somebody else',
      {
        customerMessages: [
          {
            authorId: CONTACT,
            email: meta({
              to: [
                { address: 'help@brand.example', name: null },
                { address: 'x@example.com', name: null },
              ],
            }),
          },
        ],
      },
    ],
  ])('proves nothing by email when %s', (_, over) => {
    expect(proofFrom(asking('email'), email(over))).toBeNull();
  });

  it.each([
    ['misaligned', { senderCheck: 'misaligned' }],
    ['reported as failed', { authFailed: true }],
  ])('proves nothing by email when an earlier message with this sender was %s', (_, over) => {
    const customerMessages = [
      { authorId: CONTACT, email: meta(over) },
      { authorId: CONTACT, email: meta() },
    ];

    expect(proofFrom(asking('email'), email({ customerMessages }))).toBeNull();
  });

  it.each(['telegram', 'whatsapp', 'messenger', 'instagram', 'web', 'portal'] as const)(
    'proves nothing on %s',
    (channel) => {
      const facts = { ...visitor(), ...email() };
      expect(proofFrom(asking(channel as Asking['ticket']['channel']), facts)).toBeNull();
    },
  );

  it.each([
    ['the latest message is not the ticket contact’s', asking('chat', { authorId: OTHER })],
    ['the ticket has no contact', asking('chat', {}, null)],
    ['the message arrived by another channel', asking('chat', { channel: 'email' })],
    ['the message is a note', asking('chat', { kind: 'note' })],
  ])('proves nothing when %s', (_, question) => {
    expect(proofFrom(question, visitor())).toBeNull();
  });

  it('proves nothing for an anonymised contact', () => {
    expect(proofFrom(asking('chat'), { ...visitor(), contactAnonymised: true })).toBeNull();
  });
});

describe('the assistant’s query', () => {
  it('carries the proven identifier alone', () => {
    const proof = { contactId: CONTACT, identityId: 'i', kind: 'email', value: SENDER } as const;
    expect(assistantQuery(proof, '2041', 1)).toEqual({
      purpose: 'assistant',
      customer: { email: { value: SENDER, verified: true } },
      recordNumber: '2041',
      limit: 1,
    });
  });
});

describe('sameCustomer', () => {
  const one = { contactId: CONTACT, identityId: 'i' };

  it('takes the same contact and identity only', () => {
    expect(sameCustomer(one, { ...one })).toBe(true);
    expect(sameCustomer(one, { ...one, identityId: 'j' })).toBe(false);
    expect(sameCustomer(one, { ...one, contactId: OTHER })).toBe(false);
    expect(sameCustomer(one, null)).toBe(false);
    expect(sameCustomer(null, null)).toBe(false);
  });
});
