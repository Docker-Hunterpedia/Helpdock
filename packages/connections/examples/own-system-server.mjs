// A small own system for Helpdock's customer look-ups (docs/guides/connections.md).
// Node only, no dependencies:
//
//   HELPDOCK_SECRET=whsec_... node own-system-server.mjs
//
// Put it behind HTTPS (a reverse proxy) before adding its address in Helpdock.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const TOLERANCE_SECONDS = 300;
const MAX_REQUEST_BYTES = 16 * 1024;

/** Replace with a query of your own database. `owner` says whose each order is. */
const ORDERS = [
  {
    owner: { externalId: 'u_42', email: 'sara@example.com', phone: '+966501234567' },
    record: {
      id: '2041',
      type: 'Order',
      title: '#2041',
      status: 'Shipped',
      date: '2026-12-21T09:30:00Z',
      url: 'https://shop.example.com/admin/orders/2041',
      fields: [
        { label: 'Carrier', value: 'Aramex', audience: 'customer' },
        { label: 'Margin', value: '12%', audience: 'agent' },
      ],
    },
  },
];

export function verifySignature(secret, header, body, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parts = Object.fromEntries(
    String(header ?? '')
      .split(',')
      .map((part) => part.split('=', 2).map((piece) => piece.trim())),
  );
  const timestamp = Number(parts.t);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();
  const given = Buffer.from(parts.v1 ?? '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const isCustomers = (owner, customer) =>
  Object.entries(customer).some(([kind, identifier]) => {
    const asked = identifier.value;
    return kind === 'email'
      ? owner.email?.toLowerCase() === asked.toLowerCase()
      : owner[kind] === asked;
  });

export function findRecords({ purpose, customer, recordNumber }) {
  const byNumber = recordNumber?.replace(/^#/, '');
  return (
    ORDERS.filter(({ owner, record }) => {
      if (byNumber === undefined) {
        return isCustomers(owner, customer);
      }
      // By number: staff may see anyone's order, the assistant only the customer's own.
      return record.id === byNumber && (purpose === 'agent' || isCustomers(owner, customer));
    })
      .slice(0, 20)
      // `customer` lets Helpdock check the order really is this customer's.
      .map(({ owner, record }) => ({ ...record, customer: owner }))
  );
}

export function createExampleServer(secret) {
  return createServer((request, response) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const answer = (status, value) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      if (request.method !== 'POST') {
        answer(405, { error: 'POST only' });
        return;
      }
      // Verify the raw bytes, before parsing them.
      if (!verifySignature(secret, request.headers['x-helpdock-signature'], body)) {
        answer(401, { error: 'bad signature' });
        return;
      }
      try {
        answer(200, { records: findRecords(JSON.parse(body)) });
      } catch {
        answer(400, { error: 'bad request' });
      }
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const secret = process.env.HELPDOCK_SECRET;
  if (!secret) {
    console.error('Set HELPDOCK_SECRET to the signing secret Helpdock showed.');
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 8787);
  createExampleServer(secret).listen(port, () => {
    console.log(`Listening on http://localhost:${port}`);
  });
}
