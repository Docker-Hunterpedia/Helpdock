import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_APPROVAL_STORAGE, MOCK_REFUSED_KEY } from '../src/connections/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Connecting a WooCommerce shop (M24-03, `Admin/Connection-Setup`) in a real
 * browser, in both languages. The api and the shop are stand-ins: the mock api
 * says what the owner did, and the shop's approval page is answered by the test.
 * `scripts/woocommerce/` runs the connector against a real shop.
 *
 * `HELPDOCK_SHOTS` names a folder to keep a picture of every step in.
 */

test.use({ reducedMotion: 'reduce' });

const ADDRESS = 'https://shop.example.com';
const SHOP_NAME = 'Helpdock Shop';
const key = (prefix: string, fill: string) => `${prefix}_${fill.repeat(40)}`;

const shot = async (page: Page, locale: Locale, name: string) => {
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await page.screenshot({ path: `${folder}/woo-${name}-${locale}.png` });
  }
};

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

/** The owner approves, or the request runs out, while the page is polling. */
const shopSays = (page: Page, answer: 'received' | 'expired') =>
  page.evaluate(
    ([name, value]) => window.localStorage.setItem(name as string, value as string),
    [MOCK_APPROVAL_STORAGE, answer],
  );

const openSetup = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  // The approval page is the shop's own; no test leaves this machine.
  await page
    .context()
    .route(`${ADDRESS}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>shop</title>' }),
    );
  await page.setViewportSize({ width: 1456, height: 900 });
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, '/settings/brand/connections');
  await page.getByRole('button', { name: t('connections:settings.add') }).click();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();

  return page.getByRole('dialog', { name: t('connections:settings.woocommerce.title') });
};

test('approves on the shop, waits, and connects the shop it is shown', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const dialog = await openSetup(page, locale);

  await dialog.getByLabel(t('connections:settings.woocommerce.address')).fill(ADDRESS);
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '1-address');

  const opened = page.context().waitForEvent('page');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.continue') })
    .click();
  const tab = await opened;
  await tab.waitForURL(/\/wc-auth\/v1\/authorize\?.*scope=read/);
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await tab.close();

  await expect(dialog.getByText(t('connections:settings.woocommerce.waiting'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '2-approve');

  // Closing the shop's tab leaves a way back to it.
  const again = page.context().waitForEvent('page');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.openAgain') })
    .click();
  await (await again).close();

  await shopSays(page, 'received');
  await expect(dialog.getByText(SHOP_NAME)).toBeVisible({ timeout: 10_000 });
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '3-confirm');

  await dialog
    .getByRole('button', { name: t('connections:settings.setup.connect'), exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table')).toContainText(t('connections:settings.status.connected'));
  await expect(page.getByRole('table')).toContainText(SHOP_NAME);
});

test('says the request expired, and starts again', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  const dialog = await openSetup(page, locale);
  await dialog.getByLabel(t('connections:settings.woocommerce.address')).fill(ADDRESS);
  const opened = page.context().waitForEvent('page');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.continue') })
    .click();
  await (await opened).close();

  await shopSays(page, 'expired');
  await expect(dialog.getByText(t('connections:settings.woocommerce.expired'))).toBeVisible({
    timeout: 10_000,
  });
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '4-expired');

  const again = page.context().waitForEvent('page');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.startAgain') })
    .click();
  await (await again).close();
  await expect(dialog.getByText(t('connections:settings.woocommerce.waiting'))).toBeVisible();
});

test('takes a pasted key, refusing one the shop refuses', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  const dialog = await openSetup(page, locale);
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.pasteInstead') })
    .click();
  await dialog.getByLabel(t('connections:settings.woocommerce.address')).fill(ADDRESS);
  const consumerKey = dialog.getByLabel(t('connections:settings.woocommerce.paste.key'));
  const consumerSecret = dialog.getByLabel(t('connections:settings.woocommerce.paste.secret'));
  const check = dialog.getByRole('button', {
    name: t('connections:settings.woocommerce.paste.check'),
  });
  await consumerKey.fill(MOCK_REFUSED_KEY.padEnd(43, 'a'));
  await consumerSecret.fill(key('cs', '1'));
  await check.click();

  await expect(
    dialog.getByText(t('connections:settings.woocommerce.problem.auth_failed')),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '5-paste-refused');

  await consumerKey.fill(key('ck', 'a'));
  await check.click();
  await expect(dialog.getByText(SHOP_NAME)).toBeVisible();

  await dialog.getByRole('button', { name: t('connections:settings.woocommerce.notMine') }).click();
  await expect(dialog.getByLabel(t('connections:settings.woocommerce.address'))).toHaveValue(
    ADDRESS,
  );
});
