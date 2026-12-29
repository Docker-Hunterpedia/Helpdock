import { CONNECTION_SECRET_MIN } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import { addressProblem, newSigningSecret } from './forms.js';

describe('addressProblem', () => {
  it.each([
    ['https://api.example.com/records', null],
    ['  https://api.example.com  ', null],
    ['http://api.example.com', 'insecure'],
    ['api.example.com', 'invalid'],
    ['https://user:pass@api.example.com', 'invalid'],
    ['https://api.example.com?token=1', 'invalid'],
    ['https://api.example.com#x', 'invalid'],
  ])('%s', (address, problem) => {
    expect(addressProblem(address)).toBe(problem);
  });
});

describe('newSigningSecret', () => {
  it('is long enough for the api, and new each time', () => {
    const secret = newSigningSecret();

    expect(secret.length).toBeGreaterThanOrEqual(CONNECTION_SECRET_MIN);
    expect(newSigningSecret()).not.toBe(secret);
  });
});
