import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { MOCK_ROLE_STORAGE } from '../src/auth/mock-api.js';
import { MOCK_QUICK_SEARCH_FAIL_STORAGE } from '../src/palette/api.js';
import { MOCK_TICKET_REFUND } from '../src/tickets/mock-api.js';
import { expect, test } from './fixtures.js';
import { signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * M17-07 in a phone-sized browser, in both languages (`Admin/Mobile-Tabs`,
 * `-LargeScreenOnly`): the bottom bar, Search, Notifications, You and the page
 * that asks for a larger screen. The ticket's own screens are in
 * `phone-tickets.spec.ts`.
 */

test.use({ reducedMotion: 'reduce' });

type Translate = ReturnType<typeof strings>;

async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} — ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  );
}

/** Nothing scrolls sideways at 320 px, the narrowest width asked for. */
async function fitsAt320(page: Page): Promise<void> {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
  if (size !== null) {
    await page.setViewportSize(size);
  }
}

async function isTouchSized(...targets: Locator[]): Promise<void> {
  for (const target of targets) {
    const box = await target.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
}

const bar = (page: Page, t: Translate): Locator =>
  page.getByRole('navigation', { name: t('admin:nav.label') });

const tab = (page: Page, t: Translate, key: string): Locator =>
  bar(page, t).getByRole('link', { name: new RegExp(`^${t(key as never)}`) });

test('the bottom bar leads to its four destinations and marks the current one', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);

  const links = bar(page, t).getByRole('link');
  await expect(links).toHaveCount(4);
  await isTouchSized(...(await links.all()));

  await tab(page, t, 'admin:phone.nav.search').click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(tab(page, t, 'admin:phone.nav.search')).toHaveAttribute('aria-current', 'page');

  await tab(page, t, 'admin:phone.nav.you').click();
  await expect(page).toHaveURL(/\/you$/);

  await tab(page, t, 'admin:nav.tickets').click();
  await expect(page).toHaveURL(/\/tickets/);
});

test('search finds a ticket, and Back from it returns to the same results', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.search').click();

  const field = page.getByRole('searchbox', { name: t('admin:phone.search.placeholder') });
  await expect(field).toBeFocused();
  await field.fill('1042');
  const result = page.getByRole('link', { name: /HD-1042/ });
  await expect(result).toBeVisible();
  await expect(
    page.getByRole('link', { name: t('admin:palette.seeAll', { query: '⁨1042⁩' }) }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await fitsAt320(page);
  await isTouchSized(result, page.getByRole('button', { name: t('admin:phone.search.clear') }));

  await result.click();
  await expect(page).toHaveURL(new RegExp(MOCK_TICKET_REFUND));
  await expect(bar(page, t)).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/\/search\?q=1042$/);
  await expect(field).toHaveValue('1042');
});

test('search says when a part of it could not load', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, 'contacts');
  }, MOCK_QUICK_SEARCH_FAIL_STORAGE);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.search').click();

  await page.getByRole('searchbox', { name: t('admin:phone.search.placeholder') }).fill('1042');

  await expect(
    page.getByText(t('admin:palette.failed', { section: t('admin:palette.groups.contacts') })),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /HD-1042/ })).toBeVisible();
});

test('notifications open their ticket, and Back returns to the list', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);
  await tab(page, t, 'admin:notifications.bell.label').click();

  await expect(
    page.getByRole('heading', { level: 1, name: t('admin:notifications.panel.title') }),
  ).toBeVisible();
  const rows = page.getByRole('main').getByRole('listitem').getByRole('link');
  await expect(rows.first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await fitsAt320(page);
  await isTouchSized(
    rows.first(),
    page.getByRole('button', { name: t('admin:notifications.panel.markAllRead') }),
    page.getByRole('link', { name: t('admin:notifications.panel.settings') }),
    page.getByRole('button', { name: t('admin:notifications.panel.all'), exact: true }),
  );

  await rows.first().click();
  await expect(page).toHaveURL(/\/tickets\//);
  await page.goBack();
  await expect(page).toHaveURL(/\/notifications$/);

  await page.getByRole('button', { name: t('admin:notifications.panel.markAllRead') }).click();
  await expect(
    page.getByRole('button', { name: t('admin:notifications.panel.markAllRead') }),
  ).toBeDisabled();
});

test('You changes the theme in a sheet that Back closes, and signs out', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.you').click();

  const theme = page.getByRole('button', { name: new RegExp(`^${t('admin:theme.label')}`) });
  await expect(theme).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await fitsAt320(page);
  const presence = page.getByRole('switch', { name: t('admin:phone.you.online') });
  await isTouchSized(presence, theme);

  await presence.click();
  await expect(presence).not.toBeChecked();

  const sheet = page.getByRole('dialog', { name: t('admin:theme.label') });
  await theme.click();
  await expect(sheet).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/you$/);
  await expect(theme).toBeFocused();

  await theme.click();
  await sheet.getByRole('button', { name: t('admin:theme.dark') }).click();
  await expect(sheet).toBeHidden();
  await expect(theme).toContainText(t('admin:theme.dark'));

  // The phone turned on its side draws the wider layout, where You still works.
  const upright = page.viewportSize() as { width: number; height: number };
  await page.setViewportSize({ width: 844, height: 390 });
  await theme.click();
  await sheet.getByRole('button', { name: t('admin:theme.light') }).click();
  await expect(sheet).toBeHidden();
  await expect(theme).toContainText(t('admin:theme.light'));
  await page.setViewportSize(upright);

  await page.getByRole('button', { name: t('admin:currentUser.signOut') }).click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test('Settings ask for a larger screen, and open here when told to', async ({
  page,
  appLocale: locale,
  context,
}) => {
  const t = strings(locale);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.you').click();
  await page.getByRole('link', { name: new RegExp(`^${t('admin:nav.settings')}`) }).click();

  await expect(
    page.getByRole('heading', { level: 2, name: t('admin:phone.largeScreen.title') }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await fitsAt320(page);
  const copy = page.getByRole('button', { name: t('admin:phone.largeScreen.copy') });
  const anyway = page.getByRole('button', { name: t('admin:phone.largeScreen.openAnyway') });
  await isTouchSized(
    copy,
    anyway,
    page.getByRole('button', { name: t('admin:phone.header.back') }),
  );

  await copy.click();
  await expect(page.getByText(t('admin:phone.largeScreen.copied'))).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/settings/');

  await anyway.click();
  await expect(anyway).toBeHidden();
  await page.getByRole('button', { name: t('admin:phone.header.menu') }).click();
  await page
    .getByRole('navigation', { name: t('admin:nav.label') })
    .getByRole('link', { name: t('brand:tabs.general') })
    .first()
    .click();
  await expect(anyway).toBeHidden();

  // One choice for every area made for a computer.
  await tab(page, t, 'admin:phone.nav.you').click();
  await page.getByRole('link', { name: new RegExp(`^${t('admin:nav.reports')}`) }).click();
  await expect(page).toHaveURL(/\/reports/);
  await expect(anyway).toBeHidden();
});

test('a link that cannot be copied says so', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('refused')) },
    });
  });
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.you').click();
  await page.getByRole('link', { name: new RegExp(`^${t('admin:nav.reports')}`) }).click();

  await page.getByRole('button', { name: t('admin:phone.largeScreen.copy') }).click();

  await expect(page.getByText(t('admin:phone.largeScreen.copyFailed'))).toBeVisible();
});

test('an Agent is not offered Reports, and contacts keep a way back', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, 'agent');
  }, MOCK_ROLE_STORAGE);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.you').click();

  await expect(page.getByRole('link', { name: t('admin:nav.contacts') })).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(`^${t('admin:nav.reports')}`) }),
  ).toHaveCount(0);

  await page.getByRole('link', { name: t('admin:nav.contacts') }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  await fitsAt320(page);
  await page.getByRole('button', { name: t('admin:phone.header.back') }).click();
  await expect(page).toHaveURL(/\/you$/);
});

test('search says so when nothing matches', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.search').click();

  await page.getByRole('searchbox', { name: t('admin:phone.search.placeholder') }).fill('zzzqqq');

  // The words are isolated where they are quoted, so they read in their own direction.
  await expect(
    page.getByText(t('admin:palette.noResults.title', { query: 'zzzqqq' })),
  ).toBeVisible();
  const everything = page.getByRole('link', { name: t('admin:palette.noResults.action') });
  await isTouchSized(everything);
  expect(await violations(page)).toEqual([]);
  await fitsAt320(page);
});

test('You switches the brand, opens the shortcuts and changes the language', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await signIn(page, locale);
  await tab(page, t, 'admin:phone.nav.you').click();

  const brand = page.getByRole('button', { name: new RegExp(t('admin:phone.you.switchBrand')) });
  await isTouchSized(brand);
  await brand.click();
  const brands = page.getByRole('dialog', { name: t('admin:phone.you.switchBrand') });
  await brands.getByRole('button', { name: 'Helpdock EU' }).click();
  await expect(brands).toBeHidden();
  await expect(brand).toContainText('Helpdock EU');

  await page.getByRole('button', { name: t('tickets:keyboard.label') }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  const other = locale === 'en' ? 'ar' : 'en';
  await page
    .getByRole('button', {
      name: t('common:language.switchTo', { language: t(`common:language.${other}`) }),
    })
    .click();
  await expect(page.locator('html')).toHaveAttribute('dir', other === 'ar' ? 'rtl' : 'ltr');
  await expect(
    page.getByRole('heading', { level: 1, name: strings(other)('admin:phone.you.title') }),
  ).toBeVisible();
});
