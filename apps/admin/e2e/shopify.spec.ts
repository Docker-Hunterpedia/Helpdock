import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_REFUSED_SECRET, MOCK_UNREACHABLE_STORE } from '../src/connections/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Connecting a Shopify shop (M24-04, `Admin/Connection-Setup`) in a real
 * browser, in both languages, against the mock api. No Shopify is involved:
 * the connector has not been tested with a real store.
 *
 * `HELPDOCK_SHOTS` names a folder to keep a picture of every state in.
 */

test.use({ reducedMotion: 'reduce' });

const STORE = 'acme.myshopify.com';
const SECRET = 'shpss_0123456789abcdef';

const shot = async (page: Page, locale: Locale, name: string) => {
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await page.screenshot({ path: `${folder}/shopify-${name}-${locale}.png` });
  }
};

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

const openSetup = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  await page.setViewportSize({ width: 1456, height: 900 });
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, '/settings/brand/connections');
  await page.getByRole('button', { name: t('connections:settings.add') }).click();
  await page.getByRole('radio', { name: /^Shopify/ }).check();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();

  const dialog = page.getByRole('dialog', { name: t('connections:settings.shopify.title') });
  const fill = async (address: string, secret: string) => {
    await dialog.getByLabel(t('connections:settings.shopify.address')).fill(address);
    await dialog
      .getByLabel(t('connections:settings.shopify.clientId'))
      .fill('client-id-0123456789');
    await dialog.getByLabel(t('connections:settings.shopify.clientSecret')).fill(secret);
    await dialog.getByRole('button', { name: t('connections:settings.shopify.check') }).click();
  };
  return { dialog, fill, t };
};

test('checks the key, shows the shop and how far back it reads, then connects', async ({
  page,
  appLocale: locale,
}) => {
  const { dialog, fill, t } = await openSetup(page, locale);
  await expect(dialog.getByText(t('connections:settings.notTested'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '1-form');

  await fill(STORE, SECRET);

  await expect(dialog.getByText('Helpdock Shop')).toBeVisible();
  await expect(
    dialog.getByText(t('connections:settings.shop.recentOnly', { days: 60 })),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '2-confirm');

  await dialog
    .getByRole('button', { name: t('connections:settings.setup.connect'), exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table')).toContainText(t('connections:settings.status.connected'));
  await expect(page.getByRole('table')).toContainText(t('connections:settings.notTested'));
  await shot(page, locale, '3-connected');
});

test('says what was refused, tied to the field', async ({ page, appLocale: locale }) => {
  const { dialog, fill, t } = await openSetup(page, locale);

  await fill(STORE, MOCK_REFUSED_SECRET);
  const secret = dialog.getByLabel(t('connections:settings.shopify.clientSecret'));
  await expect(secret).toHaveAccessibleDescription(
    t('connections:settings.shopify.problem.auth_failed'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '4-refused');

  await fill('shop.example.com', SECRET);
  const address = dialog.getByLabel(t('connections:settings.shopify.address'));
  await expect(address).toHaveAccessibleDescription(
    t('connections:settings.shopify.addressInvalid'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '5-wrong-address');

  await fill(MOCK_UNREACHABLE_STORE, SECRET);
  await expect(address).toHaveAccessibleDescription(
    t('connections:settings.shopify.problem.unreachable'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '6-unreachable');
});
