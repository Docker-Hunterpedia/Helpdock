import { describe, expect, it } from 'vitest';
import {
  connectionCreateRequestSchema,
  connectionTestRequestSchema,
  connectionUpdateRequestSchema,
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
