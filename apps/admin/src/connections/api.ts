import type { ConnectionsRefusal, CustomerRecords } from '@helpdock/schemas';

/**
 * Connected systems (M24-07, M24-08): the customer records of a ticket or a
 * contact. `MockConnectionsApi` is the fixture the unit tests and the mock
 * Playwright projects run against; `HttpConnectionsApi` is the real service.
 */
export interface ConnectionsApi {
  /** `number` is "Find by order number", which needs the write permission. */
  ticketRecords(brandId: string, ticketId: string, number?: string): Promise<CustomerRecords>;
  contactRecords(brandId: string, contactId: string, number?: string): Promise<CustomerRecords>;
}

export class ConnectionsError extends Error {
  readonly reason: ConnectionsRefusal;
  /** What the name resolved to, for `connection-destination-blocked`. */
  readonly address: string | undefined;

  constructor(reason: ConnectionsRefusal, address?: string) {
    super(`connections: ${reason}`);
    this.name = 'ConnectionsError';
    this.reason = reason;
    this.address = address;
  }
}

export const isConnectionsError = (error: unknown): error is ConnectionsError =>
  error instanceof ConnectionsError;
