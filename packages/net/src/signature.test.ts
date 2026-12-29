import { describe, expect, it } from 'vitest';
import { signRequest, verifyRequestSignature } from './signature.js';

const secret = 'whsec_test';
const body = '{"a":"سارة"}';
const header = signRequest(secret, 1_000, body);

describe('the request signature', () => {
  it('is accepted with the same secret, body and a recent time', () => {
    expect(verifyRequestSignature({ secret, header, body, nowSeconds: 1_300 })).toBe(true);
  });

  it.each([
    ['another secret', { secret: 'whsec_other' }],
    ['a changed body', { body: '{}' }],
    ['a replay after the tolerance', { nowSeconds: 1_301 }],
    ['a header with no timestamp', { header: 'v1=00' }],
    ['a header with no signature', { header: 't=1000' }],
  ])('is refused for %s', (_name, change) => {
    expect(verifyRequestSignature({ secret, header, body, nowSeconds: 1_000, ...change })).toBe(
      false,
    );
  });
});
