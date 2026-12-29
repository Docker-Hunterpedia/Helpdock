import {
  SafeFetchError,
  type SafeFetchErrorCode,
  type SafeFetchInit,
  type SafeFetchPolicy,
  type SafeFetchResponse,
  safeFetch,
} from '@helpdock/net';
import type { ConnectionErrorCode } from '@helpdock/schemas';
import { ConnectionError } from './errors.js';
import { LOOKUP_TIMEOUT_MS } from './lookup.js';

/**
 * The outbound request every connector makes (DOMAIN-RULES §13 and §22):
 * `https` only, through `safeFetch`, and no redirect is followed, so neither a
 * credential nor a signed body ever reaches another address.
 */

export type ConnectionFetch = (
  url: string,
  init: SafeFetchInit,
  policy: SafeFetchPolicy,
) => Promise<SafeFetchResponse>;

export interface ConnectionTransport {
  /** `OUTBOUND_ALLOW_CIDRS`, the lookup in tests, and the blocked-attempt log. */
  readonly policy?: SafeFetchPolicy;
  readonly fetch?: ConnectionFetch;
}

const ERROR_BY_FETCH_CODE: Readonly<Record<SafeFetchErrorCode, ConnectionErrorCode>> = {
  'host-not-allowed': 'blocked_destination',
  'invalid-url': 'blocked_destination',
  'scheme-not-allowed': 'blocked_destination',
  'credentials-in-url': 'blocked_destination',
  'port-not-allowed': 'blocked_destination',
  'destination-blocked': 'blocked_destination',
  'dns-failure': 'unreachable',
  'network-error': 'unreachable',
  timeout: 'timeout',
  'body-too-large': 'response_too_large',
  'too-many-redirects': 'invalid_response',
  'redirect-blocked': 'invalid_response',
};

const errorForStatus = (status: number): ConnectionErrorCode => {
  if (status === 401 || status === 403) {
    return 'auth_failed';
  }
  return status === 429 ? 'rate_limited' : 'server_error';
};

const failureFor = (error: unknown, signal: AbortSignal): unknown => {
  if (error instanceof SafeFetchError) {
    return new ConnectionError(ERROR_BY_FETCH_CODE[error.code], { unsent: error.unsent });
  }
  // `safeFetch` throws the caller's own abort reason when the shared budget ends.
  return signal.aborted ? new ConnectionError('timeout') : error;
};

/** `undefined` when the body is not JSON. */
const parsed = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
};

/** The parsed JSON of a 2xx answer. @throws {ConnectionError} */
export const requestJson = async (
  url: string,
  init: SafeFetchInit,
  {
    transport: { policy = {}, fetch: guardedFetch = safeFetch },
    maxBodyBytes,
    signal,
    timeoutMs = LOOKUP_TIMEOUT_MS,
    errorFor,
  }: {
    readonly transport: ConnectionTransport;
    readonly maxBodyBytes: number;
    readonly signal: AbortSignal;
    /** A token refresh has longer than a look-up (`REFRESH_TIMEOUT_MS`). */
    readonly timeoutMs?: number;
    /**
     * What a failed answer means here, where a vendor differs. Reads the status
     * and the parsed body, of which nothing may be kept or logged.
     */
    readonly errorFor?: (status: number, body: unknown) => ConnectionErrorCode | undefined;
  },
): Promise<unknown> => {
  if (URL.parse(url)?.protocol !== 'https:') {
    throw new ConnectionError('blocked_destination');
  }

  let response: SafeFetchResponse;
  try {
    response = await guardedFetch(
      url,
      { ...init, signal },
      { ...policy, maxRedirects: 0, maxBodyBytes, totalTimeoutMs: timeoutMs },
    );
  } catch (error) {
    throw failureFor(error, signal);
  }

  if (response.status < 200 || response.status >= 300) {
    throw new ConnectionError(
      errorFor?.(response.status, parsed(response.body)) ?? errorForStatus(response.status),
    );
  }
  const body = parsed(response.body);
  if (body === undefined) {
    throw new ConnectionError('invalid_response');
  }
  return body;
};
