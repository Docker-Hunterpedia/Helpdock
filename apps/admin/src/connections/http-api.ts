import { type CustomerRecords, customerRecordsSchema } from '@helpdock/schemas';
import { HttpTransport } from '../auth/http-transport.js';
import type { ConnectionsApi } from './api.js';

/** The real service, on the app's shared {@link HttpTransport}. */
export class HttpConnectionsApi implements ConnectionsApi {
  readonly #transport: HttpTransport;

  constructor(transport: HttpTransport = new HttpTransport()) {
    this.#transport = transport;
  }

  ticketRecords(brandId: string, ticketId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(brandId, `tickets/${encodeURIComponent(ticketId)}`, number);
  }

  contactRecords(brandId: string, contactId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(brandId, `contacts/${encodeURIComponent(contactId)}`, number);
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
