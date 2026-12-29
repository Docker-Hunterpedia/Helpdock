import { describe, expect, it } from 'vitest';
import { statusAfter } from './connection-status.js';

const connected = { status: 'connected', lastErrorCode: null };
const failed = (code: 'auth_failed' | 'timeout' | 'rate_limited' | 'no_identifier') =>
  ({ status: 'error', code }) as const;
const answered = { status: 'empty' } as const;

describe('statusAfter', () => {
  it.each([
    [
      'a refused key',
      connected,
      failed('auth_failed'),
      false,
      { status: 'needs_auth', lastErrorCode: 'auth_failed' },
    ],
    [
      'an answer after a failure',
      { status: 'needs_auth', lastErrorCode: 'auth_failed' },
      answered,
      false,
      connected,
    ],
    ['one slow answer on a ticket', connected, failed('timeout'), false, undefined],
    [
      'a slow answer to the admin’s test',
      connected,
      failed('timeout'),
      true,
      { status: 'error', lastErrorCode: 'timeout' },
    ],
    ['our own rate limit', connected, failed('rate_limited'), true, undefined],
    ['a customer with no identifier', connected, failed('no_identifier'), true, undefined],
    ['an answer from a healthy one', connected, answered, false, undefined],
    [
      'a failing test of a pending one, which stays pending',
      { status: 'pending', lastErrorCode: null },
      failed('auth_failed'),
      true,
      { status: 'pending', lastErrorCode: 'auth_failed' },
    ],
  ])('%s', (_name, connection, outcome, test, expected) => {
    expect(statusAfter(connection, outcome, { test })).toEqual(expected);
  });
});
