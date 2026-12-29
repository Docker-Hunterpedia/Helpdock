import type { ConnectionRecords, CustomerRecords, LookedUpRecord } from '@helpdock/schemas';
import { AuthError } from '../auth/api.js';
import { type ConnectionsApi, ConnectionsError } from './api.js';

/**
 * The connected-systems fixture: the cards of `Admin/Ticket-CustomerRecords`.
 *
 * Nothing is connected unless a browser test or a developer asks for it in
 * `localStorage`, so no other screen's tests or screenshots gain a card:
 * {@link MOCK_CONNECTIONS_STORAGE} `seeded`, and
 * {@link MOCK_RECORDS_STORAGE} with a {@link MockRecordsScenario} for what the
 * systems answer.
 *
 * By number: `429` is refused as too many, `#3000` is another customer's
 * record, `#2041` is the customer's, and anything else is not found.
 */
export const MOCK_CONNECTIONS_STORAGE = 'helpdock.mock.connections';
export const MOCK_RECORDS_STORAGE = 'helpdock.mock.records';

export const MOCK_RECORDS_SCENARIOS = [
  'ok',
  'none',
  'unverified',
  'down',
  'needsAuth',
  'two',
  'noIdentifier',
  'anonymised',
  'slow',
  'fail',
] as const;
export type MockRecordsScenario = (typeof MOCK_RECORDS_SCENARIOS)[number];

export interface MockConnectionsOptions {
  readonly seeded?: boolean;
  readonly scenario?: MockRecordsScenario;
}

const stored = (key: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

const EMAIL = 'mona@example.com';
const SHOP = {
  connectionId: '0192d4e0-4c0a-7000-8000-000000000001',
  name: 'Main shop',
  kind: 'woocommerce',
} as const;
const BOOKINGS = {
  connectionId: '0192d4e0-4c0a-7000-8000-000000000003',
  name: 'Booking system',
  kind: 'custom',
} as const;

const record = (
  changes: Pick<LookedUpRecord, 'id' | 'type' | 'title' | 'status' | 'date'> &
    Partial<LookedUpRecord>,
): LookedUpRecord => ({
  url: `https://shop.example.com/admin/orders/${changes.id}`,
  fields: [],
  matched: true,
  verified: true,
  ...changes,
});

const ORDERS: readonly LookedUpRecord[] = [
  record({
    id: '2041',
    type: 'Order',
    title: '#2041',
    status: 'Shipped',
    date: '2026-12-21T09:30:00Z',
    fields: [
      { label: 'Items', value: 'Canvas backpack × 1', audience: 'customer' },
      { label: 'Aramex', value: '3401 7725 90', audience: 'customer' },
      { label: 'Total', value: '$49.00', audience: 'customer' },
    ],
  }),
  record({
    id: '1987',
    type: 'Order',
    title: '#1987',
    status: 'Delivered',
    date: '2026-11-02T12:00:00Z',
  }),
];

const BOOKING = record({
  id: 'B-118',
  type: 'Booking',
  title: 'B-118',
  status: 'Confirmed',
  date: '2027-01-04T15:00:00Z',
  url: 'https://bookings.example.com/B-118',
  fields: [{ label: 'Appointment', value: 'Fitting, 4 Jan at 15:00', audience: 'customer' }],
});

const SLOW_MS = 4_000;

export class MockConnectionsApi implements ConnectionsApi {
  readonly #options: MockConnectionsOptions;

  constructor(options: MockConnectionsOptions = {}) {
    this.#options = options;
  }

  ticketRecords(_brandId: string, _ticketId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(number);
  }

  contactRecords(_brandId: string, _contactId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(number);
  }

  get #seeded(): boolean {
    return this.#options.seeded ?? stored(MOCK_CONNECTIONS_STORAGE) === 'seeded';
  }

  get #scenario(): MockRecordsScenario {
    const named = MOCK_RECORDS_SCENARIOS.find((name) => name === stored(MOCK_RECORDS_STORAGE));
    return this.#options.scenario ?? named ?? 'ok';
  }

  async #records(number: string | undefined): Promise<CustomerRecords> {
    const scenario = this.#scenario;
    if (!this.#seeded) {
      return { customer: {}, results: [] };
    }
    if (scenario === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    }
    if (scenario === 'fail') {
      throw new AuthError('unavailable', { status: 500 });
    }
    const verified = scenario !== 'unverified';
    const customer =
      scenario === 'noIdentifier' || scenario === 'anonymised'
        ? {}
        : { email: { value: EMAIL, verified } };

    if (number !== undefined) {
      return { customer, results: [this.#byNumber(number, scenario, verified)] };
    }
    return { customer, results: this.#results(scenario, verified) };
  }

  #results(scenario: MockRecordsScenario, verified: boolean): ConnectionRecords[] {
    const orders = ORDERS.map((order) => ({ ...order, verified }));
    switch (scenario) {
      case 'none':
        return [{ ...SHOP, status: 'empty' }];
      case 'down':
        return [{ ...SHOP, status: 'error', code: 'timeout' }];
      case 'needsAuth':
        return [{ ...SHOP, status: 'error', code: 'auth_failed' }];
      case 'noIdentifier':
      case 'anonymised':
        return [{ ...SHOP, status: 'error', code: 'no_identifier' }];
      case 'two':
        return [
          { ...SHOP, status: 'records', records: orders },
          { ...BOOKINGS, status: 'records', records: [BOOKING] },
        ];
      default:
        return [{ ...SHOP, status: 'records', records: orders }];
    }
  }

  #byNumber(number: string, scenario: MockRecordsScenario, verified: boolean): ConnectionRecords {
    if (scenario === 'anonymised') {
      throw new ConnectionsError('connection-contact-anonymised');
    }
    if (number === '429') {
      throw new AuthError('rate-limited', { status: 429 });
    }
    const wanted = number.startsWith('#') ? number : `#${number}`;
    const found =
      wanted === '#3000'
        ? record({
            id: '3000',
            type: 'Order',
            title: '#3000',
            status: 'Processing',
            date: '2026-12-28T08:00:00Z',
            matched: false,
            verified: false,
          })
        : ORDERS.find((order) => order.title === wanted);
    return found === undefined
      ? { ...SHOP, status: 'empty' }
      : {
          ...SHOP,
          status: 'records',
          records: [{ ...found, verified: found.matched && verified }],
        };
  }
}
