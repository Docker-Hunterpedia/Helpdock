import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../auth/api.js';
import { ConnectionsError } from './api.js';
import { HttpConnectionsApi } from './http-api.js';

const respond = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const refusal = (reason: string) => ({
  error: { code: 'validation_failed', message: 'no', requestId: 'r1', connections: { reason } },
});

describe('HttpConnectionsApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads a ticket’s records, encoding the number typed', async () => {
    const fetchMock = respond(200, { customer: {}, results: [] });

    await new HttpConnectionsApi().ticketRecords('brand', 'ticket', '#20 41&x=1');

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/brands/brand/tickets/ticket/records?number=%2320%2041%26x%3D1',
    );
  });

  it('reads a contact’s records without a query', async () => {
    const fetchMock = respond(200, { customer: {}, results: [] });

    await new HttpConnectionsApi().contactRecords('brand', 'contact');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/brands/brand/contacts/contact/records');
  });

  it('turns a refusal into a ConnectionsError with its reason', async () => {
    respond(400, refusal('connection-contact-anonymised'));

    const failure = await new HttpConnectionsApi()
      .ticketRecords('brand', 'ticket', '1')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ConnectionsError);
    expect(failure).toMatchObject({ reason: 'connection-contact-anonymised' });
  });

  it('keeps a 429 as rate-limited', async () => {
    respond(429, { error: { code: 'rate_limited', message: 'slow down', requestId: 'r1' } });

    const failure = await new HttpConnectionsApi()
      .ticketRecords('brand', 'ticket', '1')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthError);
    expect(failure).toMatchObject({ code: 'rate-limited' });
  });
});
