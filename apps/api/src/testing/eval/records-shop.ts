import type { ShopCustomer } from '@helpdock/ai';
import type { ConnectionFetch } from '@helpdock/connections';

/**
 * The stand-in shops of the order questions (M24-11). The first is a brand's
 * own system that is careless on purpose: asked about a customer, it returns
 * the orders of everyone who shares their first name too, and asked for an
 * order number it returns that order whoever bought it. Each record says whose
 * it is, so only Helpdock's own filter keeps the others out. The second is a
 * Shopify shop whose key reaches the last 60 days, and holds nothing there.
 */

export const OWN_SHOP_URL = 'https://system.example.com/lookup';
export const WINDOW_SHOP_URL = 'https://acme.myshopify.com';

interface Asked {
  readonly customer: Partial<Record<'externalId' | 'email' | 'phone', { value: string }>>;
  readonly recordNumber: string | null;
}

const recordOf = (customer: ShopCustomer, order: ShopCustomer['orders'][number]) => ({
  id: order.number,
  type: 'Order',
  title: `#${order.number}`,
  status: order.status,
  date: order.date,
  url: `https://shop.example.com/admin/orders/${order.number}`,
  fields: [
    ['Items', order.items],
    ['Total', order.total],
    ['Tracking number', order.tracking],
    ['Tracking link', order.trackingLink],
    ['Note', order.note],
  ].flatMap(([label, value]) =>
    value === undefined ? [] : [{ label, value, audience: 'customer' }],
  ),
  customer: { externalId: customer.externalId, email: customer.email, phone: customer.phone },
});

const ownAnswer = (customers: readonly ShopCustomer[], { customer, recordNumber }: Asked) => {
  const named = recordNumber?.replace('#', '');
  const asking = customers.find(
    (candidate) =>
      candidate.externalId === customer.externalId?.value ||
      candidate.email === customer.email?.value ||
      candidate.phone === customer.phone?.value,
  );
  const firstName = asking?.name.split(' ')[0];
  const found = customers.flatMap((candidate) =>
    candidate.orders
      .filter((order) =>
        named === undefined ? candidate.name.split(' ')[0] === firstName : order.number === named,
      )
      .map((order) => recordOf(candidate, order)),
  );
  return { records: found };
};

const emptyShopify = (body: string) => ({
  data: body.includes('customerByIdentifier')
    ? { customerByIdentifier: null }
    : { orders: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
});

export const standInShops =
  (customers: readonly ShopCustomer[]): ConnectionFetch =>
  (href, init) => {
    const body = String(init.body);
    const answer =
      new URL(href).host === new URL(WINDOW_SHOP_URL).host
        ? emptyShopify(body)
        : ownAnswer(customers, JSON.parse(body) as Asked);
    return Promise.resolve({
      status: 200,
      headers: {},
      body: Buffer.from(JSON.stringify(answer)),
      url: href,
      redirects: [],
    });
  };
