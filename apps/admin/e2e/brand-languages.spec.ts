import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_OTHER_ADMIN_DEFAULT_KEY } from '../src/ticketing/mock-languages.js';
import { expect, test } from './fixtures.js';
import { clickSettingsTab, openSettingsArea, settingsTab, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * Brand › Languages (M17-01, `Admin/Brand-Languages`) in a real browser, in both
 * languages: adding French, making it the default, stopping it, the refusal when
 * another admin got there first, and a phone's width.
 */

test.use({ reducedMotion: 'reduce' });

/** French, as each interface language calls it. */
const FRENCH: Readonly<Record<Locale, string>> = { en: 'French', ar: 'الفرنسية' };
const ENGLISH: Readonly<Record<Locale, string>> = { en: 'English', ar: 'الإنجليزية' };

/** Through the sidebar: the fixture keeps its session in memory, so a reload signs out. */
const openLanguages = async (page: Page, locale: Locale): Promise<void> => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'brand');
  await clickSettingsTab(page, t, 'brand:tabs.languages');
  await page.getByRole('table', { name: t('brand:languages.table.label') }).waitFor();
};

const rowFor = (page: Page, native: string) =>
  page.getByRole('row').filter({ has: page.getByText(native, { exact: true }) });

const openMenu = async (page: Page, locale: Locale, language: string): Promise<void> => {
  const t = strings(locale);
  await page.getByRole('button', { name: t('brand:languages.actionsFor', { language }) }).click();
};

const addFrench = async (page: Page, locale: Locale): Promise<void> => {
  const t = strings(locale);
  await page.getByRole('button', { name: t('brand:languages.add') }).click();
  await page.getByRole('checkbox', { name: /Français/ }).check();
  await page
    .getByRole('button', { name: t('brand:languages.addDialog.submitCount', { count: 1 }) })
    .click();
  await expect(rowFor(page, 'Français')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};

const stopFrench = async (page: Page, locale: Locale): Promise<void> => {
  const t = strings(locale);
  const language = FRENCH[locale];
  await openMenu(page, locale, language);
  await page.getByRole('menuitem', { name: t('brand:languages.menu.stop', { language }) }).click();
  await page
    .getByRole('button', { name: t('brand:languages.stopDialog.confirm', { language }) })
    .click();
};

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

test.describe('brand languages', () => {
  test('adds French, makes it the default, then stops it', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    const language = FRENCH[locale];
    await openLanguages(page, locale);
    await expect(settingsTab(page, t, 'brand:tabs.languages')).toHaveAttribute(
      'aria-current',
      'page',
    );

    await addFrench(page, locale);

    await openMenu(page, locale, language);
    await page.getByRole('menuitem', { name: t('brand:languages.menu.makeDefault') }).click();
    await expect(rowFor(page, 'Français').getByText(t('brand:languages.default'))).toBeVisible();

    await openMenu(page, locale, ENGLISH[locale]);
    await page.getByRole('menuitem', { name: t('brand:languages.menu.makeDefault') }).click();
    await expect(rowFor(page, 'English').getByText(t('brand:languages.default'))).toBeVisible();

    await stopFrench(page, locale);
    await expect(page.getByText(t('brand:languages.toast.stopped', { language }))).toBeVisible();
    await expect(rowFor(page, 'Français')).toHaveCount(0);
  });

  test('refuses to stop a language another admin made the default, and reloads', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await openLanguages(page, locale);
    await addFrench(page, locale);
    await page.evaluate(
      (key) => window.localStorage.setItem(key, 'fr'),
      MOCK_OTHER_ADMIN_DEFAULT_KEY,
    );

    await stopFrench(page, locale);

    await expect(
      page.getByText(t('brand:languages.refused.isDefault', { language: FRENCH[locale] })),
    ).toBeVisible();
    await expect(rowFor(page, 'Français').getByText(t('brand:languages.default'))).toBeVisible();
  });

  test('has no accessibility violations, on the page, a menu and both dialogs', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    const language = FRENCH[locale];
    await openLanguages(page, locale);
    expect(await violations(page)).toEqual([]);

    await page.getByRole('button', { name: t('brand:languages.add') }).click();
    await page.getByRole('dialog').waitFor();
    expect(await violations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await openMenu(page, locale, ENGLISH[locale]);
    await page.getByRole('menu').waitFor();
    expect(await violations(page)).toEqual([]);
    await page.keyboard.press('Escape');

    await addFrench(page, locale);
    await openMenu(page, locale, language);
    await page
      .getByRole('menuitem', { name: t('brand:languages.menu.stop', { language }) })
      .click();
    await page.getByRole('dialog').waitFor();
    expect(await violations(page)).toEqual([]);
  });

  test('fits a phone, scrolling the table and not the page', async ({
    page,
    appLocale: locale,
  }) => {
    await openLanguages(page, locale);
    await page.setViewportSize({ width: 390, height: 844 });

    await expect(rowFor(page, 'English')).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await openMenu(page, locale, ENGLISH[locale]);
    await expect(page.getByRole('menu')).toBeVisible();
  });
});
