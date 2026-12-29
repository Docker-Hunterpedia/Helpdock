import type { ConnectionErrorCode } from '@helpdock/schemas';

/** The system answered about the credential itself: the admin has to connect again. */
export const REFUSED_CREDENTIAL_CODES: ReadonlySet<ConnectionErrorCode> = new Set([
  'auth_failed',
  'key_can_write',
  'missing_access',
]);

/**
 * The only failure a connector reports. It carries a fixed code and nothing
 * else: not the identifier asked for, not the system's answer, not the address.
 */
export class ConnectionError extends Error {
  readonly code: ConnectionErrorCode;

  /** Nothing of the request reached the system, so it cannot have used a single-use token. */
  readonly unsent: boolean;

  constructor(code: ConnectionErrorCode, { unsent = false } = {}) {
    super(`Connected system look-up failed: ${code}`);
    this.name = 'ConnectionError';
    this.code = code;
    this.unsent = unsent;
  }
}
