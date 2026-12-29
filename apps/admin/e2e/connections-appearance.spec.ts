import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../src/app/preferences.js';
import { MOCK_CONNECTIONS_STORAGE, MOCK_RECORDS_STORAGE } from '../src/connections/mock-api.js';
import { isolate } from '../src/screens/tickets/format.js';
import { MOCK_TICKET_REFUND } from '../src/tickets/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp, submitPassword, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * Connected systems in the dark theme and at the width the 1456 px artboard
 * window has at 200 % zoom (DESIGN §10), in both languages: the list, a setup dialog and the
 * record card.
 */

test.use({ reducedMotion: 'reduce' });

const APPEARANCES = [
  { name: 'in the dark theme', theme: 'dark', size: { width: 1456, height: 900 } },
  { name: 'at 200 % zoom', theme: 'light', size: { width: 728, height: 450 } },
] as const;

const open = async (
  page: Page,
  locale: Locale,
  { theme, size }: (typeof APPEARANCES)[number],
  path: string,
) => {
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key as string, value as string);
      }
    },
    [
      [THEME_STORAGE_KEY, theme],
      [MOCK_CONNECTIONS_STORAGE, 'seeded'],
      [MOCK_RECORDS_STORAGE, 'ok'],
    ],
  );
  await page.setViewportSize(size);
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, path);
};

const violations = async (page: Page, within?: string): Promise<string[]> => {
  const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  const result = await (within === undefined ? builder : builder.include(within)).analyze();

  return result.violations.map((violation) => `${violation.id}: ${violation.help}`);
};

const pageOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const appearance of APPEARANCES) {
  test(`lists the systems and sets one up ${appearance.name}`, async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await open(page, locale, appearance, '/settings/brand/connections');

    await expect(
      page.getByRole('table', { name: t('connections:settings.table.label') }),
    ).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    expect(await violations(page)).toEqual([]);

    await page.getByRole('button', { name: t('connections:settings.add') }).click();
    await page.getByRole('radio', { name: t('connections:settings.kinds.custom') }).check();
    await page.getByRole('button', { name: t('connections:settings.choose.continue') }).click();

    const dialog = page.getByRole('dialog', { name: t('connections:settings.setup.title') });
    await expect(dialog.getByLabel(t('connections:settings.setup.address'))).toBeVisible();
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await violations(page)).toEqual([]);
  });

  test(`shows the customer’s orders ${appearance.name}`, async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await open(page, locale, appearance, `/tickets/${MOCK_TICKET_REFUND}?view=all`);
    // Below the three-column layout the card is in the details drawer.
    if (appearance.size.width < 900) {
      await page.getByRole('button', { name: t('tickets:header.details') }).click();
    }

    const orders = page.getByRole('region', { name: t('connections:card.orders'), exact: true });
    await expect(orders.getByRole('link', { name: /#2041/ })).toBeVisible();
    expect(await orders.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    // The card alone: the thread and composer around it are not this spec's.
    await orders.evaluate((element) => element.setAttribute('data-scanned', ''));
    expect(await violations(page, '[data-scanned]')).toEqual([]);
  });
}

test('keeps a system’s name whole inside a dialog’s title', async ({ page, appLocale: locale }) => {
  const t = strings(locale);
  await open(page, locale, APPEARANCES[0], '/settings/brand/connections');

  const name = 'Booking system';
  await page
    .getByRole('button', { name: t('connections:settings.table.actionsFor', { name }) })
    .click();
  await page.getByRole('menuitem', { name: t('connections:settings.menu.edit') }).click();

  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText(
    t('connections:settings.edit.title', { name: isolate(name) }),
    { useInnerText: false },
  );
});
