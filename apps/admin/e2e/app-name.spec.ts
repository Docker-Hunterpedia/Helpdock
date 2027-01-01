import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Locator, Page } from '@playwright/test';
import { healthySystemStatus } from '../src/screens/admin/system/fixtures.js';
import { expect, test } from './fixtures.js';
import { openSettingsArea, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * System › Installed app (M17-11), in both languages. The api is stubbed with
 * Playwright's own `route`, as `system.spec.ts` does.
 */

test.use({ reducedMotion: 'reduce' });

interface Stub {
  readonly locked?: boolean;
  readonly name?: string;
  /** What a save answers instead of the new name. */
  readonly saveStatus?: number;
}

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function openCard(
  page: Page,
  locale: Locale,
  { locked = false, name = '', saveStatus }: Stub = {},
): Promise<{ readonly card: Locator; readonly sent: unknown[] }> {
  const sent: unknown[] = [];
  await page.route('**/api/install/system', (route) => route.fulfill(json(healthySystemStatus())));
  await page.route('**/api/install/settings/app', (route) => {
    if (route.request().method() !== 'PUT') {
      return route.fulfill(json({ name, locked }));
    }
    const body = route.request().postDataJSON() as { name: string };
    sent.push(body);
    return saveStatus === undefined
      ? route.fulfill(json({ name: body.name, locked }))
      : route.fulfill(json({ error: { code: 'internal' } }, saveStatus));
  });

  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'system');

  return { card: page.getByRole('region', { name: t('system:installedApp.title') }), sent };
}

const violationsIn = async (page: Page, card: Locator): Promise<string[]> => {
  await expect(card).toBeVisible();
  const result = await new AxeBuilder({ page })
    .include('section:has(#app-name)')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map(({ id, help }) => `${id}: ${help}`);
};

test('saves a name, previews it and says to install again', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  const name = locale === 'ar' ? 'دعم أكمي' : 'Acme Support';
  const { card, sent } = await openCard(page, locale);
  const input = card.getByRole('textbox', { name: t('system:installedApp.label') });
  const save = card.getByRole('button', { name: t('system:installedApp.save') });
  await expect(save).toBeDisabled();

  await input.fill(name);
  await expect(card.getByTestId('app-name-preview')).toContainText(name);
  await save.click();

  await expect(card.getByRole('status')).toHaveText(t('system:installedApp.saved'));
  await expect(save).toBeDisabled();
  expect(sent).toEqual([{ name }]);
  expect(await violationsIn(page, card)).toEqual([]);
});

test('says when a name is too long or cannot be saved, and keeps it', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const { card, sent } = await openCard(page, locale, { saveStatus: 500 });
  const input = card.getByRole('textbox', { name: t('system:installedApp.label') });
  const save = card.getByRole('button', { name: t('system:installedApp.save') });

  await input.fill('a'.repeat(31));
  await save.click();
  await expect(card.getByText(t('system:installedApp.errors.tooLong'))).toBeVisible();
  expect(sent).toEqual([]);

  await input.fill('Acme');
  await save.click();
  await expect(card.getByRole('alert')).toHaveText(t('system:installedApp.saveFailed'));
  await expect(input).toHaveValue('Acme');
  expect(await violationsIn(page, card)).toEqual([]);
});

test('shows a name set by the environment read-only, with no Save', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const { card } = await openCard(page, locale, { name: 'Acme Support', locked: true });

  await expect(card.getByRole('textbox')).toHaveAttribute('readonly', '');
  await expect(card.getByText(t('settings:lock.badge'))).toBeVisible();
  await expect(card.getByText(/HD_APP_NAME/)).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  expect(await violationsIn(page, card)).toEqual([]);
});
