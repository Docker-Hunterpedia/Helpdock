import { describe, expect, it } from 'vitest';
import { connectionCreateRequestSchema, connectionUpdateRequestSchema } from './connections.js';

const create = { kind: 'custom', name: 'Booking system', baseUrl: 'https://api.example.com/x' };

describe('the connection requests', () => {
  it('accepts an own system', () => {
    expect(connectionCreateRequestSchema.safeParse(create).success).toBe(true);
  });

  it.each([
    ['a user name in the address', { baseUrl: 'https://user@api.example.com' }],
    ['a password in the address', { baseUrl: 'https://:pw@api.example.com' }],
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
