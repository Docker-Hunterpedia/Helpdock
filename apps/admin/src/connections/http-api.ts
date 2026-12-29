import {
  type Connection,
  type ConnectionApprovalLink,
  type ConnectionApprovalState,
  type ConnectionCreated,
  type ConnectionCreateRequest,
  type ConnectionList,
  type ConnectionShop,
  type ConnectionTestRequest,
  type ConnectionTestResult,
  type ConnectionUpdateRequest,
  type CustomerRecords,
  connectionApprovalLinkSchema,
  connectionApprovalStateSchema,
  connectionCreatedSchema,
  connectionListSchema,
  connectionSchema,
  connectionShopSchema,
  connectionTestResultSchema,
  customerRecordsSchema,
  type SallaAddress,
  type SallaState,
  sallaAddressSchema,
  sallaStateSchema,
} from '@helpdock/schemas';
import { HttpTransport } from '../auth/http-transport.js';
import type { ConnectionsApi } from './api.js';

/** The real service, on the app's shared {@link HttpTransport}. */
export class HttpConnectionsApi implements ConnectionsApi {
  readonly #transport: HttpTransport;

  constructor(transport: HttpTransport = new HttpTransport()) {
    this.#transport = transport;
  }

  async connections(brandId: string): Promise<ConnectionList> {
    return connectionListSchema.parse(
      await this.#transport.request('GET', this.#connections(brandId)),
    );
  }

  async createConnection(
    brandId: string,
    request: ConnectionCreateRequest,
  ): Promise<ConnectionCreated> {
    return connectionCreatedSchema.parse(
      await this.#transport.request('POST', this.#connections(brandId), request),
    );
  }

  async approveConnection(brandId: string, connectionId: string): Promise<ConnectionApprovalLink> {
    return connectionApprovalLinkSchema.parse(
      await this.#transport.request('POST', `${this.#connection(brandId, connectionId)}/approval`),
    );
  }

  async connectionApproval(
    brandId: string,
    connectionId: string,
  ): Promise<ConnectionApprovalState> {
    return connectionApprovalStateSchema.parse(
      await this.#transport.request('GET', `${this.#connection(brandId, connectionId)}/approval`),
    );
  }

  async sallaAddress(brandId: string): Promise<SallaAddress> {
    return sallaAddressSchema.parse(
      await this.#transport.request('POST', `${this.#connections(brandId)}/salla-address`),
    );
  }

  async sallaState(brandId: string, connectionId: string): Promise<SallaState> {
    return sallaStateSchema.parse(
      await this.#transport.request('GET', `${this.#connection(brandId, connectionId)}/salla`),
    );
  }

  async connectionShop(brandId: string, connectionId: string): Promise<ConnectionShop> {
    return connectionShopSchema.parse(
      await this.#transport.request('POST', `${this.#connection(brandId, connectionId)}/shop`),
    );
  }

  async updateConnection(
    brandId: string,
    connectionId: string,
    request: ConnectionUpdateRequest,
  ): Promise<Connection> {
    return connectionSchema.parse(
      await this.#transport.request('PATCH', this.#connection(brandId, connectionId), request),
    );
  }

  async removeConnection(brandId: string, connectionId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#connection(brandId, connectionId));
  }

  async testConnection(
    brandId: string,
    connectionId: string,
    request: ConnectionTestRequest,
  ): Promise<ConnectionTestResult> {
    return connectionTestResultSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#connection(brandId, connectionId)}/test`,
        request,
      ),
    );
  }

  ticketRecords(brandId: string, ticketId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(brandId, `tickets/${encodeURIComponent(ticketId)}`, number);
  }

  contactRecords(brandId: string, contactId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(brandId, `contacts/${encodeURIComponent(contactId)}`, number);
  }

  #connections(brandId: string): string {
    return `/brands/${encodeURIComponent(brandId)}/connections`;
  }

  #connection(brandId: string, connectionId: string): string {
    return `${this.#connections(brandId)}/${encodeURIComponent(connectionId)}`;
  }

  async #records(brandId: string, about: string, number?: string): Promise<CustomerRecords> {
    const query = number === undefined ? '' : `?number=${encodeURIComponent(number)}`;
    return customerRecordsSchema.parse(
      await this.#transport.request(
        'GET',
        `/brands/${encodeURIComponent(brandId)}/${about}/records${query}`,
      ),
    );
  }
}
