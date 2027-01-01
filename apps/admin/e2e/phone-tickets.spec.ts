import { expect, test } from './fixtures.js';
import { goInApp } from './flows.js';
import {
  expectNoSidewaysScroll,
  expectTouchTargets,
  openPhoneTickets,
  violations,
} from './phone-flows.js';
import { strings } from './strings.js';

/**
 * M17-07 in a real browser, in both languages (`Admin/Mobile-TicketList`,
 * `Mobile-Ticket`, `Mobile-Details`): the ticket screens below 600 px.
 */

test.use({ reducedMotion: 'reduce' });

test('filters the list from the sheet, with 44 px targets and no sideways scroll', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);

  const filter = page.getByRole('button', { name: t('tickets:list.filter'), exact: true });
  const options = page.getByRole('button', { name: t('tickets:phone.listOptions') });
  await expectTouchTargets(filter, options);
  expect(await violations(page)).toEqual([]);

  await filter.click();
  const sheet = page.getByRole('dialog', { name: t('tickets:phone.filterAndSort') });
  await expect(sheet).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await expectTouchTargets(
    sheet.getByRole('button', { name: t('tickets:phone.showTickets') }),
    sheet.getByRole('button', { name: t('common:actions.close') }),
  );

  // The browser's back closes the sheet and stays on the list.
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/tickets\?view=all/);

  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);
});

test('selects tickets and offers the bulk actions at the bottom', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);

  await page.getByRole('button', { name: t('tickets:phone.listOptions') }).click();
  await page.getByRole('button', { name: t('tickets:phone.selectTickets') }).click();
  await page
    .getByRole('checkbox', { name: t('tickets:bulk.selectRow', { reference: 'HD-1042' }) })
    .click();

  const bar = page.getByRole('toolbar', { name: t('tickets:bulk.bar.label') });
  await expect(bar).toBeVisible();
  await expectTouchTargets(bar.getByRole('button', { name: t('tickets:bulk.bar.more') }));
  expect(await violations(page)).toEqual([]);

  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);
  await page.getByRole('button', { name: t('tickets:phone.stopSelecting') }).click();
  await expect(bar).toBeHidden();
});

test('opens a ticket, changes its priority in the details sheet and goes back', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await page.getByRole('link', { name: /HD-1042/ }).click();

  const header = page.getByRole('region', { name: t('tickets:header.label') });
  const back = header.getByRole('button', {
    name: t('tickets:narrow.back', { view: t('tickets:views.all') }),
  });
  const details = header.getByRole('button', { name: t('tickets:header.details') });
  await expectTouchTargets(
    back,
    header.getByRole('button', { name: t('tickets:header.more') }),
    page.getByRole('button', { name: t('tickets:phone.note'), exact: true }),
  );
  expect(await violations(page)).toEqual([]);

  await details.click();
  const sheet = page.getByRole('dialog', { name: t('tickets:phone.details') });
  await expect(sheet).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await sheet
    .getByRole('button', { name: new RegExp(`^${t('tickets:details.priority')}`) })
    .click();
  const choices = page.getByRole('dialog', { name: t('tickets:details.priority') });
  expect(await violations(page)).toEqual([]);
  await choices.getByRole('button', { name: t('tickets:priority.low'), exact: true }).click();
  await expect(sheet).toContainText(t('tickets:priority.low'));

  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(details).toBeFocused();
  await back.click();
  await expect(page.getByRole('link', { name: /HD-1042/ })).toBeVisible();
});

test('says a search found nothing, and offers the way back to the list', async ({
  page,
  appLocale: locale,
}) => {
  await openPhoneTickets(page, locale);
  await goInApp(page, '/tickets?view=all&q=nothing-like-this');

  const chip = page.getByRole('button', { name: /nothing-like-this/ });
  await expect(page.getByRole('link', { name: /HD-1042/ })).toHaveCount(0);
  await expectTouchTargets(chip);
  expect(await violations(page)).toEqual([]);

  await chip.click();
  await expect(page.getByRole('link', { name: /HD-1042/ })).toBeVisible();
});

test('draws its buttons in the interface font, not the browser’s', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  const strays = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll('button, a')]
        .filter((node) => node.textContent?.trim())
        .filter((node) => !getComputedStyle(node).fontFamily.includes('Plex'))
        .map((node) => node.textContent ?? ''),
    );
  expect(await strays()).toEqual([]);

  await page.getByRole('link', { name: /HD-1042/ }).click();
  await expect(page.getByRole('button', { name: t('tickets:header.details') })).toBeVisible();
  expect(await strays()).toEqual([]);

  await page.getByRole('button', { name: t('tickets:header.details') }).click();
  await expect(page.getByRole('dialog', { name: t('tickets:phone.details') })).toBeVisible();
  expect(await strays()).toEqual([]);
});

test('leaves no sheet behind when the window grows past a phone', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  await openPhoneTickets(page, locale);
  await page.getByRole('link', { name: /HD-1042/ }).click();
  await page.getByRole('button', { name: t('tickets:header.details') }).click();
  await page
    .getByRole('dialog', { name: t('tickets:phone.details') })
    .getByRole('button', { name: new RegExp(`^${t('tickets:details.priority')}`) })
    .click();

  await page.setViewportSize({ width: 800, height: 844 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.history.state?.usr?.layers?.length ?? 0))
    .toBe(0);

  // One press goes to the list: the layers left no entries to step over.
  await page.goBack();
  await expect(page).toHaveURL(/\/tickets\?view=all/);
  await expect(page.getByRole('link', { name: /HD-1042/ })).toBeVisible();
});

test('closes the gate’s dialog back onto the details sheet', async ({
  page,
  appLocale: locale,
}) => {
  const t = strings(locale);
  const size = page.viewportSize() ?? { width: 390, height: 844 };
  await openPhoneTickets(page, locale);
  // A field is made required on a computer, in the same mock session.
  await page.setViewportSize({ width: 1280, height: 800 });
  await goInApp(page, '/settings/inbox/custom-fields');
  await page
    .getByRole('button', {
      name: t('ticketing:customFields.table.select', { name: 'Renews on' }),
    })
    .click();
  await page
    .getByRole('checkbox', { name: t('ticketing:customFields.editor.requiredToClose') })
    .check();
  await page
    .getByRole('button', { name: t('ticketing:customFields.editor.save'), exact: true })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Renews on' })).toBeVisible();
  await page.setViewportSize(size);
  await goInApp(page, '/tickets?view=all');
  await page.getByRole('link', { name: /HD-1042/ }).click();

  await page.getByRole('button', { name: t('tickets:header.details') }).click();
  const sheet = page.getByRole('dialog', { name: t('tickets:phone.details') });
  await sheet.getByRole('button', { name: new RegExp(`^${t('tickets:details.status')}`) }).click();
  await page
    .getByRole('dialog', { name: t('tickets:details.status') })
    .getByRole('button', { name: locale === 'ar' ? /^مغلقة/ : /^Closed/ })
    .click();

  const gate = page.getByRole('dialog', { name: t('tickets:closeGate.title') });
  await expect(gate).toBeVisible();
  await expect(page.locator('.MuiDialog-container')).toHaveCSS('opacity', '1');
  expect(await violations(page)).toEqual([]);
  await gate.getByRole('button', { name: t('common:actions.cancel') }).click();

  await expect(gate).toBeHidden();
  await sheet
    .getByRole('button', { name: new RegExp(`^${t('tickets:details.priority')}`) })
    .click();
  await expect(page.getByRole('dialog', { name: t('tickets:details.priority') })).toBeVisible();
});
