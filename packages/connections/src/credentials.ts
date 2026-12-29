/**
 * How a connector gets at a connection's credentials, and replaces ones that
 * expire or rotate (Zid, Salla and Shopify tokens).
 */

export interface Credentials {
  /** Opaque to everything but the connector: a key, or its own encoding of tokens. */
  readonly secret: string;
  readonly expiresAt: Date | null;
  /** The single-use refresh token was refused: do not try it again. */
  readonly refused?: boolean;
}

/** How long one refresh may take. It is not the look-up's time budget. */
export const REFRESH_TIMEOUT_MS = 10_000;

/**
 * Asks the vendor for new credentials. Use `signal`, never the look-up's: once
 * the vendor may have spent a single-use token, the answer has to be read and
 * stored. A vendor that refuses (an `invalid_grant`, whatever its status) must
 * be reported as `ConnectionError('auth_failed')`, which marks the connection
 * `needs_auth`.
 */
export type Rotate = (current: Credentials, signal: AbortSignal) => Promise<Credentials>;

export interface CredentialStore {
  /** As the connection was read for this look-up. */
  read(): Promise<Credentials>;
  /**
   * As they are stored now, after waiting for a refresh under way: for a look-up
   * whose tokens a refresh may just have replaced. Refreshes nothing.
   *
   * @throws {ConnectionError}
   */
  latest(): Promise<Credentials>;
  /**
   * Replaces `stale`, running `rotate` at most once however many look-ups ask
   * at the same time, and stores the result. When somebody else has already
   * replaced it, the stored credentials are returned and `rotate` is not run.
   *
   * @throws {ConnectionError}
   */
  refresh(stale: Credentials, rotate: Rotate): Promise<Credentials>;
}
