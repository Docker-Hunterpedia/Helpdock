import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_SESSION_STORAGE } from '../src/auth/mock-api.js';
import { expect, test } from './fixtures.js';
import { goInApp } from './flows.js';
import { openPhoneTickets } from './phone-flows.js';
import { strings } from './strings.js';

/** M17-07: the browser's history under a phone's sheets and screens, in both languages. */

test.use({ reducedMotion: 'reduce' });

const layerCount = (page: Page): Promise<number> =>
  page.evaluate(() => window.history.state?.usr?.layers?.length ?? 0);

/**
 * The list, with the router's count of the entries behind: `goInApp` adds an
 * entry without one, which no move inside the app does.
 */
async function openList(page: Page, locale: Locale): Promise<void> {
  await openPhoneTickets(page, locale);
  await page.evaluate(() => {
    window.history.replaceState({ ...window.history.state, idx: 1 }, '');
  });
}

const ticketLink = (page: Page) => page.getByRole('link', { name: /HD-1042/ });

type Layer = 'filter' | 'views' | 'details' | 'choice' | 'writing';

for (const layer of ['filter', 'views', 'details', 'choice', 'writing'] satisfies Layer[]) {
  test(`draws no ${layer} layer after a reload`, async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await openList(page, locale);
    // From here a load finds a session, as a real one would by its cookie.
    await page.evaluate(
      (key) => window.localStorage.setItem(key, 'signed-in'),
      MOCK_SESSION_STORAGE,
    );
    if (layer === 'filter') {
      await page.getByRole('button', { name: t('tickets:list.filter'), exact: true }).click();
    } else if (layer === 'views') {
      await page.getByRole('button', { name: new RegExp(t('tickets:views.all')) }).click();
    } else {
      await ticketLink(page).click();
      if (layer === 'writing') {
        await page.getByRole('button', { name: t('tickets:phone.note'), exact: true }).click();
      } else {
        await page.getByRole('button', { name: t('tickets:header.details') }).click();
        if (layer === 'choice') {
          await page
            .getByRole('dialog', { name: t('tickets:phone.details') })
            .getByRole('button', { name: new RegExp(`^${t('tickets:details.priority')}`) })
            .click();
        }
      }
    }
    await expect(page.getByRole('dialog').first()).toBeVisible();
    const url = page.url();

    await page.reload();

    await expect.poll(() => layerCount(page)).toBe(0);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Still the app, on the screen under the layer.
    expect(new URL(page.url()).pathname).toBe(new URL(url).pathname);
    // The entries the layer added are behind nobody: one press leaves the screen.
    if (layer === 'details' || layer === 'choice' || layer === 'writing') {
      await page.goBack();
      await expect(page).toHaveURL(/\/tickets\?view=all/);
    }
  });
}

for (const origin of ['/notifications', '/search?q=1042'] as const) {
  test(`goes back once to ${origin}, then past it`, async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await openList(page, locale);
    if (origin === '/notifications') {
      await page.getByRole('link', { name: t('admin:notifications.bell.label') }).click();
    } else {
      await page.getByRole('link', { name: t('admin:phone.nav.search') }).click();
      await page.getByRole('searchbox', { name: t('admin:phone.search.placeholder') }).fill('1042');
    }
    await expect(page).toHaveURL(new RegExp(origin.replace('?', '\\?')));
    await page.getByRole('link', { name: /HD-10/ }).first().click();
    await expect(page).toHaveURL(/\/tickets\/[0-9a-f-]+/);

    await page.getByRole('button', { name: t('tickets:phone.back'), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(origin.replace('?', '\\?')));

    await page.goBack();
    await expect(page).toHaveURL(/\/tickets\?view=all/);
  });
}

test('opens no drawer on a wider window for a key pressed on the phone', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await ticketLink(page).click();
  await expect(page.getByRole('region', { name: t('tickets:header.label') })).toBeVisible();
  await page.keyboard.press('p');
  await expect(page.getByRole('dialog').first()).toBeVisible();

  await page.setViewportSize({ width: 800, height: 844 });

  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('keeps only the current tab and the switch visible in forced colours', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await page.emulateMedia({ forcedColors: 'active' });
  const nav = page.getByRole('navigation', { name: t('admin:nav.label') });
  const borders = await nav.getByRole('link').evaluateAll((links) =>
    links.map((link) => {
      const style = getComputedStyle(link);
      return {
        current: link.getAttribute('aria-current') === 'page',
        border: style.borderTopColor,
      };
    }),
  );
  const current = borders.filter((tab) => tab.current);
  const others = new Set(borders.filter((tab) => !tab.current).map((tab) => tab.border));
  expect(others.size).toBe(1);
  expect(current.map((tab) => tab.border)).not.toContain([...others][0]);

  await goInApp(page, '/you');
  const parts = await page
    .getByRole('switch', { name: t('admin:phone.you.online') })
    .evaluate((row) => {
      const track = row.querySelector('[aria-hidden="true"] > span')?.parentElement as HTMLElement;
      const thumb = track.firstElementChild as HTMLElement;
      return [getComputedStyle(track).backgroundColor, getComputedStyle(thumb).backgroundColor];
    });
  expect(parts[0]).not.toBe(parts[1]);
});
