import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../src/app/preferences.js';
import { MOCK_BRAND_LANGUAGES_KEY } from '../src/ticketing/mock-languages.js';
import { expect, test } from './fixtures.js';
import { clickSettingsTab, clickSidebarPage, openSettingsArea, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * Brand texts in a third language (M17-10, `Admin/Translated-Texts`) in a real
 * browser, in both interface languages: the greeting, an auto-reply, a category,
 * a saved reply, the header links and "Write it" from Brand › Languages.
 */

test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (key) => window.localStorage.setItem(key, 'en,ar,fr'),
    MOCK_BRAND_LANGUAGES_KEY,
  );
});

const violations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

const overflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const frenchTab = (page: Page) => page.getByRole('tab', { name: /Français/ });

const openGreeting = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'channels');
  await clickSettingsTab(page, t, 'channels:tabs.widget');
  await frenchTab(page).click();
  return page.getByRole('textbox', { name: t('channels:widget.appearance.greeting') });
};

test('writes the chat greeting in French, starting from the English text', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const greeting = await openGreeting(page, locale);

  await expect(greeting).toHaveValue('');
  await expect(greeting).toHaveAttribute('lang', 'fr');
  await page
    .getByRole('button', {
      name: t('common:translated.copy', { text: t('common:translated.textName.en') }),
    })
    .click();
  await expect(greeting).not.toHaveValue('');
  await greeting.fill('Bonjour');
  await expect(greeting).toHaveValue('Bonjour');
  expect(await violations(page)).toEqual([]);
});

for (const view of [
  { name: 'on a phone', theme: 'light', size: { width: 390, height: 844 } },
  { name: 'in dark mode', theme: 'dark', size: { width: 1280, height: 800 } },
  // What a 1456 × 900 window has at 200 % zoom (DESIGN §10).
  { name: 'at 200 % zoom', theme: 'light', size: { width: 728, height: 450 } },
]) {
  test(`draws the language tabs ${view.name}`, async ({ page, appLocale: locale }) => {
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key as string, value as string),
      [THEME_STORAGE_KEY, view.theme],
    );
    const greeting = await openGreeting(page, locale);
    await page.setViewportSize(view.size);

    // The narrow shell draws the page again, on the default language.
    await frenchTab(page).click();
    await expect(greeting).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(await violations(page)).toEqual([]);
  });
}

test('writes an auto-reply in French on one row of tabs', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'channels');
  await clickSettingsTab(page, t, 'channels:tabs.outgoing');
  await page
    .getByRole('button', {
      name: t('channels:autoReplies.editTemplateAll', {
        kind: t('channels:template.kinds.acknowledgment'),
      }),
    })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('tablist')).toHaveCount(1);
  await dialog.getByRole('tab', { name: /Français/ }).click();
  await dialog.getByRole('textbox', { name: t('channels:template.subject') }).fill('Reçu');
  await dialog.getByRole('textbox', { name: t('channels:template.body') }).fill('Bien reçu');
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: t('channels:template.save') }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('renames a category in French', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  const orders = locale === 'en' ? 'Orders' : 'الطلبات';
  await signIn(page, locale);
  await page.getByRole('link', { name: new RegExp(t('admin:nav.helpCenter')) }).click();
  await page
    .getByRole('button', { name: t('helpCenter:tree.edit.action', { name: orders }) })
    .click();
  const dialog = page.getByRole('dialog', { name: t('helpCenter:tree.edit.category') });
  await expect(dialog.getByRole('tablist')).toHaveCount(1);
  await dialog.getByRole('tab', { name: /Français/ }).click();
  await dialog.getByRole('textbox', { name: t('helpCenter:tree.dialog.name') }).fill('Commandes');
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: t('helpCenter:tree.edit.save') }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('writes a saved reply in French', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'automation');
  await clickSettingsTab(page, t, 'rules:tabs.macros');
  await page.getByRole('button', { name: t('macros:list.new'), exact: true }).click();
  await page.getByRole('menuitem', { name: t('macros:list.newKind.canned') }).click();
  await page.getByLabel(t('macros:editor.name')).fill('Merci');
  const reply = page.getByRole('textbox', { name: t('macros:editor.reply.name') });
  await reply.fill('Thanks');
  await frenchTab(page).click();
  await reply.fill('Merci ');
  await page.getByRole('button', { name: t('macros:editor.placeholders.open') }).click();
  await page.getByRole('option', { name: /contact\.first_name/ }).click();
  await expect(reply).toHaveValue('Merci {{contact.first_name}}');
  expect(await violations(page)).toEqual([]);
  await page.getByRole('button', { name: t('macros:editor.create') }).click();

  await expect(page.getByRole('button', { name: /^Merci/ })).toBeVisible();
});

test('writes a header link label in French under one column', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);
  await page.getByRole('link', { name: new RegExp(t('admin:nav.helpCenter')) }).click();
  await clickSidebarPage(page, t, 'helpCenter', t('helpCenter:tabs.settings'));
  const card = page.getByRole('region', { name: t('helpCenter:site.links.heading') });
  await card.getByRole('tab', { name: /Français/ }).click();
  const label = card.getByRole('textbox', {
    name: t('helpCenter:site.links.languageLabel', {
      name: locale === 'en' ? 'Main site' : 'الموقع الرئيسي',
      language: t('common:translated.language.fr'),
    }),
  });
  await label.fill('Site principal');
  await expect(label).toHaveAttribute('lang', 'fr');
  expect(await violations(page)).toEqual([]);
});

test('takes the reader from a missing text to its form', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await signIn(page, locale);
  await openSettingsArea(page, t, 'brand');
  await clickSettingsTab(page, t, 'brand:tabs.languages');
  await page
    .getByRole('button', {
      name: t('brand:languages.missingTextsFor', {
        count: 5,
        language: t('common:translated.language.fr'),
      }),
    })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page
    .getByRole('link', {
      name: t('brand:languages.missing.writeLabel', {
        text: t('brand:languages.missing.kinds.chat_greeting', { count: 1 }),
      }),
    })
    .click();

  await expect(frenchTab(page)).toHaveAttribute('aria-selected', 'true');
});
