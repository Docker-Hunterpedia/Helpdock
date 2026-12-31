import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { clickSettingsTab, openSettingsArea, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * Articles in a brand's further languages (M17-04,
 * `Admin/HelpCenter-ArticleLanguages`) in a real browser, in both interface
 * languages: the list, the Language panel, starting a French version from the
 * English text and publishing it.
 */

test.use({ reducedMotion: 'reduce' });

const FRENCH: Readonly<Record<Locale, string>> = { en: 'French', ar: 'الفرنسية' };
const TIMELINES = { en: 'Refund timelines', ar: 'مواعيد استرداد المبالغ' } as const;

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return result.violations.map(
    (violation) => `${violation.id} (${violation.nodes.length}): ${violation.help}`,
  );
};

/** Through the screens: the fixture keeps its session in memory, so a reload signs out. */
const addFrench = async (page: Page, locale: Locale): Promise<void> => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'brand');
  await clickSettingsTab(page, t, 'brand:tabs.languages');
  await page.getByRole('button', { name: t('brand:languages.add') }).click();
  await page.getByRole('checkbox', { name: /Français/ }).check();
  await page
    .getByRole('button', { name: t('brand:languages.addDialog.submitCount', { count: 1 }) })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};

const openArticles = async (page: Page, locale: Locale): Promise<void> => {
  const t = strings(locale);
  await page.getByRole('link', { name: new RegExp(t('admin:nav.helpCenter')) }).click();
  await page.getByRole('heading', { name: t('helpCenter:tree.heading') }).waitFor();
};

test('lists what is missing and writes and publishes French from the English text', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const french = FRENCH[locale];
  await addFrench(page, locale);
  await openArticles(page, locale);

  const row = page.getByRole('row').filter({ hasText: TIMELINES[locale] });
  await expect(row).toContainText(t('helpCenter:languages.missingNamed', { language: french }));
  expect(await violations(page)).toEqual([]);

  await page.getByRole('link', { name: TIMELINES[locale] }).first().click();
  const languages = page.getByRole('group', { name: t('helpCenter:panel.language.group') });
  await expect(languages.getByRole('button')).toHaveCount(3);
  await languages.getByRole('button', { name: /Français/ }).click();

  const title = page.getByLabel(t('helpCenter:editor.title'), { exact: true });
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute(
    'placeholder',
    t('helpCenter:editor.titleIn', { language: french }),
  );
  expect(await violations(page)).toEqual([]);

  await page.getByRole('button', { name: t('helpCenter:editor.startFrom.en') }).click();
  await expect(title).toHaveValue('Refund timelines');
  const body = page.getByRole('textbox', { name: t('helpCenter:editor.body') });
  await expect(body).toHaveAttribute('lang', 'fr');
  await expect(
    languages.getByRole('button', { name: /Français/ }).getByText(t('helpCenter:status.draft')),
  ).toBeVisible();

  await title.fill('Délais de remboursement');
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: t('helpCenter:editor.saved', { time: '' }).trim() })
      .first(),
  ).toBeVisible();
  await page.getByRole('button', { name: t('helpCenter:editor.publish'), exact: true }).click();

  await expect(
    languages.getByRole('button', { name: /Français/ }).getByText(t('helpCenter:status.published')),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('opens the articles without French from the languages screen', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const language = FRENCH[locale];
  await addFrench(page, locale);

  await page.getByRole('button', { name: t('brand:languages.actionsFor', { language }) }).click();
  await page
    .getByRole('menuitem', { name: t('brand:languages.menu.articles', { language }) })
    .click();

  await expect(page.getByRole('combobox', { name: t('helpCenter:filters.language') })).toHaveText(
    t('helpCenter:filters.missingIn', { language }),
  );
  await expect(page.getByRole('link', { name: TIMELINES[locale] }).first()).toBeVisible();
});
