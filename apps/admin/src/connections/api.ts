import type {
  Connection,
  ConnectionApprovalLink,
  ConnectionApprovalState,
  ConnectionCreated,
  ConnectionCreateRequest,
  ConnectionList,
  ConnectionShop,
  ConnectionsRefusal,
  ConnectionTestRequest,
  ConnectionTestResult,
  ConnectionUpdateRequest,
  CustomerRecords,
  SallaAddress,
  SallaState,
} from '@helpdock/schemas';

/**
 * Connected systems (M24-07, M24-08): the brand's connections, and the customer
 * records of a ticket or a contact. `MockConnectionsApi` is the fixture the unit tests and the mock
 * Playwright projects run against; `HttpConnectionsApi` is the real service.
 */
export interface ConnectionsApi {
  connections(brandId: string): Promise<ConnectionList>;
  /** The one answer that carries the signing secret, or a shop's approval address. */
  createConnection(brandId: string, request: ConnectionCreateRequest): Promise<ConnectionCreated>;
  /** A new approval address; the earlier one stops working. */
  approveConnection(brandId: string, connectionId: string): Promise<ConnectionApprovalLink>;
  connectionApproval(brandId: string, connectionId: string): Promise<ConnectionApprovalState>;
  /** The id and webhook address of a Salla connection about to be added. */
  sallaAddress(brandId: string): Promise<SallaAddress>;
  /** Whether Salla's keys have arrived. */
  sallaState(brandId: string, connectionId: string): Promise<SallaState>;
  /** The shop's own name, read with the key that would be used. */
  connectionShop(brandId: string, connectionId: string): Promise<ConnectionShop>;
  updateConnection(
    brandId: string,
    connectionId: string,
    request: ConnectionUpdateRequest,
  ): Promise<Connection>;
  removeConnection(brandId: string, connectionId: string): Promise<void>;
  testConnection(
    brandId: string,
    connectionId: string,
    request: ConnectionTestRequest,
  ): Promise<ConnectionTestResult>;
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
