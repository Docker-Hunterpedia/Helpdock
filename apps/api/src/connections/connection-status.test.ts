import { describe, expect, it } from 'vitest';
import { statusAfter } from './connection-status.js';

const connected = { status: 'connected', lastErrorCode: null };
const failed = (
  code:
    | 'auth_failed'
    | 'key_can_write'
    | 'missing_access'
    | 'timeout'
    | 'rate_limited'
    | 'no_identifier'
    | 'too_many_to_search',
) => ({ status: 'error', code }) as const;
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
      'a key that was given write access, on a ticket',
      connected,
      failed('key_can_write'),
      false,
      { status: 'needs_auth', lastErrorCode: 'key_can_write' },
    ],
    [
      'a key that lost the access it needs, on a ticket',
      connected,
      failed('missing_access'),
      false,
      { status: 'needs_auth', lastErrorCode: 'missing_access' },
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
    [
      'a customer with more orders than can be searched',
      connected,
      failed('too_many_to_search'),
      true,
      undefined,
    ],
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
