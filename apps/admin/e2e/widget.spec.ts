import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { clickSettingsTab, openSettingsArea, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * Channels › Widget in a real browser, in both languages (artboard
 * `AdminWidget`; M4-03, M4-06 to M4-08): the preview following the draft,
 * the save, the origin refused and accepted, and the signing secret shown
 * once — each screen checked with axe.
 */

test.use({ reducedMotion: 'reduce' });

async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map(
    (violation) =>
      `${violation.id} (${violation.nodes.length}): ${violation.help} — ${violation.nodes
        .map((node) => node.target.join(' '))
        .join(', ')}`,
  );
}

async function openWidget(page: Page, locale: 'en' | 'ar'): Promise<void> {
  const t = strings(locale);
  await openSettingsArea(page, t, 'channels');
  await clickSettingsTab(page, t, 'channels:tabs.widget');
  await page.getByRole('heading', { name: t('channels:widget.appearance.heading') }).waitFor();
}

test.describe('Channels › Widget', () => {
  test('saves the look the preview shows', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openWidget(page, locale);
    const appearance = page.getByRole('region', { name: t('channels:widget.appearance.heading') });
    const preview = page.getByRole('complementary', { name: t('channels:widget.preview.heading') });

    await appearance
      .getByRole('radio', {
        name: new RegExp(`^${t('channels:widget.appearance.modes.helpcenter.label')}`),
      })
      .check();
    await appearance
      .getByRole('button', { name: t('channels:widget.appearance.launchers.icon_text') })
      .click();
    await expect(preview.getByText(t('channels:widget.preview.launcherText'))).toBeVisible();
    await appearance.getByRole('button', { name: t('channels:widget.save') }).click();

    await expect(
      page.getByRole('status').filter({ hasText: t('channels:widget.appearance.saved') }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test('refuses an origin with a path and keeps one without', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openWidget(page, locale);
    const access = page.getByRole('region', { name: t('channels:widget.access.heading') });
    const field = access.getByRole('textbox', { name: t('channels:widget.access.addLabel') });

    await field.fill('https://shop.example.com/checkout');
    await access.getByRole('button', { name: t('channels:widget.access.add') }).click();
    await expect(access.getByText(t('channels:widget.access.badOrigin'))).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await field.fill('https://shop.example.com');
    await access.getByRole('button', { name: t('channels:widget.access.add') }).click();
    await expect(access.getByText('https://shop.example.com', { exact: true })).toBeVisible();
    await access.getByRole('button', { name: t('channels:widget.save') }).click();
    await expect(
      page.getByRole('status').filter({ hasText: t('channels:widget.access.saved') }),
    ).toBeVisible();
  });

  test('turns on the built-in bot check without keys (ADR 0052)', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openWidget(page, locale);
    const access = page.getByRole('region', { name: t('channels:widget.access.heading') });

    await access.getByRole('checkbox', { name: t('channels:widget.access.captcha') }).check();
    await expect(
      access.getByRole('combobox', { name: t('channels:widget.access.provider') }),
    ).toHaveText(t('channels:widget.access.providers.pow'));
    await expect(access.getByText(t('channels:widget.access.builtInNotice'))).toBeVisible();
    await access
      .getByRole('radio', {
        name: new RegExp(`^${t('channels:widget.access.difficulties.medium.label')}`),
      })
      .check();
    expect(await violations(page)).toEqual([]);

    await access.getByRole('button', { name: t('channels:widget.save') }).click();
    await expect(
      page.getByRole('status').filter({ hasText: t('channels:widget.access.saved') }),
    ).toBeVisible();
  });

  test('asks for keys when a third-party provider is chosen', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openWidget(page, locale);
    const access = page.getByRole('region', { name: t('channels:widget.access.heading') });

    await access.getByRole('checkbox', { name: t('channels:widget.access.captcha') }).check();
    await access.getByRole('combobox', { name: t('channels:widget.access.provider') }).click();
    await page
      .getByRole('option', { name: t('channels:widget.access.providers.turnstile') })
      .click();
    await expect(access.getByText(t('channels:widget.access.tradeOff.turnstile'))).toBeVisible();
    await access.getByRole('button', { name: t('channels:widget.save') }).click();
    await expect(access.getByText(t('channels:widget.access.needsKeys'))).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test('asks before replacing the signing secret, then shows it once', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openWidget(page, locale);
    const signed = page.getByRole('region', { name: t('channels:widget.signed.heading') });
    const signsFor = signed.getByText('shop.helpdock.sa/store');
    await expect(signsFor).toBeVisible();

    await signed.getByRole('button', { name: t('channels:widget.signed.replace') }).click();
    const dialog = page.getByRole('dialog', { name: t('channels:widget.signed.confirmTitle') });
    await expect(dialog).toContainText(t('channels:widget.signed.confirmSameInstall'));
    await expect(dialog).toContainText('shop.helpdock.sa/store');
    expect(await violations(page)).toEqual([]);
    await dialog.getByRole('button', { name: t('channels:widget.signed.replace') }).click();

    await expect(signed.getByLabel(t('channels:widget.signed.newSecret'))).toHaveValue(/^hdws_/);
    await expect(signsFor).toHaveCount(0);
    expect(await violations(page)).toEqual([]);

    await signed.getByRole('button', { name: t('channels:widget.signed.done') }).click();
    await expect(signed.getByLabel(t('channels:widget.signed.newSecret'))).toHaveCount(0);
  });
});
