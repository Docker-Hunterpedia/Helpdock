import type { Page } from '@playwright/test';
import { MOCK_TICKET_SIGN_IN } from '../src/tickets/mock-api.js';
import { expect, test } from './fixtures.js';
import { fillSignIn, goInApp, openTicket, signIn, submitTotp } from './flows.js';
import { strings } from './strings.js';

/**
 * An unsent reply outlives a move to another ticket, the notification click included,
 * and not a sign-out. It is held in memory, so these never reload the page.
 */

/** What the service worker posts to an open window when a notification is clicked. */
const clickNotification = (page: Page, url: string) =>
  page.evaluate(
    (target) =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => {
          resolve(event.data);
        };
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'helpdock:open', url: target },
            ports: [channel.port2],
          }),
        );
      }),
    url,
  );

test('keeps an unsent note while a notification takes the agent elsewhere, until sign-out', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const composer = page.getByRole('form', { name: t('tickets:composer.label') });
  const message = composer.getByRole('textbox', { name: t('tickets:composer.bodyLabel') });
  const noteTab = composer.getByRole('button', { name: t('tickets:composer.note'), exact: true });

  await signIn(page, locale);
  await openTicket(page, locale, 'HD-1042');
  await noteTab.click();
  await message.fill('Ask billing first');
  const address = new URL(page.url()).pathname;

  await clickNotification(page, `/tickets/${MOCK_TICKET_SIGN_IN}`);
  await expect(page).toHaveURL(new RegExp(MOCK_TICKET_SIGN_IN));
  await expect(message).toHaveValue('');
  await expect(noteTab).toHaveAttribute('aria-pressed', 'false');

  await clickNotification(page, address);
  await expect(message).toHaveValue('Ask billing first');
  await expect(noteTab).toHaveAttribute('aria-pressed', 'true');

  const accountMenu = page.getByRole('button', {
    name: t('admin:currentUser.menuLabel', { name: 'Lina Haddad' }),
  });
  await accountMenu.click();
  await page.getByRole('menuitem', { name: t('admin:currentUser.signOut') }).click();
  await expect(
    page.getByRole('button', { name: t('auth:signIn.submit'), exact: true }),
  ).toBeVisible();
  await fillSignIn(page, locale);
  await submitTotp(page, locale);
  await expect(accountMenu).toBeVisible();
  await goInApp(page, address);

  await expect(message).toHaveValue('');
  await expect(noteTab).toHaveAttribute('aria-pressed', 'false');
});
