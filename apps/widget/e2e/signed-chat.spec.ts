import { expect, LOCALES, openWidget, server, strings, test, violations } from './fixtures.js';

/**
 * M24-14: when the server stops showing a browser a conversation, because the
 * visitor is no longer signed in as the customer who wrote it, the widget
 * keeps nothing of it on screen.
 */
for (const locale of LOCALES) {
  const t = strings(locale);

  test(`${locale}: a hidden conversation leaves the thread and the composer`, async ({ page }) => {
    await openWidget(page, locale);
    const window = page.getByRole('region', { name: t('window.label') });
    const composer = window.getByRole('textbox', { name: t('composer.label') });
    await page.keyboard.type('Where is order 8841?');
    await page.keyboard.press('Enter');
    const log = window.getByRole('log', { name: t('thread.label') });
    await expect(log.getByText('Where is order 8841?')).toBeVisible();
    await composer.fill('My address is');

    await server(page, 'mock.hideConversation();');

    await expect(window.getByText('Where is order 8841?')).toHaveCount(0);
    await expect(composer).toHaveValue('');
    expect(await violations(page)).toEqual([]);
  });

  test(`${locale}: identifying another customer starts from nothing`, async ({ page }) => {
    await openWidget(page, locale);
    const window = page.getByRole('region', { name: t('window.label') });
    const identify = (userId: string) =>
      page.evaluate((user_id) => {
        (globalThis as unknown as { Helpdock: (...args: unknown[]) => void }).Helpdock('identify', {
          user_id,
          ts: 1,
          signature: 'sig',
        });
      }, userId);
    await identify('first-customer');
    await page.keyboard.type('Where is order 8841?');
    await page.keyboard.press('Enter');
    await expect(window.getByText('Where is order 8841?')).toBeVisible();

    // The mock's next session lists nothing, as the server's does for another customer.
    await server(
      page,
      `mock.startSession = async () => ({ visitor_id: 'visitor-1', conversation: null });`,
    );
    await identify('second-customer');

    await expect(window.getByText('Where is order 8841?')).toHaveCount(0);
    await expect(window.getByRole('textbox', { name: t('composer.label') })).toBeVisible();
  });
}
