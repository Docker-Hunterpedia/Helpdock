import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import {
  MOCK_REFUSED_TOKEN,
  MOCK_UNCHECKED_TOKEN,
  MOCK_UNREACHABLE_TOKEN,
} from '../src/connections/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Connecting a Zid store (M24-05, the form of `Admin/Connection-Setup`) in a
 * real browser, in both languages, against the mock api. No Zid store is
 * involved: the connector has not been tested with a real one.
 *
 * `HELPDOCK_SHOTS` names a folder to keep a picture of every state in.
 */

test.use({ reducedMotion: 'reduce' });

const shot = async (page: Page, locale: Locale, name: string) => {
  const folder = process.env.HELPDOCK_SHOTS;
  if (folder !== undefined) {
    await page.screenshot({ path: `${folder}/zid-${name}-${locale}.png` });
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
  await page.getByRole('radio', { name: t('connections:settings.kinds.zid') }).check();
  await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();

  const dialog = page.getByRole('dialog', { name: t('connections:settings.zid.title') });
  const field = (name: 'clientId' | 'authorizationToken') =>
    dialog.getByLabel(t(`connections:settings.zid.${name}`));
  const fill = async (authorization: string) => {
    for (const [name, value] of [
      ['clientId', '42'],
      ['clientSecret', 'client-secret'],
      ['authorizationToken', authorization],
      ['managerToken', 'manager-token'],
      ['refreshToken', 'refresh-token'],
    ] as const) {
      await dialog.getByLabel(t(`connections:settings.zid.${name}`)).fill(value);
    }
    await dialog.getByRole('button', { name: t('connections:settings.zid.check') }).click();
  };
  return { dialog, field, fill, t };
};

test('checks the tokens, shows the store, then connects', async ({ page, appLocale: locale }) => {
  const { dialog, fill, t } = await openSetup(page, locale);
  await expect(dialog.getByText(t('connections:settings.notTested'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '1-form');

  await fill('authorization-token');

  await expect(dialog.getByText('Helpdock Shop')).toBeVisible();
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

test('says when what the tokens can do could not be checked', async ({
  page,
  appLocale: locale,
}) => {
  const { dialog, fill, t } = await openSetup(page, locale);

  await fill(MOCK_UNCHECKED_TOKEN);

  await expect(dialog.getByText(t('connections:settings.shop.isYoursShort'))).toBeVisible();
  await expect(dialog.getByText(t('connections:settings.shop.unchecked'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '7-unchecked');
});

test('says what was wrong, and keeps nothing', async ({ page, appLocale: locale }) => {
  const { dialog, field, fill, t } = await openSetup(page, locale);

  await fill(MOCK_REFUSED_TOKEN);
  await expect(field('authorizationToken')).toHaveAccessibleDescription(
    t('connections:settings.zid.problem.auth_failed'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '4-refused');

  await fill('two words');
  await expect(field('authorizationToken')).toHaveAccessibleDescription(
    t('connections:settings.zid.valueInvalid'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '5-wrong-value');

  await fill(MOCK_UNREACHABLE_TOKEN);
  await expect(dialog.getByText(t('connections:settings.zid.problem.unreachable'))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, locale, '6-unreachable');
});
