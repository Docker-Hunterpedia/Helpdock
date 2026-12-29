import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { SafeFetchError, signRequest, verifyRequestSignature } from '@helpdock/net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExampleServer, verifySignature } from '../examples/own-system-server.mjs';
import type { LookupQuery } from './connector.js';
import type { ConnectionFetch } from './http.js';
import { lookUpRecords } from './lookup.js';
import { createOwnSystemConnector, OWN_SYSTEM_MAX_BYTES } from './own-system.js';

const URL_ = 'https://shop.example.com/helpdock';
const SECRET = 'whsec_test_secret_of_enough_length_0000';
const signedWith = (secret: string) => ({ read: async () => ({ secret, expiresAt: null }) });

const query = (changes: Partial<LookupQuery> = {}): LookupQuery => ({
  purpose: 'agent',
  customer: { email: { value: 'sara@example.com', verified: false } },
  recordNumber: null,
  limit: 20,
  ...changes,
});

const wire = {
  id: '2041',
  type: 'Order',
  title: '#2041',
  status: 'Shipped',
  date: '2026-12-21T09:30:00Z',
};

const answering =
  (body: unknown, status = 200): ConnectionFetch =>
  async (url) => ({
    status,
    headers: {},
    body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    url,
    redirects: [],
  });

const find = (fetch: ConnectionFetch, url = URL_, signal = AbortSignal.timeout(1000)) =>
  createOwnSystemConnector({ url, credentials: signedWith(SECRET), transport: { fetch } }).find(
    query(),
    signal,
  );

describe('the signature test vectors', () => {
  const { secret, vectors } = JSON.parse(
    readFileSync(new URL('../fixtures/signature-vectors.json', import.meta.url), 'utf8'),
  ) as {
    secret: string;
    vectors: { name: string; timestamp: number; body: string; header: string }[];
  };

  it.each(vectors)('hold for $name', ({ timestamp, body, header }) => {
    expect(signRequest(secret, timestamp, body)).toBe(header);
    expect(verifyRequestSignature({ secret, header, body, nowSeconds: timestamp })).toBe(true);
    expect(verifySignature(secret, header, body, timestamp)).toBe(true);
    expect(verifySignature(secret, header, `${body} `, timestamp)).toBe(false);
  });
});

describe('the own-system request', () => {
  it('is the contract body, signed over those bytes, with no redirects and a 64 KB cap', async () => {
    const sent: Parameters<ConnectionFetch>[] = [];
    const connector = createOwnSystemConnector({
      url: URL_,
      credentials: signedWith(SECRET),
      now: () => new Date('2027-01-01T00:00:00Z'),
      transport: {
        fetch: (...request) => {
          sent.push(request);
          return answering({ records: [] })(...request);
        },
      },
    });

    await connector.find(query(), AbortSignal.timeout(1000));

    const [url, init, policy] = sent[0] ?? [];
    expect(url).toBe(URL_);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      version: 1,
      purpose: 'agent',
      customer: { email: { value: 'sara@example.com', verified: false } },
      recordNumber: null,
    });
    expect(init?.headers?.['x-helpdock-signature']).toBe(
      signRequest(SECRET, 1_798_761_600, String(init?.body)),
    );
    expect(policy).toMatchObject({ maxRedirects: 0, maxBodyBytes: OWN_SYSTEM_MAX_BYTES });
  });

  it('is never made over plain http', async () => {
    await expect(find(answering({ records: [] }), 'http://shop.example.com')).rejects.toMatchObject(
      { code: 'blocked_destination' },
    );
  });
});

describe('the own-system answer', () => {
  it('reads records, their owner, and marks an untagged field as staff only', async () => {
    const found = await find(
      answering({
        records: [
          {
            ...wire,
            fields: [{ label: 'Margin', value: '12%' }],
            customer: { email: 'sara@example.com' },
            secretNote: 'dropped',
          },
          { ...wire, id: '7' },
        ],
      }),
    );

    expect(found.records).toEqual([
      {
        record: {
          ...wire,
          url: null,
          fields: [{ label: 'Margin', value: '12%', audience: 'agent' }],
        },
        owner: { email: 'sara@example.com' },
      },
      { record: { ...wire, id: '7', url: null, fields: [] }, owner: null },
    ]);
  });

  it('keeps an own system’s label: a key it sends is dropped', async () => {
    const found = await find(
      answering({
        records: [
          {
            ...wire,
            fields: [
              { key: 'total', label: 'Deposit', value: '10' },
              { key: 'no-such-key', label: 'Room', value: '4' },
            ],
          },
        ],
      }),
    );

    expect(found.records[0]?.record.fields).toEqual([
      { label: 'Deposit', value: '10', audience: 'agent' },
      { label: 'Room', value: '4', audience: 'agent' },
    ]);
  });

  it.each([
    ['not JSON', '<html>'],
    ['no records list', { orders: [] }],
    ['21 records', { records: Array.from({ length: 21 }, () => wire) }],
    ['a script as the link', { records: [{ ...wire, url: 'javascript:alert(1)' }] }],
    ['a date that is not one', { records: [{ ...wire, date: 'yesterday' }] }],
    [
      'an unknown audience',
      { records: [{ ...wire, fields: [{ label: 'a', value: 'b', audience: 'all' }] }] },
    ],
  ])('is refused as a whole for %s', async (_name, body) => {
    await expect(find(answering(body))).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it.each([
    ['a misspelt owner key', { Email: 'sara@example.com' }],
    ['an owner naming nobody', {}],
    ['an owner with nothing that was sent', { externalId: 'u_42' }],
    ['a national phone number', { email: 'sara@example.com', phone: '0501234567' }],
  ])('is an error, never "no records", for %s', async (_name, customer) => {
    await expect(find(answering({ records: [{ ...wire, customer }] }))).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it.each([
    [401, 'auth_failed'],
    [403, 'auth_failed'],
    [429, 'rate_limited'],
    [302, 'server_error'],
    [500, 'server_error'],
  ])('answers %i as %s, never as no records', async (status, code) => {
    await expect(find(answering({ records: [] }, status))).rejects.toMatchObject({ code });
  });

  it.each([
    ['body-too-large', 'response_too_large'],
    ['timeout', 'timeout'],
    ['destination-blocked', 'blocked_destination'],
    ['too-many-redirects', 'invalid_response'],
    ['network-error', 'unreachable'],
  ] as const)('reports a %s fetch failure as %s without its details', async (fetchCode, code) => {
    const failing: ConnectionFetch = async () => {
      throw new SafeFetchError(fetchCode, 'request to https://shop.example.com failed');
    };

    await expect(find(failing)).rejects.toMatchObject({
      code,
      message: `Connected system look-up failed: ${code}`,
    });
  });

  it('reports the shared time budget running out as a timeout', async () => {
    const controller = new AbortController();
    controller.abort(new Error('budget'));
    const aborted: ConnectionFetch = async (_url, init) => {
      throw init.signal?.reason;
    };

    await expect(find(aborted, URL_, controller.signal)).rejects.toMatchObject({
      code: 'timeout',
    });
  });
});

describe('the example server', () => {
  const server = createExampleServer(SECRET);
  let port = 0;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.close();
  });

  /** Stands in for the reverse proxy that gives the example its https address. */
  const proxied: ConnectionFetch = async (url, init) => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
      method: init.method ?? 'GET',
      headers: { ...init.headers },
      body: String(init.body),
    });
    return {
      status: response.status,
      headers: {},
      body: Buffer.from(await response.arrayBuffer()),
      url,
      redirects: [],
    };
  };

  const ask = (changes: Partial<LookupQuery>, secret = SECRET) =>
    lookUpRecords(
      createOwnSystemConnector({
        url: URL_,
        credentials: signedWith(secret),
        transport: { fetch: proxied },
      }),
      query(changes),
      AbortSignal.timeout(2000),
    );

  it('answers the connector with the customer’s order', async () => {
    expect(await ask({})).toMatchObject([{ id: '2041', verified: false }]);
  });

  it('refuses a request signed with another secret', async () => {
    await expect(ask({}, `${SECRET}x`)).rejects.toMatchObject({ code: 'auth_failed' });
  });

  it('gives the assistant a numbered order only when it is the customer’s', async () => {
    const stranger = { email: { value: 'eve@example.com', verified: true } };
    const owner = { email: { value: 'sara@example.com', verified: true } };

    expect(await ask({ purpose: 'assistant', recordNumber: '2041', customer: stranger })).toEqual(
      [],
    );
    expect(await ask({ purpose: 'assistant', recordNumber: '2041', customer: owner })).toHaveLength(
      1,
    );
  });
});
