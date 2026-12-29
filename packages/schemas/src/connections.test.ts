import { describe, expect, it } from 'vitest';
import {
  connectionCreateRequestSchema,
  connectionTestRequestSchema,
  connectionUpdateRequestSchema,
  recordFieldSchema,
  sallaAuthorizeEventSchema,
  sallaEventSchema,
  wooCommerceCallbackSchema,
  zidTokenSchema,
} from './connections.js';

const create = { kind: 'custom', name: 'Booking system', baseUrl: 'https://api.example.com/x' };

describe('the connection requests', () => {
  it('accepts an own system', () => {
    expect(connectionCreateRequestSchema.safeParse(create).success).toBe(true);
  });

  it.each([
    ['a user name in the address', { baseUrl: 'https://user@api.example.com' }],
    ['a password in the address', { baseUrl: 'https://:pw@api.example.com' }],
    ['a token in the query string', { baseUrl: 'https://api.example.com/x?key=abc' }],
    ['a fragment', { baseUrl: 'https://api.example.com/x#abc' }],
    ['another scheme', { baseUrl: 'ftp://api.example.com' }],
    ['a shop with no connector yet', { kind: 'shopify' }],
    ['a secret chosen at creation', { secret: 'x'.repeat(40) }],
    ['a name past the column', { name: 'x'.repeat(61) }],
  ])('refuses %s', (_name, change) => {
    expect(connectionCreateRequestSchema.safeParse({ ...create, ...change }).success).toBe(false);
  });

  it('refuses a short replacement secret, and a status nobody may set', () => {
    expect(connectionUpdateRequestSchema.safeParse({ secret: 'short' }).success).toBe(false);
    expect(connectionUpdateRequestSchema.safeParse({ status: 'connected' }).success).toBe(false);
    expect(connectionUpdateRequestSchema.safeParse({ confirm: false }).success).toBe(false);
  });
});

describe('a record’s field', () => {
  const field = { label: 'Total', value: 'USD 1.00' };

  it('may name itself with a key Helpdock translates, and no other', () => {
    expect(recordFieldSchema.parse({ ...field, key: 'total' }).key).toBe('total');
    expect(recordFieldSchema.safeParse({ ...field, key: 'margin' }).success).toBe(false);
  });
});

const key = `ck_${'0'.repeat(40)}`;
const secret = `cs_${'1'.repeat(40)}`;

describe('connecting a WooCommerce shop', () => {
  const shop = { kind: 'woocommerce', baseUrl: 'https://shop.example.com/store' };

  it('needs an address alone, or an address with a pasted key and secret', () => {
    expect(connectionCreateRequestSchema.safeParse(shop).success).toBe(true);
    expect(
      connectionCreateRequestSchema.safeParse({
        ...shop,
        consumerKey: key,
        consumerSecret: secret,
      }).success,
    ).toBe(true);
  });

  it.each([
    ['a key without its secret', { consumerKey: key }],
    ['a secret without its key', { consumerSecret: secret }],
    ['the two swapped', { consumerKey: secret, consumerSecret: key }],
    ['half a key', { consumerKey: 'ck_123', consumerSecret: secret }],
  ])('refuses %s', (_name, pasted) => {
    expect(connectionCreateRequestSchema.safeParse({ ...shop, ...pasted }).success).toBe(false);
  });

  const posted = {
    key_id: 4,
    user_id: 'ref',
    consumer_key: key,
    consumer_secret: secret,
    key_permissions: 'read',
  };

  it('takes what the shop posts, for a key that can only read', () => {
    expect(wooCommerceCallbackSchema.safeParse(posted).success).toBe(true);
    expect(wooCommerceCallbackSchema.safeParse({ ...posted, key_id: '4' }).success).toBe(true);
  });

  it.each(['write', 'read_write', ''])('refuses the permission "%s"', (key_permissions) => {
    expect(wooCommerceCallbackSchema.safeParse({ ...posted, key_permissions }).success).toBe(false);
  });
});

describe('pasting a Zid app’s tokens', () => {
  it.each([
    ['Bearer eyJ0.eyJ1.c2ln', 'eyJ0.eyJ1.c2ln'],
    ['  plain-token\n', 'plain-token'],
  ])('takes %j as %s', (pasted, token) => {
    expect(zidTokenSchema.parse(pasted)).toBe(token);
  });

  it.each(['', 'Bearer ', 'two words', 'line\r\nX-Injected: 1'])('refuses %j', (pasted) => {
    expect(zidTokenSchema.safeParse(pasted).success).toBe(false);
  });
});

describe('the test request', () => {
  it.each([
    { kind: 'email', value: 'sara@example.com' },
    { kind: 'phone', value: '+966501234567' },
    { kind: 'externalId', value: 'u_42' },
  ])('takes one $kind', (body) => {
    expect(connectionTestRequestSchema.safeParse(body).success).toBe(true);
  });

  it.each([
    { kind: 'email', value: 'sara' },
    { kind: 'phone', value: '0501234567' },
    { kind: 'externalId', value: ' ' },
    { kind: 'name', value: 'Sara' },
  ])('refuses the $kind "$value"', (body) => {
    expect(connectionTestRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('Salla’s authorize event', () => {
  const data = {
    access_token: 'access',
    refresh_token: 'refresh',
    expires: 1_900_000_000,
    token_type: 'bearer',
  };
  const event = { event: 'app.store.authorize', merchant: 42, created_at: '2026-12-29', data };

  it('reads `expires` written as digits too', () => {
    const parsed = sallaAuthorizeEventSchema.parse({
      ...event,
      data: { ...data, expires: '1900000000' },
    });

    expect(parsed.data.expires).toBe(1_900_000_000);
  });

  it('reads any event far enough to know whether to ignore it', () => {
    expect(sallaEventSchema.parse({ event: 'app.updated', merchant: 'x', data: [] })).toEqual({
      event: 'app.updated',
    });
  });

  it.each([
    ['another event', { event: 'app.installed' }],
    ['a merchant that is not a number', { merchant: '42' }],
    ['no access token', { data: { ...data, access_token: undefined } }],
    ['another kind of token', { data: { ...data, token_type: 'mac' } }],
  ])('refuses %s', (_name, change) => {
    expect(sallaAuthorizeEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  });
});
