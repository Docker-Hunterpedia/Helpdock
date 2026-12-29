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

  it('sends a change to one connection and reads it back', async () => {
    const connection = {
      id: '0192d4e0-4c0a-7000-8000-000000000001',
      kind: 'custom',
      name: 'Booking system',
      baseUrl: 'https://api.example.com/',
      status: 'connected',
      lastErrorCode: null,
      externalIdIsCustomerId: false,
      showToAgents: true,
      useInAutoReply: false,
      departmentIds: [],
      searchesBy: ['email'],
      lastLookupAt: null,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    const fetchMock = respond(200, connection);

    await expect(
      new HttpConnectionsApi().updateConnection('brand', 'id', { confirm: true }),
    ).resolves.toEqual(connection);
    expect(fetchMock.mock.calls[0]).toMatchObject([
      '/api/brands/brand/connections/id',
      { method: 'PATCH', body: '{"confirm":true}' },
    ]);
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
