import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WooCommerceApprovals } from '../../apps/api/src/connections/woocommerce-approvals.js';
import {
  type ConnectionTransport,
  createWooCommerceConnector,
  type LookupQuery,
  readWooCommerceShop,
  wooCommerceSecret,
} from '../../packages/connections/src/index.js';
import { wooCommerceCallbackSchema } from '../../packages/schemas/src/index.js';

const SHOP = 'https://localhost:8443';
const HELPDOCK = 'https://helpdock.test';
const BRAND = '0192d4e0-4c0a-7000-8000-000000000001';
const CONNECTION = '0192d4e0-4c0a-7000-8000-000000000002';

interface Seed {
  readonly customer: number;
  readonly orders: Record<string, { id: number; number: string }>;
}
const seed: Seed = JSON.parse(readFileSync(process.env.HELPDOCK_WOO_SEED ?? '', 'utf8'));
const order = (name: string) => {
  const found = seed.orders[name];
  if (!found) {
    throw new Error(`not seeded: ${name}`);
  }
  return found;
};
const numbers = (...names: string[]) => names.map((name) => order(name).number).sort();

// The shop's port is published on 127.0.0.1 alone, and `localhost` may resolve
// to `::1` first.
const transport: ConnectionTransport = {
  policy: {
    allowCidrs: ['127.0.0.0/8'],
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
  },
};

/** A command in one of the shop's containers. */
const inShop = (...command: string[]): void => {
  execFileSync('docker', [
    'compose',
    '-p',
    process.env.HELPDOCK_WOO_PROJECT ?? '',
    '-f',
    fileURLToPath(new URL('compose.yml', import.meta.url)),
    'exec',
    '-T',
    ...command,
  ]);
};
const permalinks = (structure: string): void =>
  inShop(
    'cli',
    'php',
    '-d',
    'memory_limit=512M',
    '/usr/local/bin/wp',
    'option',
    'update',
    'permalink_structure',
    structure,
  );
const HTACCESS = '/var/www/html/.htaccess';

/** The two Redis calls issuing an approval makes. */
const memory = (): ConstructorParameters<typeof WooCommerceApprovals>[0] => {
  const values = new Map<string, string>();
  return {
    set: async (key: string, value: string) => {
      const earlier = values.get(key) ?? null;
      values.set(key, value);
      return earlier;
    },
    del: async (key: string) => Number(values.delete(key)),
  } as unknown as ConstructorParameters<typeof WooCommerceApprovals>[0];
};

/** A browser signed in to the shop as its admin. */
const signedIn = async () => {
  const cookies = new Map<string, string>();
  const request = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, {
      ...init,
      redirect: 'manual',
      headers: {
        ...init.headers,
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      },
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const at = pair.indexOf('=');
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
  await request(`${SHOP}/wp-login.php`);
  await request(`${SHOP}/wp-login.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      log: 'admin',
      pwd: 'helpdock-test-only',
      testcookie: '1',
    }).toString(),
  });
  /** Follows redirects, which `fetch` cannot do while keeping each cookie. */
  const page = async (url: string): Promise<{ status: number; body: string; url: string }> => {
    let at = url;
    for (let hop = 0; hop < 5; hop += 1) {
      const response = await request(at);
      const next = response.headers.get('location');
      if (next === null) {
        return { status: response.status, body: await response.text(), url: at };
      }
      at = new URL(next, at).href;
    }
    throw new Error('too many redirects');
  };
  return { request, page };
};

const linkIn = (body: string, className: string): string => {
  const found = new RegExp(`<a href="([^"]+)" class="button[^"]*${className}`).exec(body);
  if (!found?.[1]) {
    throw new Error(`no ${className} link on the approval page`);
  }
  // One pass, so what a replacement produces is never decoded again.
  return found[1].replace(/&(?:#038|amp);/g, '&');
};

let receiver: Server;
const posted: { url: string; body: string }[] = [];
let admin: Awaited<ReturnType<typeof signedIn>>;
let keys: { consumer_key: string; consumer_secret: string };
let approvalUrl: string;

beforeAll(async () => {
  receiver = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      posted.push({ url: request.url ?? '', body });
      response.end('{}');
    });
  });
  await new Promise<void>((resolve) =>
    receiver.listen(18999, process.env.HELPDOCK_WOO_BIND ?? '127.0.0.1', resolve),
  );

  admin = await signedIn();
  const approvals = new WooCommerceApprovals(memory(), HELPDOCK);
  approvalUrl = (await approvals.issue({ brandId: BRAND, connectionId: CONNECTION }, SHOP)).url;
  const approval = await admin.page(approvalUrl);
  const answer = await admin.request(linkIn(approval.body, 'wc-auth-approve'));
  const back = new URL(answer.headers.get('location') ?? '');
  expect(back.origin + back.pathname).toBe(`${HELPDOCK}/settings/brand/connections`);
  expect(back.searchParams.get('success')).toBe('1');
  keys = wooCommerceCallbackSchema.parse(JSON.parse(posted[0]?.body ?? ''));
});

afterAll(() => {
  receiver?.close();
});

const options = (secret = wooCommerceSecret(keys.consumer_key, keys.consumer_secret)) => ({
  baseUrl: SHOP,
  credentials: { read: async () => ({ secret, refreshToken: null, expiresAt: null }) },
  transport,
});

const find = (customer: LookupQuery['customer'], query: Partial<LookupQuery> = {}) =>
  createWooCommerceConnector(options()).find(
    { purpose: 'agent', customer, recordNumber: null, limit: 20, ...query },
    AbortSignal.timeout(30_000),
  );

const email = (value: string): LookupQuery['customer'] => ({ email: { value, verified: true } });
const found = async (customer: LookupQuery['customer'], query: Partial<LookupQuery> = {}) =>
  (await find(customer, query)).records.map(({ record }) => record.id).sort();
const recordOf = async (address: string, name: string) => {
  const { records } = await find(email(address), { recordNumber: order(name).number });
  return records[0]?.record;
};
const fieldOf = (record: Awaited<ReturnType<typeof recordOf>>, label: string) =>
  record?.fields.find((field) => field.label === label)?.value;

describe('approving on a real shop', () => {
  it('posts a read-only key to the callback address, its state intact', () => {
    const state = new URL(
      new URL(approvalUrl).searchParams.get('callback_url') ?? '',
    ).searchParams.get('state');

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toBe(`/api/connections/woocommerce/callback?state=${state}`);
    expect(JSON.parse(posted[0]?.body ?? '')).toMatchObject({
      user_id: CONNECTION,
      key_permissions: 'read',
    });
  });

  it('gives a key the shop will not let write', async () => {
    const response = await fetch(`${SHOP}/wp-json/wc/v3/orders`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${btoa(`${keys.consumer_key}:${keys.consumer_secret}`)}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });

    expect(response.status).toBe(401);
  });

  it('shows the shop’s own name, unescaped', async () => {
    await expect(readWooCommerceShop(options(), AbortSignal.timeout(30_000))).resolves.toEqual({
      name: "Sara's Shop & Co",
    });
  });
});

describe('looking a customer up', () => {
  it('finds the account’s orders and the guest orders billed to exactly that address', async () => {
    const result = await find(email('sara@example.com'));

    expect(result.records.map(({ record }) => record.id).sort()).toEqual(
      numbers('account', 'accountOtherBilling', 'guest', 'guestUpperCase', 'customStatus'),
    );
    expect(result.resolved).toMatchObject([{ kind: 'externalId', value: String(seed.customer) }]);
  });

  it('reaches a guest order behind more account orders than a page holds', async () => {
    expect(await found(email('busy@example.com'))).toEqual(numbers('busyGuest'));
  });

  it('finds by the customer id that account’s orders only', async () => {
    const id = { externalId: { value: String(seed.customer), verified: true } };

    expect(await found(id)).toEqual(numbers('account', 'accountOtherBilling'));
  });

  it('finds an order by the number the shop shows, which is not its id', async () => {
    const tracked = order('tracked');
    expect(tracked.number).not.toBe(String(tracked.id));
    const byNumber = { recordNumber: tracked.number };

    expect(await found(email('sara@example.com'), byNumber)).toEqual([tracked.number]);
    expect(await found(email('sara@example.com'), { ...byNumber, purpose: 'assistant' })).toEqual(
      [],
    );
  });

  it('receives no order meta but the tracking entry', async () => {
    // From the seed file, so checked to be a number before it goes in an address.
    const id = Number(order('tracked').id);
    expect(Number.isSafeInteger(id)).toBe(true);
    const response = await fetch(
      `${SHOP}/wp-json/wc/v3/orders?include=${id}&_fields=meta_data&include_meta=_wc_shipment_tracking_items`,
      {
        headers: { authorization: `Basic ${btoa(`${keys.consumer_key}:${keys.consumer_secret}`)}` },
      },
    );
    const [found] = (await response.json()) as { meta_data: { key: string }[] }[];

    expect(found?.meta_data.map((entry) => entry.key)).toEqual(['_wc_shipment_tracking_items']);
  });

  it('gives items, total, the shop’s status words and nothing private', async () => {
    const record = await recordOf('sara@example.com', 'account');

    expect(record).toMatchObject({ status: 'Processing', title: `#${order('account').number}` });
    expect(fieldOf(record, 'Items')).toBe('حقيبة قماشية × 2');
    expect(fieldOf(record, 'Total')).toBe('USD 98.00');
    expect(JSON.stringify(record)).not.toMatch(/Secret Street|966501234567|neighbour/);
  });

  it.each([
    ['a custom status', 'sara@example.com', 'customStatus', 'status', 'Ready at the counter'],
    ['a zero-decimal currency', 'yen@example.com', 'yen', 'Total', 'JPY 4,900'],
    ['a refund', 'refund@example.com', 'refunded', 'Refunded', 'USD 49.00'],
    ['a tracking number', 'track@example.com', 'tracked', 'Aramex', '3401772590'],
  ])('reads %s', async (_name, address, name, what, expected) => {
    const record = await recordOf(address, name);

    expect(what === 'status' ? record?.status : fieldOf(record, what)).toBe(expected);
  });

  it('leaves a trashed order out', async () => {
    expect(await found(email('trash@example.com'))).toEqual([]);
  });

  it('links to the order in the shop’s admin', async () => {
    const record = await recordOf('sara@example.com', 'guest');
    const page = await admin.page(record?.url ?? '');

    expect(page.status).toBe(200);
    expect(page.body).toContain(order('guest').number);
  });
});

describe('a shop that does not answer as expected', () => {
  const read = (secret?: string) =>
    readWooCommerceShop(options(secret), AbortSignal.timeout(30_000));

  it('says the key was refused', async () => {
    await expect(read(`ck_${'0'.repeat(40)}:cs_${'0'.repeat(40)}`)).rejects.toMatchObject({
      code: 'auth_failed',
    });
  });

  it('says the shop answered with an error when WordPress rewrites no address', async () => {
    permalinks('');
    inShop('wp', 'mv', HTACCESS, `${HTACCESS}.off`);
    try {
      await expect(read()).rejects.toMatchObject({ code: 'server_error' });
    } finally {
      inShop('wp', 'mv', `${HTACCESS}.off`, HTACCESS);
      permalinks('/%postname%/');
    }
  });
});
