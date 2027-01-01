import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_ROLE_STORAGE } from '../src/auth/mock-api.js';
import {
  MOCK_APPROVAL_STORAGE,
  MOCK_CONNECTIONS_STORAGE,
  MOCK_UNANSWERED_EMAIL,
} from '../src/connections/mock-api.js';
import { isolate } from '../src/screens/tickets/format.js';
import { OPEN_ANYWAY_KEY } from '../src/shell/large-screen-choice.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Settings › Brand › Connected systems (M24-07, `Admin/Connections` and
 * `Admin/Connection-Setup`) in a real browser, in both languages: adding and
 * testing a system, a refusal, the limit, a narrow window and a Viewer.
 */

test.use({ reducedMotion: 'reduce' });

const open = async (
  page: Page,
  locale: Locale,
  { size, role, width = 1456 }: { size?: string; role?: string; width?: number } = {},
) => {
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key as string, value as string);
      }
    },
    [
      ...(size === undefined ? [] : [[MOCK_CONNECTIONS_STORAGE, size]]),
      ...(role === undefined ? [] : [[MOCK_ROLE_STORAGE, role]]),
    ],
  );
  await page.setViewportSize({ width, height: 900 });
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, '/settings/brand/connections');
};

const chooseOwnSystem = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  await page.getByRole('radio', { name: t('connections:settings.kinds.custom') }).check();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();
};

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

test('adds the own system, tests it and connects it', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await open(page, locale);

  await expect(page.getByText(t('connections:settings.empty.heading'))).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await page.getByRole('button', { name: t('connections:settings.add') }).click();
  await expect(page.getByRole('radio')).toHaveCount(5);
  expect(await violations(page)).toEqual([]);
  await chooseOwnSystem(page, locale);

  const dialog = page.getByRole('dialog', { name: t('connections:settings.setup.title') });
  await dialog.getByLabel(t('connections:settings.setup.name')).fill('Bookings');
  await dialog
    .getByLabel(t('connections:settings.setup.address'))
    .fill('https://api.helpdock.com/records');
  await dialog.getByRole('button', { name: t('connections:settings.setup.create') }).click();

  const secret = dialog.getByLabel(t('connections:settings.setup.secret'));
  await expect(secret).toHaveValue(/^whsec_/);
  await page.keyboard.press('Escape');
  await expect(secret).toBeVisible();
  const connect = dialog.getByRole('button', {
    name: t('connections:settings.setup.connect'),
    exact: true,
  });
  await expect(connect).toBeDisabled();

  await dialog.getByLabel(t('connections:settings.test.values.email')).fill(MOCK_UNANSWERED_EMAIL);
  await dialog.getByRole('button', { name: t('connections:settings.test.run') }).click();
  await expect(dialog.getByRole('alert')).toContainText(t('connections:settings.problem.timeout'));
  expect(await violations(page)).toEqual([]);

  await dialog.getByLabel(t('connections:settings.test.values.email')).fill('mona@example.com');
  await dialog.getByRole('button', { name: t('connections:settings.test.run') }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '0.4' })).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await connect.click();
  await expect(page.getByRole('table')).toContainText(t('connections:settings.status.connected'));
});

test('asks at a WooCommerce shop’s confirmation about its signed-in customers', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await page.addInitScript(
    ([key]) => window.localStorage.setItem(key as string, 'received'),
    [MOCK_APPROVAL_STORAGE],
  );
  // The shop's approval page: the mock stands in for what the shop does there.
  await page.context().route('https://shop.example.com/**', (route) => route.abort());
  await open(page, locale);
  await page.getByRole('button', { name: t('connections:settings.add') }).click();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel(t('connections:settings.woocommerce.address'))
    .fill('https://shop.example.com');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.continue') })
    .click();

  const signedIn = dialog.getByRole('switch', {
    name: t('connections:settings.woocommerce.signedIn'),
  });
  await expect(signedIn).not.toBeChecked();
  expect(await violations(page)).toEqual([]);
  await signedIn.check();
  await dialog.getByRole('button', { name: t('connections:settings.setup.connect') }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('table').getByRole('button').last().click();
  await page.getByRole('menuitem', { name: t('connections:settings.menu.edit') }).click();
  await expect(signedIn).toBeChecked();
});

test('refuses a private address, naming it under the field', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await open(page, locale);

  await page.getByRole('button', { name: t('connections:settings.add') }).click();
  await chooseOwnSystem(page, locale);
  const dialog = page.getByRole('dialog', { name: t('connections:settings.setup.title') });
  await dialog.getByLabel(t('connections:settings.setup.name')).fill('CRM');
  await dialog.getByLabel(t('connections:settings.setup.address')).fill('https://crm.internal');
  await dialog.getByRole('button', { name: t('connections:settings.setup.create') }).click();

  await expect(dialog.getByText('10.0.0.7')).toBeVisible();
  await expect(dialog.getByLabel(t('connections:settings.setup.address'))).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(await violations(page)).toEqual([]);
});

test('lists the systems, edits one and disconnects it', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await open(page, locale, { size: 'seeded' });

  const table = page.getByRole('table', { name: t('connections:settings.table.label') });
  await expect(table).toContainText(t('connections:settings.shopify.problem.auth_failed'));
  expect(await violations(page)).toEqual([]);

  const actions = t('connections:settings.table.actionsFor', { name: 'Booking system' });
  await page.getByRole('button', { name: actions }).click();
  await page.getByRole('menuitem', { name: t('connections:settings.menu.edit') }).click();
  const edit = page.getByRole('dialog');
  await edit.getByRole('radio', { name: t('connections:settings.edit.someDepartments') }).check();
  await edit.getByRole('button', { name: t('connections:settings.edit.save') }).click();
  await expect(edit.getByRole('alert')).toHaveText(
    t('connections:settings.edit.departmentsRequired'),
  );
  expect(await violations(page)).toEqual([]);
  await edit.getByRole('button', { name: t('common:actions.cancel') }).click();

  await page.getByRole('button', { name: actions }).click();
  await page.getByRole('menuitem', { name: t('connections:settings.menu.disconnect') }).click();
  const confirm = page.getByRole('dialog', {
    name: t('connections:settings.remove.title', { name: isolate('Booking system') }),
  });
  expect(await violations(page)).toEqual([]);
  await confirm.getByRole('button', { name: t('connections:settings.remove.confirm') }).click();
  await expect(table).not.toContainText('Booking system');
});

test('stops at five systems on a narrow window', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  // A phone asks for a larger screen first; this is the page once told to open it there.
  await page.addInitScript((key) => {
    window.sessionStorage.setItem(key, '1');
  }, OPEN_ANYWAY_KEY);
  await open(page, locale, { size: 'limit', width: 390 });

  await expect(page.getByRole('button', { name: t('connections:settings.add') })).toBeDisabled();
  await expect(page.getByText(t('connections:settings.atLimit', { limit: 5 }))).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await violations(page)).toEqual([]);
});

test('is not offered to a Viewer', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await open(page, locale, { size: 'seeded', role: 'viewer' });

  await page.getByRole('main').waitFor();
  await expect(page.getByRole('heading', { name: t('brand:tabs.connections') })).toHaveCount(0);
  await expect(page.getByRole('link', { name: t('brand:tabs.connections') })).toHaveCount(0);
});
