import type { BrowserContext, Page } from '@playwright/test';
import { strings } from '../strings.js';
import { contextOptionsOf, expect, signInAsAdmin, test } from './admin-session.js';
import { type ApiReplica, adminDist, SKIP_ENV, startApiReplica } from './install.js';

/**
 * The installed app's service worker and offline page (M17-06), in a real
 * browser against the built admin served by the api, which is the only place
 * the worker's own headers and policies apply.
 */

test.skip(process.env[SKIP_ENV] === '1', 'Docker is not available');
test.describe.configure({ mode: 'serial' });

// Not one of the ports the install's own processes and stand-ins take (3092, 3095 to 3099).
const PORT = Number(process.env.HD_E2E_INSTALLED_APP_PORT ?? 3091);

const OFFLINE_ONLY = [
  '/_hd/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2',
  '/_hd/fonts/ibm-plex-sans-latin-400-normal.woff2',
  '/offline.css',
  '/offline.html',
  '/offline.js',
];

let replica: ApiReplica | undefined;
let context: BrowserContext;
let page: Page;

const cachedPaths = (): Promise<string[]> =>
  page.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        paths.push(new URL(request.url).pathname);
      }
    }
    return paths.sort();
  });

test.beforeAll(async ({ browser }, workerInfo) => {
  replica = await startApiReplica(PORT, (origin) => ({
    APP_URL: origin,
    ADMIN_DIST_DIR: adminDist,
  }));
  context = await browser.newContext({
    ...contextOptionsOf(workerInfo.project.use),
    baseURL: replica.origin,
  });
  page = await context.newPage();
});

test.afterAll(async () => {
  await context?.close();
  await replica?.kill();
});

test('the worker installs and keeps only the offline files after a signed-in session', async () => {
  await signInAsAdmin(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  // Screens that read the api, loaded through the worker.
  // Each is waited for: a load abandoned while it rotates the refresh cookie
  // would leave the browser holding a spent one.
  const navigation = page.getByRole('navigation', { name: strings('en')('admin:nav.label') });
  for (const path of ['/tickets', '/contacts']) {
    await page.goto(path);
    await expect(navigation).toBeVisible();
  }

  expect(await cachedPaths()).toEqual(OFFLINE_ONLY);
});

test('links the manifest of its language and serves it as one', async () => {
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('/manifest.webmanifest');

  const response = await page.request.get(href ?? '');
  expect(response.headers()['content-type']).toContain('application/manifest+json');
});

for (const { locale, dir, title, retry } of [
  { locale: 'en' as const, dir: 'ltr', title: 'You’re offline', retry: 'Try again' },
  { locale: 'ar' as const, dir: 'rtl', title: 'أنت غير متصل بالإنترنت', retry: 'إعادة المحاولة' },
]) {
  test(`a page load offline shows the offline page in ${locale}, and returns online`, async () => {
    await page.evaluate((value) => localStorage.setItem('helpdock.admin.locale', value), locale);
    await context.setOffline(true);

    await page.goto('/tickets');

    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('button', { name: retry })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', dir);

    await context.setOffline(false);

    await expect(page.getByRole('heading', { name: title })).toBeHidden();
    await expect(
      page.getByRole('navigation', { name: strings(locale)('admin:nav.label') }),
    ).toBeVisible();
  });
}

test('says the server cannot be reached when the internet works', async () => {
  await page.evaluate(() => localStorage.setItem('helpdock.admin.locale', 'en'));
  await replica?.kill();
  replica = undefined;

  await page.goto('/tickets');

  await expect(page.getByRole('heading', { name: 'Helpdock can’t be reached' })).toBeVisible();
  expect(await cachedPaths()).toEqual(OFFLINE_ONLY);
});
