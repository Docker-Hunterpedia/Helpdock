import { REFUSED_CREDENTIAL_CODES } from '@helpdock/connections';
import type { ExternalConnectionRow } from '@helpdock/db';
import type { ConnectionErrorCode } from '@helpdock/schemas';
import type { LookupOutcome } from './lookup.service.js';

/** Codes that say something about this request or this customer, not the system. */
const NOT_THE_SYSTEMS_FAULT: ReadonlySet<ConnectionErrorCode> = new Set([
  'no_identifier',
  'rate_limited',
  'too_many_to_search',
  'unsupported',
]);

type StatusChange = Pick<ExternalConnectionRow, 'status' | 'lastErrorCode'>;

/**
 * What an answer from the system does to its connection, or `undefined` for
 * nothing. An answer means it works; a refused credential means it needs attention.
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
  const refused = outcome.status === 'error' && REFUSED_CREDENTIAL_CODES.has(outcome.code);
  if (outcome.status === 'error' && !refused && !test) {
    return undefined;
  }

  const code = outcome.status === 'error' ? outcome.code : null;
  const failed = refused ? 'needs_auth' : 'error';
  const next = status === 'pending' ? 'pending' : code === null ? 'connected' : failed;

  return next === status && code === lastErrorCode
    ? undefined
    : { status: next, lastErrorCode: code };
};
