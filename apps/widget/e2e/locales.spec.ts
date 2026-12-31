import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import {
  expect,
  startClockBeforeOpening,
  strings,
  test,
  violations,
  widgetWindow,
} from './fixtures.js';

/**
 * Languages beyond English and Arabic (M17-01, `Widget/Locale-FA`). French has
 * a catalog, loaded as its own chunk; Persian has none yet, so it shows the
 * English words mirrored, with Persian dates.
 */

const require = createRequire(import.meta.url);
const french = () =>
  JSON.parse(readFileSync(require.resolve('@helpdock/i18n/locales/fr/widget.json'), 'utf8'));
const FRENCH_CHUNK = '**/locales/fr/widget.json*';

const en = strings('en');

const open = async (page: Page, query: string, launcherName: string) => {
  await page.goto(`/?${query}`);
  await page.getByRole('button', { name: launcherName }).click();
};

test('French words, direction and language, with no other language first', async ({ page }) => {
  const fr = french();
  await open(page, 'locale=fr', fr.launcher.open);
  const window = page.getByRole('region', { name: fr.window.label });

  await expect(window.getByRole('heading', { name: 'Assistance Helpdock' })).toBeVisible();
  const composer = window.getByRole('textbox', { name: fr.composer.label });
  await expect(composer).toHaveAttribute('placeholder', fr.composer.placeholder);
  await composer.fill('Bonjour');
  await composer.press('Enter');
  await expect(window.getByText(fr.thread.today)).toBeVisible();
  await expect(page.locator('helpdock-widget')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('helpdock-widget')).toHaveAttribute('dir', 'ltr');
  expect(await violations(page)).toEqual([]);
});

test('a key the French catalog lacks shows in English', async ({ page }) => {
  const fr = french();
  const { placeholder: _, ...composerWithout } = fr.composer;
  await page.route(FRENCH_CHUNK, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `export default ${JSON.stringify({ ...fr, composer: composerWithout })};`,
    }),
  );

  await open(page, 'locale=fr', fr.launcher.open);
  const window = page.getByRole('region', { name: fr.window.label });

  await expect(window.getByRole('textbox', { name: fr.composer.label })).toHaveAttribute(
    'placeholder',
    en('composer.placeholder'),
  );
});

test('a French chunk that cannot be fetched leaves a working chat in English', async ({ page }) => {
  await page.route(FRENCH_CHUNK, (route) => route.abort());

  await open(page, 'locale=fr', en('launcher.open'));
  const window = widgetWindow(page, 'en');
  const composer = window.getByRole('textbox', { name: en('composer.label') });
  await composer.fill('Hello');
  await composer.press('Enter');

  await expect(window.getByText('Hello', { exact: true })).toBeVisible();
  await expect(window.getByText(en('message.sent'))).toBeVisible();
});

test('Persian mirrors the window and names the day in Persian', async ({ page }) => {
  await startClockBeforeOpening(page);
  await open(page, 'locale=fa&availability=closed', en('launcher.open'));
  const window = widgetWindow(page, 'en');

  await expect(page.locator('helpdock-widget')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('helpdock-widget')).toHaveAttribute('lang', 'fa');
  await expect(window.getByRole('status').filter({ hasText: 'یکشنبه' })).toBeVisible();
  const [send, box] = await Promise.all([
    window.getByRole('button', { name: en('composer.send') }).boundingBox(),
    window.boundingBox(),
  ]);
  expect((send?.x ?? 0) + (send?.width ?? 0) / 2).toBeLessThan(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
  );
  expect(await violations(page)).toEqual([]);
});

test('Persian dates an article by the Persian calendar', async ({ page }) => {
  await open(page, 'locale=fa&mode=helpcenter', en('launcher.open'));
  const window = widgetWindow(page, 'en');
  await window.getByRole('link', { name: /^Refund timelines/ }).click();

  // Latin digits, a year of the Persian calendar.
  await expect(window.getByText(/Updated \d{1,2} \S+ 14\d\d/)).toBeVisible();
});

test('a long launcher label stays on one line inside a 320 px page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(
    `/?locale=de&label=${encodeURIComponent('Mengobrol dengan kami, Chatten Sie mit uns')}`,
  );
  const launcher = page.getByRole('button', { name: en('launcher.open') });
  await expect(launcher).toBeVisible();

  const box = await launcher.boundingBox();
  expect(box?.height).toBe(56);
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
});
