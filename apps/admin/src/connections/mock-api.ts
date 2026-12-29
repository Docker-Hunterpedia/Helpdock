import {
  type Connection,
  type ConnectionApprovalLink,
  type ConnectionApprovalState,
  type ConnectionCreated,
  type ConnectionCreateRequest,
  type ConnectionList,
  type ConnectionRecords,
  type ConnectionShop,
  type ConnectionTestRequest,
  type ConnectionTestResult,
  type ConnectionUpdateRequest,
  type CustomerRecords,
  type LookedUpRecord,
  MAX_CONNECTIONS_PER_BRAND,
  SALLA_BASE_URL,
  type SallaAddress,
  type SallaState,
  shopifyHost,
  WEBHOOK_SECRET_PREFIX,
  ZID_BASE_URL,
} from '@helpdock/schemas';
import { AuthError } from '../auth/api.js';
import { MOCK_DEPARTMENTS } from '../staff/mock-api.js';
import { type ConnectionsApi, ConnectionsError } from './api.js';

/**
 * The connected-systems fixture: the cards of `Admin/Ticket-CustomerRecords`.
 *
 * Nothing is connected unless a browser test or a developer asks for it in
 * `localStorage`, so no other screen's tests or screenshots gain a card:
 * {@link MOCK_CONNECTIONS_STORAGE} `seeded` (three systems) or `limit` (five), and
 * {@link MOCK_RECORDS_STORAGE} with a {@link MockRecordsScenario} for what the
 * systems answer.
 *
 * By number: `429` is refused as too many, `#3000` is another customer's
 * record, `#2041` is the customer's, and anything else is not found. A test of
 * {@link MOCK_UNANSWERED_EMAIL} times out. An address on `.internal` is refused
 * as private.
 */
export const MOCK_CONNECTIONS_STORAGE = 'helpdock.mock.connections';
export const MOCK_RECORDS_STORAGE = 'helpdock.mock.records';

export const MOCK_UNANSWERED_EMAIL = 'down@example.com';

/**
 * What the shop's owner did: nothing yet (the default), approved, or let the
 * request expire. A pasted key that starts with {@link MOCK_REFUSED_KEY} is
 * refused by the shop.
 */
export const MOCK_APPROVAL_STORAGE = 'helpdock.mock.approval';
export type MockApproval = ConnectionApprovalState['state'];
export const MOCK_REFUSED_KEY = `ck_${'0'.repeat(8)}`;
export const MOCK_SHOP_NAME = 'Helpdock Shop';
/** A Salla client secret whose install reports no scopes. */
export const MOCK_UNCHECKED_SECRET = 'unchecked-client-secret';
/** A Salla webhook secret under which nothing ever arrives. */
export const MOCK_SILENT_SECRET = 'silent-webhook-secret';
/** A Zid authorization token that does not say what it may do. */
export const MOCK_UNCHECKED_TOKEN = 'unchecked-authorization';
/** A Zid authorization token the mock refuses, and one whose check cannot reach Zid. */
export const MOCK_REFUSED_TOKEN = 'refused-authorization';
export const MOCK_UNREACHABLE_TOKEN = 'unreachable-authorization';
/** A Shopify client secret the mock refuses, and a store it cannot reach. */
export const MOCK_REFUSED_SECRET = 'refused-client-secret';
export const MOCK_UNREACHABLE_STORE = 'unreachable.myshopify.com';
export const MOCK_RECORDS_SCENARIOS = [
  'arabic',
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
  /** Replaces the seeded list, for a test that needs one particular connection. */
  readonly connections?: readonly Connection[];
  readonly scenario?: MockRecordsScenario;
  readonly approval?: MockApproval;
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
      { key: 'items', label: 'Items', value: 'Canvas backpack × 1', audience: 'customer' },
      { label: 'Aramex', value: '3401 7725 90', audience: 'customer' },
      { key: 'total', label: 'Total', value: '$49.00', audience: 'customer' },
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

const ARABIC_ORDER = record({
  id: '2041',
  type: 'الطلب',
  title: '#2041',
  status: 'قيد الشحن',
  date: '2026-12-21T09:30:00Z',
  fields: [{ label: 'المنتجات', value: 'Canvas backpack × 1', audience: 'customer' }],
});

export const mockConnection = (changes: Partial<Connection> = {}): Connection => ({
  id: BOOKINGS.connectionId,
  kind: 'custom',
  name: 'Booking system',
  baseUrl: 'https://api.helpdock.com/customer-records',
  status: 'connected',
  lastErrorCode: null,
  externalIdIsCustomerId: false,
  showToAgents: true,
  useInAutoReply: true,
  departmentIds: [],
  searchesBy: ['externalId', 'email', 'phone'],
  lastLookupAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
  ...changes,
});

const seededConnections = (): Connection[] => [
  mockConnection({
    id: SHOP.connectionId,
    kind: SHOP.kind,
    name: SHOP.name,
    baseUrl: 'https://shop.helpdock.com',
    lastLookupAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
  }),
  mockConnection({
    id: '0192d4e0-4c0a-7000-8000-000000000002',
    kind: 'shopify',
    name: 'Outlet',
    baseUrl: 'https://helpdock-outlet.myshopify.com',
    status: 'needs_auth',
    lastErrorCode: 'auth_failed',
    useInAutoReply: false,
    departmentIds: MOCK_DEPARTMENTS.slice(1, 2).map((department) => department.id),
  }),
  mockConnection(),
];

const seedFor = (size: string | null): Connection[] => {
  if (size === 'seeded') {
    return seededConnections();
  }
  if (size !== 'limit') {
    return [];
  }
  return Array.from({ length: MAX_CONNECTIONS_PER_BRAND }, (_, index) =>
    mockConnection({
      id: `0192d4e0-4c0a-7000-8000-00000000001${index}`,
      name: `System ${index + 1}`,
    }),
  );
};

const PRIVATE_HOST = /(^|\.)(internal|local|localhost|lan)$/;

export class MockConnectionsApi implements ConnectionsApi {
  readonly #options: MockConnectionsOptions;
  #connections: Connection[];
  #sequence = 0;
  /** What each shop connection still being set up holds. */
  readonly #shops = new Map<string, { key: string | null; revision: number }>();
  #approval: MockApproval | undefined;

  constructor(options: MockConnectionsOptions = {}) {
    this.#options = options;
    const size = options.seeded === true ? 'seeded' : stored(MOCK_CONNECTIONS_STORAGE);
    this.#connections = [...(options.connections ?? seedFor(size))];
  }

  async connections(_brandId: string): Promise<ConnectionList> {
    return { connections: [...this.#connections], limit: MAX_CONNECTIONS_PER_BRAND };
  }

  async createConnection(
    _brandId: string,
    typed: ConnectionCreateRequest,
  ): Promise<ConnectionCreated> {
    // As the api does: a Shopify address may be typed without `https://`, and
    // nobody types a Zid one.
    const request =
      typed.kind === 'shopify'
        ? { ...typed, baseUrl: `https://${shopifyHost(typed.baseUrl)}` }
        : typed.kind === 'zid'
          ? { ...typed, baseUrl: ZID_BASE_URL }
          : typed.kind === 'salla'
            ? { ...typed, baseUrl: SALLA_BASE_URL }
            : typed;
    this.#checkDestination(request.baseUrl);
    if (this.#connections.length >= MAX_CONNECTIONS_PER_BRAND) {
      throw new ConnectionsError('connection-limit');
    }
    this.#sequence += 1;
    const shop = request.kind !== 'custom';
    const connection = mockConnection({
      id:
        request.kind === 'salla'
          ? request.id
          : `0192d4e0-4c0a-7000-8000-0000000001${String(this.#sequence).padStart(2, '0')}`,
      kind: request.kind,
      name: request.name ?? new URL(request.baseUrl).host,
      baseUrl: request.baseUrl,
      searchesBy:
        request.kind === 'zid'
          ? ['externalId', 'phone']
          : shop
            ? ['externalId', 'email']
            : ['externalId', 'email', 'phone'],
      status: 'pending',
      showToAgents: request.showToAgents ?? true,
      useInAutoReply: request.useInAutoReply ?? false,
      lastLookupAt: null,
    });
    this.#connections.push(connection);
    if (request.kind === 'salla') {
      // The merchant installs the app at once, unless nothing is to arrive.
      const key = request.webhookSecret === MOCK_SILENT_SECRET ? null : request.clientSecret;
      this.#shops.set(connection.id, { key, revision: 2 });
      return connection;
    }
    if (request.kind === 'shopify') {
      this.#shops.set(connection.id, { key: request.clientSecret, revision: 1 });
      return connection;
    }
    if (request.kind === 'zid') {
      this.#shops.set(connection.id, { key: request.authorizationToken, revision: 1 });
      return connection;
    }
    if (request.kind === 'woocommerce') {
      const key = request.consumerKey ?? null;
      this.#shops.set(connection.id, { key, revision: 1 });
      return key === null
        ? { ...connection, approval: this.#approvalLink(connection) }
        : connection;
    }
    return {
      ...connection,
      signingSecret: `${WEBHOOK_SECRET_PREFIX}4f9c2a7e1b3d8c604f9c2a7e1b3d8c60`,
    };
  }

  async approveConnection(_brandId: string, connectionId: string): Promise<ConnectionApprovalLink> {
    this.#approval = 'waiting';
    return this.#approvalLink(this.#require(connectionId));
  }

  async connectionApproval(
    _brandId: string,
    connectionId: string,
  ): Promise<ConnectionApprovalState> {
    this.#require(connectionId);
    const shop = this.#shop(connectionId);
    const state =
      shop.key !== null
        ? 'received'
        : (this.#approval ??
          (stored(MOCK_APPROVAL_STORAGE) as MockApproval | null) ??
          this.#options.approval ??
          'waiting');
    if (state === 'received' && shop.key === null) {
      this.#shops.set(connectionId, { key: `ck_${'a'.repeat(40)}`, revision: shop.revision + 1 });
    }
    return { state };
  }

  async sallaAddress(_brandId: string): Promise<SallaAddress> {
    const connectionId = `0192d4e0-4c0a-7000-8000-0000000002${String(this.#sequence + 1).padStart(2, '0')}`;
    return { connectionId, webhookUrl: this.#sallaUrl(connectionId) };
  }

  async sallaState(_brandId: string, connectionId: string): Promise<SallaState> {
    this.#require(connectionId);
    return {
      state: this.#shop(connectionId).key === null ? 'waiting' : 'received',
      webhookUrl: this.#sallaUrl(connectionId),
    };
  }

  #sallaUrl(connectionId: string): string {
    return `https://help.example.com/api/connections/salla/${connectionId}/webhook`;
  }

  async connectionShop(_brandId: string, connectionId: string): Promise<ConnectionShop> {
    const { kind, baseUrl } = this.#require(connectionId);
    const { key, revision } = this.#shop(connectionId);
    if (kind === 'shopify') {
      if (new URL(baseUrl).host === MOCK_UNREACHABLE_STORE) {
        return { outcome: 'error', code: 'unreachable' };
      }
      return key === MOCK_REFUSED_SECRET
        ? { outcome: 'error', code: 'auth_failed' }
        : { outcome: 'ok', name: MOCK_SHOP_NAME, revision, recentOnlyDays: 60 };
    }
    if (kind === 'salla') {
      return {
        outcome: 'ok',
        name: MOCK_SHOP_NAME,
        revision,
        ...(key === MOCK_UNCHECKED_SECRET ? { accessUnchecked: true } : {}),
      };
    }
    if (kind === 'zid') {
      if (key === MOCK_UNREACHABLE_TOKEN) {
        return { outcome: 'error', code: 'unreachable' };
      }
      return key === MOCK_REFUSED_TOKEN
        ? { outcome: 'error', code: 'auth_failed' }
        : {
            outcome: 'ok',
            name: MOCK_SHOP_NAME,
            revision,
            ...(key === MOCK_UNCHECKED_TOKEN ? { accessUnchecked: true } : {}),
          };
    }
    return key === null || key.startsWith(MOCK_REFUSED_KEY)
      ? { outcome: 'error', code: 'auth_failed' }
      : { outcome: 'ok', name: MOCK_SHOP_NAME, revision };
  }

  /** As if the shop had posted another key: what was shown no longer holds. */
  replaceKey(connectionId: string): void {
    const shop = this.#shop(connectionId);
    this.#shops.set(connectionId, { key: `ck_${'b'.repeat(40)}`, revision: shop.revision + 1 });
  }

  #shop(connectionId: string): { key: string | null; revision: number } {
    return this.#shops.get(connectionId) ?? { key: null, revision: 1 };
  }

  #approvalLink(connection: Connection): ConnectionApprovalLink {
    return {
      url: `${connection.baseUrl.replace(/\/$/, '')}/wc-auth/v1/authorize?app_name=Helpdock&scope=read`,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    };
  }

  async updateConnection(
    _brandId: string,
    connectionId: string,
    { confirm, revision, secret, baseUrl, departmentIds, ...switches }: ConnectionUpdateRequest,
  ): Promise<Connection> {
    const current = this.#require(connectionId);
    if (
      current.kind !== 'custom' &&
      confirm === true &&
      revision !== this.#shop(connectionId).revision
    ) {
      throw new ConnectionsError('connection-changed');
    }
    const moved = baseUrl !== undefined && baseUrl !== current.baseUrl;
    if (moved) {
      if (secret === undefined) {
        throw new ConnectionsError('connection-secret-required');
      }
      this.#checkDestination(baseUrl);
    }
    const known = new Set(MOCK_DEPARTMENTS.map((department) => department.id));
    if (departmentIds?.some((id) => !known.has(id))) {
      throw new ConnectionsError('connection-department-unknown');
    }
    const next: Connection = {
      ...current,
      ...(Object.fromEntries(
        Object.entries(switches).filter(([, value]) => value !== undefined),
      ) as Partial<Connection>),
      ...(departmentIds === undefined ? {} : { departmentIds }),
      ...(confirm === true && current.status === 'pending'
        ? { status: 'connected', lastErrorCode: null }
        : {}),
      ...(moved ? { baseUrl, status: 'pending', lastErrorCode: null } : {}),
    };
    this.#connections = this.#connections.map((row) => (row.id === connectionId ? next : row));
    return next;
  }

  async removeConnection(_brandId: string, connectionId: string): Promise<void> {
    this.#require(connectionId);
    this.#connections = this.#connections.filter((row) => row.id !== connectionId);
  }

  async testConnection(
    _brandId: string,
    connectionId: string,
    { value }: ConnectionTestRequest,
  ): Promise<ConnectionTestResult> {
    const current = this.#require(connectionId);
    const code = value === MOCK_UNANSWERED_EMAIL ? 'timeout' : null;
    // As the api records it: a pending connection stays pending until confirmed.
    const answered = code === null ? 'connected' : 'error';
    const next: Connection = {
      ...current,
      status: current.status === 'pending' ? 'pending' : answered,
      lastErrorCode: code,
    };
    this.#connections = this.#connections.map((row) => (row.id === connectionId ? next : row));
    return code === null
      ? { outcome: 'ok', records: 2, code, durationMs: 400 }
      : { outcome: 'error', records: 0, code, durationMs: 5_000 };
  }

  #require(connectionId: string): Connection {
    const found = this.#connections.find((row) => row.id === connectionId);
    if (found === undefined) {
      throw new AuthError('unavailable', { status: 404 });
    }
    return found;
  }

  #checkDestination(address: string): void {
    const url = new URL(address);
    if (url.protocol !== 'https:') {
      throw new ConnectionsError('connection-https-required');
    }
    if (PRIVATE_HOST.test(url.hostname)) {
      throw new ConnectionsError('connection-destination-blocked', '10.0.0.7');
    }
  }

  ticketRecords(_brandId: string, _ticketId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(number);
  }

  contactRecords(_brandId: string, _contactId: string, number?: string): Promise<CustomerRecords> {
    return this.#records(number);
  }

  get #scenario(): MockRecordsScenario {
    const named = MOCK_RECORDS_SCENARIOS.find((name) => name === stored(MOCK_RECORDS_STORAGE));
    return this.#options.scenario ?? named ?? 'ok';
  }

  async #records(number: string | undefined): Promise<CustomerRecords> {
    const scenario = this.#scenario;
    if (this.#connections.length === 0) {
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
      case 'arabic':
        return [{ ...SHOP, status: 'records', records: [{ ...ARABIC_ORDER, verified }] }];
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
