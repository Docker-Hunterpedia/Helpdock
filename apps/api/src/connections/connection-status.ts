import type { ExternalConnectionRow } from '@helpdock/db';
import type { ConnectionErrorCode } from '@helpdock/schemas';
import type { LookupOutcome } from './lookup.service.js';

/** Codes that say something about this request or this customer, not the system. */
const NOT_THE_SYSTEMS_FAULT: ReadonlySet<ConnectionErrorCode> = new Set([
  'no_identifier',
  'rate_limited',
  'unsupported',
]);

type StatusChange = Pick<ExternalConnectionRow, 'status' | 'lastErrorCode'>;

/**
 * What an answer from the system does to its connection, or `undefined` for
 * nothing. An answer means it works; a refused key means it needs attention.
 * Any other failure marks it only when the admin asked (`test`): one slow
 * answer on a ticket is not a broken connection. A `pending` connection stays
 * pending until it is confirmed.
 */
export const statusAfter = (
  { status, lastErrorCode }: StatusChange,
  outcome: LookupOutcome,
  { test }: { readonly test: boolean },
): StatusChange | undefined => {
  if (outcome.status === 'error' && NOT_THE_SYSTEMS_FAULT.has(outcome.code)) {
    return undefined;
  }
  if (outcome.status === 'error' && outcome.code !== 'auth_failed' && !test) {
    return undefined;
  }

  const code = outcome.status === 'error' ? outcome.code : null;
  const failed = code === 'auth_failed' ? 'needs_auth' : 'error';
  const next = status === 'pending' ? 'pending' : code === null ? 'connected' : failed;

  return next === status && code === lastErrorCode
    ? undefined
    : { status: next, lastErrorCode: code };
};
