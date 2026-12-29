import { createHmac, hkdfSync, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Keyring } from '@helpdock/config';
import type { RateLimitRule } from '../auth/rate-limit.js';

/**
 * The one-time code a chat emails (M24-13, DOMAIN-RULES §22): how it is made,
 * what is stored of it, and every limit on it.
 *
 * A six-digit code has a million values, so a plain hash of it is as good as
 * the code. Only a keyed digest is stored, under a key derived from
 * `APP_MASTER_KEY` and bound to the row, its conversation and its visitor.
 */

export const CODE_TTL_MS = 10 * 60 * 1000;
export const PROOF_TTL_MS = 30 * 60 * 1000;

/** Wrong entries one code survives. */
export const CODE_ATTEMPTS = 5;
/** Codes one conversation may ask for, ever. */
export const CONVERSATION_CODE_LIMIT = 5;
/** Wrong entries one conversation may make, over all its codes. */
export const CONVERSATION_WRONG_LIMIT = 10;

export const CODE_VISITOR_RULE: RateLimitRule = {
  bucket: 'widget-code-visitor',
  limit: 5,
  windowSeconds: 3_600,
};
export const CODE_IP_RULE: RateLimitRule = {
  bucket: 'widget-code-ip',
  limit: 20,
  windowSeconds: 3_600,
};
/*
 * Over any of the limits below the answer is the same and no email is queued.
 * They are charged narrowest first, so a source that has used up its own share
 * of an address takes nothing more from the address, and a day's window is
 * charged only when the hour's allows.
 */

/** One IP asking for one address, so one source cannot use the address up. */
export const CODE_ADDRESS_IP_RULE: RateLimitRule = {
  bucket: 'widget-code-address-ip',
  limit: 3,
  windowSeconds: 3_600,
};
export const CODE_ADDRESS_VISITOR_RULE: RateLimitRule = {
  bucket: 'widget-code-address-visitor',
  limit: 3,
  windowSeconds: 3_600,
};
export const CODE_ADDRESS_RULE: RateLimitRule = {
  bucket: 'widget-code-address',
  limit: 5,
  windowSeconds: 3_600,
};
export const CODE_ADDRESS_DAY_RULE: RateLimitRule = {
  bucket: 'widget-code-address-day',
  limit: 10,
  windowSeconds: 86_400,
};

/** Code emails one brand sends. */
export const CODE_BRAND_RULE: RateLimitRule = {
  bucket: 'widget-code-brand',
  limit: 300,
  windowSeconds: 3_600,
};
export const CODE_BRAND_DAY_RULE: RateLimitRule = {
  bucket: 'widget-code-brand-day',
  limit: 2_000,
  windowSeconds: 86_400,
};

/** Wrong entries; over either, a person takes the conversation. */
export const CODE_WRONG_IP_RULE: RateLimitRule = {
  bucket: 'widget-code-wrong-ip',
  limit: 30,
  windowSeconds: 3_600,
};
/** While a brand is over this one, the assistant also makes no new offers. */
export const CODE_WRONG_BRAND_RULE: RateLimitRule = {
  bucket: 'widget-code-wrong-brand',
  limit: 300,
  windowSeconds: 86_400,
};

/**
 * The address the limits count: `name+tag@` reaches the mailbox of `name@`, so
 * it spends the same budget. Never what is looked up.
 */
export const limitedAddress = (address: string): string =>
  address.replace(/^([^+@]+)\+[^@]*@/, '$1@');

/** What a row that sends no email is made of: never six digits, so never matched. */
export const unenterableCode = (): string => `unsent:${randomUUID()}`;

export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

const ARABIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;

/** The six digits somebody typed or pasted, in any of the three digit sets; null otherwise. */
export const normaliseCode = (typed: string): string | null => {
  const digits = typed
    .replace(/[\s\u200e\u200f\u2066-\u2069-]/g, '')
    .replace(/[٠-٩۰-۹]/g, (digit) => {
      const point = digit.charCodeAt(0);
      return String(point - (point >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_ZERO));
    });
  return /^\d{6}$/.test(digits) ? digits : null;
};

const derived = (master: Buffer, info: string): Buffer =>
  Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));

const hmac = (key: Buffer, parts: readonly string[]): string =>
  createHmac('sha256', key).update(parts.join('\n')).digest('base64url');

/** What a code digest is bound to: no row's digest verifies anywhere else. */
export interface CodeBinding {
  readonly id: string;
  readonly brandId: string;
  readonly ticketId: string;
  readonly visitorId: string;
}

const digestWith = (master: Buffer, binding: CodeBinding, code: string): string =>
  hmac(derived(master, 'helpdock:widget:email-code'), [
    'code',
    binding.id,
    binding.brandId,
    binding.ticketId,
    binding.visitorId,
    code,
  ]);

export const codeDigest = (keyring: Keyring, binding: CodeBinding, code: string): string =>
  digestWith(keyring.current.key, binding, code);

const masters = (keyring: Keyring): readonly Buffer[] => [
  keyring.current.key,
  ...(keyring.previous === undefined ? [] : [keyring.previous.key]),
];

const sameText = (left: string, right: string): boolean =>
  left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));

/** Under the current key, or the previous one while a rotation is under way. */
export const codeMatches = (
  keyring: Keyring,
  binding: CodeBinding,
  code: string,
  stored: string,
): boolean => masters(keyring).some((key) => sameText(digestWith(key, binding, code), stored));

/**
 * The digests an address has in one brand, the current key's first. An answer
 * remembers the first; a proof holds any of them, so a key rotation in progress
 * hides nothing.
 */
export const addressDigests = (
  keyring: Keyring,
  brandId: string,
  address: string,
): readonly [string, ...string[]] => {
  const [current, ...rest] = masters(keyring).map((key) =>
    hmac(derived(key, 'helpdock:widget:email-address'), [brandId, address]),
  );
  /* c8 ignore next 3 -- a keyring always has a current key. */
  if (current === undefined) {
    throw new Error('The keyring is empty');
  }
  return [current, ...rest];
};
