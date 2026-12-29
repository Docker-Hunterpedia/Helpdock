import type { ConnectionErrorCode } from '@helpdock/schemas';

/**
 * The only failure a connector reports. It carries a fixed code and nothing
 * else: not the identifier asked for, not the system's answer, not the address.
 */
export class ConnectionError extends Error {
  readonly code: ConnectionErrorCode;

  constructor(code: ConnectionErrorCode) {
    super(`Connected system look-up failed: ${code}`);
    this.name = 'ConnectionError';
    this.code = code;
  }
}
