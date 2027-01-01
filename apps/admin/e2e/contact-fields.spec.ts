import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import { countryName } from '@helpdock/schemas';
import type { Page } from '@playwright/test';
import { MOCK_CONTACT_FIELDS_STORAGE } from '../src/ticketing/mock-contact-fields.js';
import { expect, test } from './fixtures.js';
import { openContact, openContacts, openTicketingTab, signIn } from './flows.js';
import { strings } from './strings.js';

/**
 * M23 contact fields in a real browser, in both languages (`Admin/Contact-Form`,
 * `Admin/Ticketing-ContactFields`). The fixture keeps its state in memory, so
 * each test stays inside one page load.
 */

/** Signs in on the fixture's `board` fields, or on a brand with no contact fields. */
const signInWithFields = async (
  page: Page,
  locale: Locale,
  scenario: 'board' | 'none' = 'board',
): Promise<void> => {
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key as string, value as string);
    },
    [MOCK_CONTACT_FIELDS_STORAGE, scenario],
  );
  await signIn(page, locale);
};

/** The board's field names in the reader's language. */
const named = (locale: Locale) =>
  locale === 'ar'
    ? { pilgrim: 'رقم الحاج', nationality: 'الجنسية', center: 'المركز', customerId: 'رقم الجواز' }
    : {
        pilgrim: 'Pilgrim number',
        nationality: 'Nationality',
        center: 'Center',
        customerId: 'Passport number',
      };

const openNewContact = async (page: Page, locale: Locale) => {
  const t = strings(locale);
  await openContacts(page, locale);
  await page.getByRole('button', { name: t('contacts:newContact'), exact: true }).click();
  const dialog = page.getByRole('dialog', { name: t('contacts:dialog.createTitle') });
  await dialog.waitFor();

  return dialog;
};

const accessibilityViolations = async (page: Page): Promise<string[]> => {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map(
    (violation) =>
      `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  );
};

test.describe('the contact form with the brand’s fields', () => {
  test('stops on a missing required field, then creates with the values', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    const names = named(locale);
    await signInWithFields(page, locale);
    const dialog = await openNewContact(page, locale);
    const nationality = dialog.getByRole('combobox', {
      name: `${names.nationality} ${t('contacts:dialog.requiredMarker')}`,
    });

    await dialog
      .getByRole('textbox', { name: t('contacts:dialog.nameLabel'), exact: true })
      .fill('Huda Saleh');
    await dialog.getByRole('button', { name: t('contacts:dialog.createSubmit') }).click();

    await expect(dialog.getByText(t('contacts:dialog.required.country'))).toBeVisible();
    await expect(nationality).toBeFocused();
    // Polled: a colour read while something is still fading fails the contrast rule.
    await expect.poll(() => accessibilityViolations(page)).toEqual([]);

    await nationality.fill('eg');
    await page.getByRole('option', { name: countryName('EG', locale) }).click();
    await dialog.getByRole('textbox', { name: names.pilgrim }).fill('1447-00400');
    await dialog.getByRole('combobox', { name: names.center }).fill('alx');
    await page.getByRole('option', { name: /Alexandria center/ }).click();
    await dialog.getByRole('button', { name: t('contacts:dialog.createSubmit') }).click();

    await expect(page.getByRole('heading', { name: 'Huda Saleh', level: 1 })).toBeVisible();
    await expect(page.getByText('1447-00400')).toBeVisible();
    await expect(page.getByText(countryName('EG', locale), { exact: true })).toBeVisible();
    await expect(page.getByText('Alexandria center')).toBeVisible();
    await expect(page.getByText('ALX')).toBeVisible();
  });

  test('edits and clears a value', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    const names = named(locale);
    await signInWithFields(page, locale);
    await openContact(page, locale, 'Mona Khalil');
    await expect(page.getByText('1447-00312')).toBeVisible();

    await page.getByRole('button', { name: t('contacts:detail.edit'), exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: names.pilgrim }).clear();
    await dialog.getByRole('button', { name: t('contacts:dialog.editSubmit') }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('1447-00312')).toHaveCount(0);
  });

  test('is one column at phone width', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await signInWithFields(page, locale);
    const dialog = await openNewContact(page, locale);
    await page.setViewportSize({ width: 390, height: 800 });
    // Crossing the breakpoint redraws the page under the dialog: wait for the phone's header
    // first. It sits behind the open dialog, hence `includeHidden`.
    await page
      .getByRole('button', { name: t('admin:phone.header.back'), includeHidden: true })
      .waitFor({ state: 'attached' });
    // Polled: the new dialog is still opening.
    await expect
      .poll(async () => {
        const first = await dialog.locator('[data-field="pilgrim_number"]').boundingBox();
        const second = await dialog.locator('[data-field="center"]').boundingBox();

        return first !== null && second !== null && second.x === first.x && second.y > first.y;
      })
      .toBe(true);

    const primary = await dialog
      .getByRole('button', { name: t('contacts:dialog.createSubmit') })
      .boundingBox();
    const cancel = await dialog
      .getByRole('button', { name: t('common:actions.cancel'), exact: true })
      .boundingBox();

    expect(primary?.y).toBeLessThan(cancel?.y ?? 0);
  });

  test('has no "More details" for a brand with no contact fields', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signInWithFields(page, locale, 'none');
    const dialog = await openNewContact(page, locale);

    await expect(
      dialog.getByRole('button', { name: t('contacts:dialog.createSubmit') }),
    ).toBeVisible();
    await expect(dialog.getByText(t('contacts:dialog.moreDetails'))).toHaveCount(0);
  });
});

test.describe('a list of choices', () => {
  test('puts each code at the far end of its row', async ({ page, appLocale: locale }) => {
    await signInWithFields(page, locale);
    const dialog = await openNewContact(page, locale);
    await dialog.getByRole('combobox', { name: named(locale).center }).click();

    const row = page.getByRole('option', { name: /Giza center/ });
    const box = await row.boundingBox();
    const code = await row.getByText('GIZ', { exact: true }).boundingBox();
    if (box === null || code === null) {
      throw new Error('the open list has a box');
    }
    const fromFarEnd = locale === 'ar' ? code.x - box.x : box.x + box.width - (code.x + code.width);

    // The row's own padding, and nothing more.
    expect(fromFarEnd).toBeLessThanOrEqual(20);
  });
});

test.describe('finding a contact by a field', () => {
  test('says which field matched', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await signInWithFields(page, locale);
    await openContacts(page, locale);

    await page.getByLabel(t('contacts:searchPlaceholder'), { exact: true }).fill('00318');

    const row = page.getByRole('row').filter({ hasText: 'Jonas Weber' });
    await expect(row).toContainText(`${named(locale).pilgrim}: 1447-00318`);
    await expect(page.getByRole('table').getByText('Mona Khalil')).toHaveCount(0);
  });
});

test.describe('the contact fields in Settings', () => {
  test('renames Customer id', async ({ page, appLocale: locale }) => {
    const t = strings(locale);
    await signInWithFields(page, locale);
    await openTicketingTab(page, locale, 'custom-fields');

    await page
      .getByRole('button', {
        name: t('ticketing:customFields.table.rename', { name: named(locale).customerId }),
      })
      .click();
    const dialog = page.getByRole('dialog', { name: t('ticketing:customFields.customerId.title') });
    await dialog.getByLabel(t('ticketing:customFields.customerId.en')).fill('');
    await dialog.getByLabel(t('ticketing:customFields.customerId.ar')).fill('');
    // Polled: the colours are only final once the dialog has faded in.
    await expect.poll(() => accessibilityViolations(page)).toEqual([]);
    await dialog
      .getByRole('button', { name: t('ticketing:customFields.editor.save'), exact: true })
      .click();

    await expect(
      page.getByRole('button', {
        name: t('ticketing:customFields.table.rename', {
          name: t('contacts:details.customerId'),
        }),
      }),
    ).toBeVisible();
  });

  test('refuses a code used twice, then saves a renamed option', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signInWithFields(page, locale);
    await openTicketingTab(page, locale, 'custom-fields');
    await page
      .getByRole('button', {
        name: t('ticketing:customFields.table.select', { name: 'Center' }),
      })
      .click();
    const save = page.getByRole('button', {
      name: t('ticketing:customFields.editor.save'),
      exact: true,
    });
    const code = page.getByRole('textbox', {
      name: t('ticketing:customFields.editor.codeLabel', { name: 'Alexandria center' }),
    });

    await code.fill('CAI');

    await expect(
      page.getByText(
        t('ticketing:customFields.editor.code.used', { code: 'CAI', name: 'Cairo center' }),
      ),
    ).toBeVisible();
    await expect(save).toBeDisabled();
    // Polled: a colour read while something is still fading fails the contrast rule.
    await expect.poll(() => accessibilityViolations(page)).toEqual([]);

    await code.fill('ALX');
    const first = page.getByRole('textbox', {
      name: t('ticketing:customFields.editor.optionLabel', { position: 1 }),
      exact: true,
    });
    await first.fill('Nasr City center');
    await save.click();

    await expect(page.getByRole('status')).toContainText(
      t('ticketing:toast.fieldUpdated', { name: 'Center' }),
    );
    await expect(first).toHaveValue('Nasr City center');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
