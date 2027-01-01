import { expect, test } from './fixtures.js';
import {
  expectNoSidewaysScroll,
  expectTouchTargets,
  openPhoneTickets,
  violations,
} from './phone-flows.js';
import { strings } from './strings.js';

/** M17-07: the writing screen below 600 px (`Admin/Mobile-Composer`). */

test.use({ reducedMotion: 'reduce' });

test('keeps a draft across closing the writing screen, then sends it', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await page.getByRole('link', { name: /HD-1042/ }).click();

  const note = page.getByRole('button', { name: t('tickets:phone.note'), exact: true });
  await note.click();
  const screen = page.getByRole('dialog', { name: t('tickets:composer.note') });
  const text = screen.getByRole('textbox').first();
  await expect(text).toBeFocused();
  await text.fill('Half a thought');

  const close = screen.getByRole('button', { name: t('tickets:phone.close') });
  const send = screen.getByRole('button', { name: t('tickets:composer.sendNote') });
  await expectTouchTargets(close, send);
  expect(await violations(page)).toEqual([]);
  const size = page.viewportSize() ?? { width: 390, height: 844 };
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);
  await page.setViewportSize(size);

  await close.click();
  await expect(screen).toBeHidden();
  await page
    .getByRole('button', { name: t('tickets:phone.draft', { text: 'Half a thought' }) })
    .click();
  await expect(text).toHaveValue('Half a thought');

  await send.click();
  await expect(screen).toBeHidden();
  await expect(page.getByText('Half a thought')).toBeVisible();
});

test('cannot send nothing, and the browser’s back leaves the writing screen', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await page.getByRole('link', { name: /HD-1042/ }).click();
  await page.getByRole('button', { name: t('tickets:phone.note'), exact: true }).click();

  const screen = page.getByRole('dialog', { name: t('tickets:composer.note') });
  await expect(screen.getByRole('button', { name: t('tickets:composer.sendNote') })).toBeDisabled();

  await page.goBack();
  await expect(screen).toBeHidden();
  await expect(page).toHaveURL(/\/tickets\/[^/?]+/);
});
