import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Locator, Page } from '@playwright/test';
import { MOCK_ROLE_STORAGE } from '../src/auth/mock-api.js';
import {
  MOCK_CONNECTIONS_STORAGE,
  MOCK_RECORDS_STORAGE,
  type MockRecordsScenario,
} from '../src/connections/mock-api.js';
import { MOCK_CONTACT_MONA } from '../src/contacts/mock-api.js';
import { MOCK_TICKET_REFUND } from '../src/tickets/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * The customer records card (M24-08, `Admin/Ticket-CustomerRecords`) in a real
 * browser, in both languages: on a ticket, in the details drawer of a narrow
 * window and on the contact page, with each answer a connected system can give.
 */

test.use({ reducedMotion: 'reduce' });

const TICKET = `/tickets/${MOCK_TICKET_REFUND}?view=all`;

const seed = async (page: Page, scenario: MockRecordsScenario = 'ok', role?: string) => {
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key as string, value as string);
      }
    },
    [
      [MOCK_CONNECTIONS_STORAGE, 'seeded'],
      [MOCK_RECORDS_STORAGE, scenario],
      ...(role === undefined ? [] : [[MOCK_ROLE_STORAGE, role]]),
    ],
  );
};

const open = async (page: Page, locale: Locale, path: string, width = 1456) => {
  await page.setViewportSize({ width, height: 900 });
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, path);
};

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

test('shows the customer’s orders beside the ticket', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await seed(page);
  await open(page, locale, TICKET);

  const orders = card(page, t('connections:card.orders'));
  await expect(orders.getByRole('link', { name: /#2041/ })).toHaveAttribute('target', '_blank');
  await expect(orders.getByText('3401 7725 90')).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await orders.getByRole('button', { name: t('connections:card.findOrder') }).click();
  await orders.getByLabel(t('connections:card.orderNumber')).fill('3000');
  await orders.getByRole('button', { name: t('connections:card.search') }).click();

  await expect(
    orders.getByRole('listitem').getByText(t('connections:card.notMatched')),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('never reads a system that is down as no orders', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await seed(page, 'down');
  await open(page, locale, TICKET);

  const orders = card(page, t('connections:card.orders'));
  await expect(orders.getByRole('alert')).toContainText(t('connections:card.notNoOrders'));
  await expect(orders.getByRole('button', { name: t('connections:card.tryAgain') })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('warns about an unproved address, and offers a Viewer no look-up by number', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await seed(page, 'unverified', 'viewer');
  await open(page, locale, TICKET);

  const orders = card(page, t('connections:card.orders'));
  await expect(orders.getByRole('status').filter({ hasText: 'mona@example.com' })).toBeVisible();
  await expect(orders.getByRole('button', { name: t('connections:card.findOrder') })).toHaveCount(
    0,
  );
  expect(await violations(page)).toEqual([]);
});

test('sits in the details drawer on a narrow window', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await seed(page, 'two');
  await open(page, locale, TICKET, 390);

  await page.getByRole('button', { name: t('tickets:header.details') }).click();

  const orders = card(page, t('connections:card.orders'));
  await expect(orders.getByRole('link', { name: /B-118/ })).toBeVisible();
  const overflow = await orders.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await violations(page)).toEqual([]);
});

test('is on the contact page', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await seed(page, 'none');
  await open(page, locale, `/contacts/${MOCK_CONTACT_MONA}`);

  await expect(card(page, t('connections:card.orders'))).toContainText('mona@example.com');
  expect(await violations(page)).toEqual([]);
});

/** Where each of two pieces of a record's text is drawn, by its inline start in pixels. */
const leftOf = (within: Locator, text: string): Promise<number> =>
  within.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at >= 0) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        return range.getBoundingClientRect().left;
      }
    }
    throw new Error(`no text ${wanted}`);
  }, text);

test('names a connector’s field in the reader’s language', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await seed(page);
  await open(page, locale, TICKET);
  const record = card(page, t('connections:card.orders'))
    .getByRole('listitem')
    .filter({ hasText: '#2041' });

  await expect(record).toContainText(t('connections:card.field.items'));
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await card(page, t('connections:card.orders')).screenshot({
      path: `${folder}/woo-card-labels-${locale}.png`,
    });
  }
  const before = await leftOf(record, t('connections:card.field.items'));
  // An Arabic label directs the run from the right, an English one from the left.
  expect(before < (await leftOf(record, 'Canvas backpack'))).toBe(locale !== 'ar');
});

/**
 * What Helpdock's own connector calls an order, in the reader's language: the
 * Arabic card says it in Arabic and reads from the right.
 */
test('reads a connector’s “Order #2041” in the reader’s language', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await seed(page, 'ok');
  await open(page, locale, TICKET);
  const record = card(page, t('connections:card.orders'))
    .getByRole('listitem')
    .filter({ hasText: '#2041' });
  const type = t('connections:card.typeOrder');

  await expect(record).toContainText(`${type} #2041`);
  expect((await leftOf(record, type)) < (await leftOf(record, '#2041'))).toBe(locale !== 'ar');
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await card(page, t('connections:card.orders')).screenshot({
      path: `${folder}/code-admin-card-${locale}.png`,
    });
  }
});

for (const [first, second, leftToRight] of [
  ['الطلب', '#2041', false],
  ['المنتجات', 'Canvas backpack', false],
] as const) {
  test(`reads “${first} ${second}” in the data’s own order`, async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await seed(page, 'arabic');
    await open(page, locale, TICKET);
    const record = card(page, t('connections:card.orders'))
      .getByRole('listitem')
      .filter({ hasText: '#2041' });

    expect((await leftOf(record, first)) < (await leftOf(record, second))).toBe(leftToRight);
  });
}
