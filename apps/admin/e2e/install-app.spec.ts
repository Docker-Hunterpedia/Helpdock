import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import type { Page } from '@playwright/test';
import { MOCK_INSTALL_STORAGE } from '../src/install/installable.js';
import { MOCK_UPDATES_STORAGE } from '../src/install/update-check.js';
import { MOCK_DEVICES_STORAGE } from '../src/notifications/mock-api.js';
import { PUSH_SUBSCRIPTION_STORAGE } from '../src/notifications/push-storage.js';
import { expect, test } from './fixtures.js';
import { fillSignIn, goInApp, signIn, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * M17-06 and M17-08 in the browser (artboards `Admin/Me-InstallApp`,
 * `Admin/Me-Devices` and `Admin/InstalledApp`). What this browser can do is the
 * mock `Installable`, steered by a storage key: no test browser offers to
 * install anything, and none of them is an iPhone.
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

const setStorage = (page: Page, key: string, value: string) =>
  page.addInitScript(
    ([name, stored]) => window.localStorage.setItem(name as string, stored as string),
    [key, value],
  );

const openTab = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  await signIn(page, locale);
  await goInApp(page, '/settings/account/notifications');
  await page.getByRole('heading', { name: t('me:notifications.heading') }).waitFor();
};

const installCard = (page: Page, locale: Locale) =>
  page.getByRole('region', { name: strings(locale)('me:notifications.install.title') });

const devicesCard = (page: Page, locale: Locale) =>
  page.getByRole('region', { name: strings(locale)('me:notifications.devices.heading') });

test.describe('the install card', () => {
  const states = [
    ['ready', 'me:notifications.install.intro'],
    ['manual', 'me:notifications.install.intro'],
    ['mac-safari', 'me:notifications.install.intro'],
    ['ios', 'me:notifications.install.iosIntro'],
    ['android', 'me:notifications.install.intro'],
    ['cannot', 'me:notifications.install.cannot'],
    ['insecure', 'me:notifications.install.insecure'],
    ['installed', 'me:notifications.install.using'],
  ] as const;

  for (const [state, key] of states) {
    test(`says what to do when ${state}`, async ({ page, appLocale: locale }) => {
      const t = strings(locale);
      await setStorage(page, MOCK_INSTALL_STORAGE, state);
      await openTab(page, locale);

      await expect(installCard(page, locale).getByText(t(key), { exact: true })).toBeVisible();
      await expect(
        installCard(page, locale).getByRole('button', {
          name: t('me:notifications.install.button'),
          exact: true,
        }),
      ).toHaveCount(state === 'ready' ? 1 : 0);
      expect(await violations(page)).toEqual([]);
    });
  }

  test('gives another device the address and its steps', async ({
    page,
    context,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openTab(page, locale);

    await installCard(page, locale)
      .getByRole('button', { name: t('me:notifications.install.other') })
      .click();
    const dialog = page.getByRole('dialog', { name: t('me:notifications.install.dialog.title') });
    const origin = await page.evaluate(() => window.location.origin);
    await expect(dialog.getByText(origin)).toBeVisible();
    await expect(dialog.getByText(t('me:notifications.install.dialog.iosNeeds'))).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await dialog
      .getByRole('button', { name: t('me:notifications.install.dialog.copy'), exact: true })
      .click();
    await expect(page.getByText(t('me:notifications.install.dialog.copied'))).toBeVisible();

    await dialog
      .getByRole('button', { name: t('me:notifications.install.dialog.tabs.computer') })
      .click();
    await expect(
      dialog.getByText(t('me:notifications.install.dialog.macSafari'), { exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole('button', { name: t('me:notifications.install.dialog.done'), exact: true })
      .click();
    await expect(dialog).toBeHidden();
  });
});

test.describe('the devices card', () => {
  const OTHERS = JSON.stringify([
    { label: 'Windows', installed: true },
    { label: 'Chrome · Android', daysAgo: 1 },
  ]);

  test('lists the other devices and removes one after asking', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await setStorage(page, MOCK_DEVICES_STORAGE, OTHERS);
    await openTab(page, locale);
    const card = devicesCard(page, locale);
    const name = t('me:notifications.devices.app', { system: 'Windows' });

    await expect(card.getByText(name)).toBeVisible();
    await expect(card.getByText(t('me:notifications.devices.usedYesterday'))).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await card
      .getByRole('button', { name: t('me:notifications.devices.removeNamed', { device: name }) })
      .click();
    const dialog = page.getByRole('dialog', {
      name: t('me:notifications.devices.removeTitle'),
    });
    await expect(
      dialog.getByRole('link', { name: t('me:notifications.devices.security') }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await dialog
      .getByRole('button', { name: t('me:notifications.devices.remove'), exact: true })
      .click();

    await expect(card.getByText(name)).toBeHidden();
    await expect(card.getByText('Chrome · Android')).toBeVisible();
  });

  test('tells an iPhone browser tab to install first', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await setStorage(page, MOCK_INSTALL_STORAGE, 'ios');
    await openTab(page, locale);

    await expect(
      devicesCard(page, locale).getByText(
        t('me:notifications.devices.iosHeading', { browser: 'Chrome', device: 'iPhone' }),
      ),
    ).toBeVisible();
  });
});

test.describe('the running app', () => {
  test('says the server was updated, and waits for Reload', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await setStorage(page, MOCK_UPDATES_STORAGE, 'on');
    await signIn(page, locale);
    // What `fetch('/')` answers from now on; the page itself was loaded before.
    await page.route(
      (url) => url.pathname === '/',
      (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<meta name="helpdock:version" content="99.0.0">',
        }),
    );
    const message = page.getByText(t('admin:update.message'));
    await expect(message).toBeHidden();

    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

    await expect(message).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.unroute((url) => url.pathname === '/');
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: t('admin:update.reload') }).click(),
    ]);
  });

  test('opens the address of a notification the worker passes on', async ({
    page,
    appLocale: locale,
  }) => {
    await signIn(page, locale);

    const answer = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (event) => {
            resolve(event.data);
          };
          navigator.serviceWorker.dispatchEvent(
            new MessageEvent('message', {
              data: { type: 'helpdock:open', url: '/settings/account/security' },
              ports: [channel.port2],
            }),
          );
        }),
    );

    expect(answer).toEqual({ type: 'helpdock:opened' });
    await expect(page).toHaveURL(/\/settings\/account\/security$/);
  });

  test('reaches a shortcut after signing in', async ({ page, appLocale: locale }) => {
    const t = strings(locale);

    await page.goto('/tickets?shortcut=new');
    await fillSignIn(page, locale);
    await submitTotp(page, locale);

    await expect(page.getByRole('dialog', { name: t('tickets:newTicket.title') })).toBeVisible();
    await expect(page).not.toHaveURL(/shortcut=/);
    expect(await violations(page)).toEqual([]);
  });

  test('turns this browser off when signing out', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await openTab(page, locale);
    await devicesCard(page, locale)
      .getByRole('button', { name: t('me:notifications.devices.turnOn') })
      .click();
    await expect(
      devicesCard(page, locale).getByText(t('me:notifications.devices.on'), { exact: true }),
    ).toBeVisible();

    await page
      .getByRole('button', { name: t('admin:currentUser.menuLabel', { name: 'Lina Haddad' }) })
      .click();
    await page.getByRole('menuitem', { name: t('admin:currentUser.signOut') }).click();

    await expect(
      page.getByRole('button', { name: t('auth:signIn.submit'), exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), PUSH_SUBSCRIPTION_STORAGE),
    ).toBeNull();

    // Without a reload, so the mock browser still remembers what it was told.
    await fillSignIn(page, locale);
    await submitTotp(page, locale);
    await page.getByRole('navigation', { name: t('admin:nav.label') }).waitFor();
    await goInApp(page, '/settings/account/notifications');
    await expect(
      devicesCard(page, locale).getByText(t('me:notifications.devices.off'), { exact: true }),
    ).toBeVisible();
  });
});
