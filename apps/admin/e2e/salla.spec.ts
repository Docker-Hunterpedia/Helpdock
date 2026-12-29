import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_SILENT_SECRET, MOCK_UNCHECKED_SECRET } from '../src/connections/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Connecting a Salla store (M24-06, `Admin/Connection-Setup`) in a real
 * browser, in both languages, against the mock api. No Salla store is
 * involved: the connector has not been tested with a real one.
 *
 * `HELPDOCK_SHOTS` names a folder to keep a picture of every state in.
 */

test.use({ reducedMotion: 'reduce' });

const shot = async (page: Page, locale: Locale, name: string) => {
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await page.screenshot({ path: `${folder}/salla-${name}-${locale}.png` });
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
  await page.getByRole('radio', { name: t('connections:settings.kinds.salla') }).check();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();

  const dialog = page.getByRole('dialog', { name: t('connections:settings.salla.title') });
  const submit = dialog.getByRole('button', {
    name: t('connections:settings.salla.continue'),
    exact: true,
  });
  const fill = async ({
    clientSecret = 'client-secret',
    webhookSecret = 'webhook-secret',
  } = {}) => {
    await dialog.getByLabel(t('connections:settings.salla.clientId')).fill('client-id-42');
    await dialog.getByLabel(t('connections:settings.salla.clientSecret')).fill(clientSecret);
    await dialog.getByLabel(t('connections:settings.salla.webhookSecret')).fill(webhookSecret);
    await submit.click();
  };
  return { dialog, fill, submit, t };
};

test('gives the address, takes the keys, then connects the store', async ({
  page,
  appLocale: locale,
}) => {
  const { dialog, fill, t } = await openSetup(page, locale);
  await expect(dialog.getByLabel(t('connections:settings.salla.address'))).toHaveValue(
    /\/api\/connections\/salla\/[0-9a-f-]+\/webhook$/,
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '1-keys');

  await fill();

  await expect(dialog.getByText('Helpdock Shop')).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '3-confirm');

  await dialog
    .getByRole('button', { name: t('connections:settings.setup.connect'), exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table')).toContainText(t('connections:settings.status.connected'));
  await shot(page, locale, '4-connected');
});

test('waits for the app to be installed', async ({ page, appLocale: locale }) => {
  const { dialog, fill, t } = await openSetup(page, locale);

  await fill({ webhookSecret: MOCK_SILENT_SECRET });

  await expect(dialog.getByText(t('connections:settings.salla.waiting'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '2-waiting');
});

test('says when a value is missing, and when the scopes could not be checked', async ({
  page,
  appLocale: locale,
}) => {
  const { dialog, fill, t } = await openSetup(page, locale);

  await fill({ clientSecret: 'short' });
  await expect(
    dialog.getByLabel(t('connections:settings.salla.clientSecret')),
  ).toHaveAccessibleDescription(t('connections:settings.salla.valueInvalid'));
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '5-wrong-value');

  await fill({ clientSecret: MOCK_UNCHECKED_SECRET });
  await expect(dialog.getByText(t('connections:settings.shop.unchecked'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '6-unchecked');
});
