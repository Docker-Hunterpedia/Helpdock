import { expect, test } from './fixtures.js';
import { goInApp } from './flows.js';
import {
  expectNoSidewaysScroll,
  expectTouchTargets,
  openPhoneTickets,
  PHONE,
  violations,
} from './phone-flows.js';
import { strings } from './strings.js';

/**
 * M17-07 in a real browser, in both languages (`Admin/Mobile-TicketList`,
 * `Mobile-Ticket`, `Mobile-Details`): the ticket screens below 600 px.
 */

test.use({ ...PHONE, reducedMotion: 'reduce' });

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
