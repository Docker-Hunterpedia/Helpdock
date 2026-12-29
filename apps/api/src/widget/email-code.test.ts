import type { Keyring } from '@helpdock/config';
import { describe, expect, it } from 'vitest';
import {
  addressDigests,
  CODE_ADDRESS_DAY_RULE,
  CODE_ADDRESS_IP_RULE,
  CODE_ADDRESS_RULE,
  CODE_ADDRESS_VISITOR_RULE,
  CODE_ATTEMPTS,
  CODE_BRAND_DAY_RULE,
  CODE_BRAND_RULE,
  CODE_IP_RULE,
  CODE_TTL_MS,
  CODE_VISITOR_RULE,
  CODE_WRONG_BRAND_RULE,
  CODE_WRONG_IP_RULE,
  CONVERSATION_CODE_LIMIT,
  CONVERSATION_WRONG_LIMIT,
  codeDigest,
  codeMatches,
  limitedAddress,
  newCode,
  normaliseCode,
  PROOF_TTL_MS,
} from './email-code.js';

const key = (byte: number) => ({ id: `k${String(byte)}`, key: Buffer.alloc(32, byte) });
const keyring: Keyring = { current: key(1) };
const rotating: Keyring = { current: key(2), previous: key(1) };
const binding = { id: 'row', brandId: 'brand', ticketId: 'ticket', visitorId: 'visitor' };

describe('newCode', () => {
  it('is six digits, leading zeros included', () => {
    const codes = Array.from({ length: 2_000 }, newCode);

    expect(codes.every((code) => /^\d{6}$/.test(code))).toBe(true);
    expect(codes.some((code) => code.startsWith('0'))).toBe(true);
  });
});

describe('normaliseCode', () => {
  it.each([
    ['123456', '123456'],
    ['  123 456 ', '123456'],
    ['123-456', '123456'],
    ['١٢٣٤٥٦', '123456'],
    ['۱۲۳ ۴۵۶', '123456'],
    ['\u200f١٢٣٤٥٦\u200e', '123456'],
    ['000009', '000009'],
  ])('reads %j', (typed, code) => {
    expect(normaliseCode(typed)).toBe(code);
  });

  it.each(['', '12345', '1234567', '12345a', '१२३४५६'])('refuses %j', (typed) => {
    expect(normaliseCode(typed)).toBeNull();
  });
});

describe('the stored digest', () => {
  const stored = codeDigest(keyring, binding, '123456');

  it('matches the code it was made of, and is not the code or its plain hash', () => {
    expect(codeMatches(keyring, binding, '123456', stored)).toBe(true);
    expect(codeMatches(keyring, binding, '123457', stored)).toBe(false);
    expect(stored).not.toContain('123456');
  });

  it.each(['id', 'brandId', 'ticketId', 'visitorId'] as const)('is bound to the %s', (field) => {
    expect(codeMatches(keyring, { ...binding, [field]: 'other' }, '123456', stored)).toBe(false);
  });

  it('needs the key, and still matches under the previous one during a rotation', () => {
    expect(codeMatches({ current: key(9) }, binding, '123456', stored)).toBe(false);
    expect(codeMatches(rotating, binding, '123456', stored)).toBe(true);
  });
});

describe('addressDigests', () => {
  it('differs by brand and address, and lists the current key first', () => {
    const [digest] = addressDigests(keyring, 'brand', 'a@example.com');

    expect(addressDigests(keyring, 'other', 'a@example.com')[0]).not.toBe(digest);
    expect(addressDigests(keyring, 'brand', 'b@example.com')[0]).not.toBe(digest);
    expect(addressDigests(rotating, 'brand', 'a@example.com')[1]).toBe(digest);
    expect(addressDigests(rotating, 'brand', 'a@example.com')[0]).not.toBe(digest);
  });
});

describe('limitedAddress', () => {
  it.each([
    ['mona+shop@acme.test', 'mona@acme.test'],
    ['mona+a+b@acme.test', 'mona@acme.test'],
    ['mona@acme.test', 'mona@acme.test'],
    ['+mona@acme.test', '+mona@acme.test'],
    ['mona@a+b.test', 'mona@a+b.test'],
  ])('counts %s as %s', (address, counted) => {
    expect(limitedAddress(address)).toBe(counted);
  });
});

describe('the limits', () => {
  it('are the ones DOMAIN-RULES §22 states', () => {
    const rule = ({ limit, windowSeconds }: { limit: number; windowSeconds: number }) => [
      limit,
      windowSeconds,
    ];

    expect({
      codeMinutes: CODE_TTL_MS / 60_000,
      proofMinutes: PROOF_TTL_MS / 60_000,
      attempts: CODE_ATTEMPTS,
      codes: CONVERSATION_CODE_LIMIT,
      wrong: CONVERSATION_WRONG_LIMIT,
      visitor: rule(CODE_VISITOR_RULE),
      ip: rule(CODE_IP_RULE),
      addressFromOneIp: rule(CODE_ADDRESS_IP_RULE),
      addressFromOneVisitor: rule(CODE_ADDRESS_VISITOR_RULE),
      address: rule(CODE_ADDRESS_RULE),
      addressDay: rule(CODE_ADDRESS_DAY_RULE),
      brand: rule(CODE_BRAND_RULE),
      brandDay: rule(CODE_BRAND_DAY_RULE),
      wrongFromOneIp: rule(CODE_WRONG_IP_RULE),
      wrongBrandDay: rule(CODE_WRONG_BRAND_RULE),
    }).toEqual({
      codeMinutes: 10,
      proofMinutes: 30,
      attempts: 5,
      codes: 5,
      wrong: 10,
      visitor: [5, 3_600],
      ip: [20, 3_600],
      addressFromOneIp: [3, 3_600],
      addressFromOneVisitor: [3, 3_600],
      address: [5, 3_600],
      addressDay: [10, 86_400],
      brand: [300, 3_600],
      brandDay: [2_000, 86_400],
      wrongFromOneIp: [30, 3_600],
      wrongBrandDay: [300, 86_400],
    });
  });
});
