import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { MOCK_FAIL_PORTAL_SETTINGS_KEY } from '../src/ticketing/mock-api.js';
import { expect, test } from './fixtures.js';
import {
  clickSettingsTab,
  clickSidebarPage,
  openContact,
  openSettingsArea,
  openTicket,
  signIn,
} from './flows.js';
import { strings } from './strings.js';

/**
 * M21-06 in a real browser, in both languages: Channels › Customer portal, the
 * account page's visibility section, the contact page's portal card and the
 * ticket's private switch (`Admin/Portal-Settings`).
 *
 * Every step navigates by clicking: the fixture keeps its session and its data
 * in memory, and a reload would lose both.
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

/** The toast that carries `text`: several `status` regions share the page, and only one is the toast. */
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

const openPortalSettings = async (page: Page, locale: 'en' | 'ar'): Promise<void> => {
  const t = strings(locale);
  await openSettingsArea(page, t, 'channels');
  await clickSettingsTab(page, t, 'channels:tabs.portal');
  await page.getByRole('form', { name: t('channels:portal.form') }).waitFor();
};

const turnPortalOn = async (page: Page, locale: 'en' | 'ar'): Promise<void> => {
  const t = strings(locale);
  await openPortalSettings(page, locale);
  await page.getByRole('switch', { name: t('channels:portal.enabled') }).click();
  await page.getByRole('button', { name: t('channels:portal.save') }).click();
  await expect(toast(page, t('channels:portal.saved'))).toBeVisible();
};

test.describe('Channels › Customer portal', () => {
  test('is off by default, saves the three settings, and drops the off notice', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openPortalSettings(page, locale);

    await expect(page.getByText(t('channels:portal.off'))).toBeVisible();
    await expect(page.getByRole('button', { name: t('channels:portal.save') })).toBeDisabled();
    expect(await violations(page)).toEqual([]);

    await page.getByRole('switch', { name: t('channels:portal.enabled') }).click();
    await page.getByRole('switch', { name: t('channels:portal.newCustomers') }).click();
    const group = page.getByRole('group', { name: new RegExp(t('channels:portal.departments')) });
    await group.getByRole('radio', { name: new RegExp(t('channels:portal.onlyThese')) }).check();
    await expect(page.getByText(t('channels:portal.needsOne'))).toBeVisible();
    await expect(page.getByRole('button', { name: t('channels:portal.save') })).toBeDisabled();
    await page
      .getByRole('group', { name: t('channels:portal.departments') })
      .getByRole('checkbox')
      .first()
      .check();
    expect(await violations(page)).toEqual([]);

    await page.getByRole('button', { name: t('channels:portal.save') }).click();
    await expect(toast(page, t('channels:portal.saved'))).toBeVisible();
    await expect(page.getByText(t('channels:portal.off'))).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('channels:portal.save') })).toBeDisabled();
  });

  test('keeps what was typed and shows the banner when the save fails', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openPortalSettings(page, locale);
    await page.evaluate((key) => {
      window.localStorage.setItem(key, '1');
    }, MOCK_FAIL_PORTAL_SETTINGS_KEY);

    await page.getByRole('switch', { name: t('channels:portal.enabled') }).click();
    await page.getByRole('button', { name: t('channels:portal.save') }).click();

    await expect(page.getByText(t('channels:portal.saveFailed'))).toBeVisible();
    await expect(page.getByRole('switch', { name: t('channels:portal.enabled') })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('button', { name: t('channels:portal.save') })).toBeEnabled();
    expect(await violations(page)).toEqual([]);
  });
});

test.describe('the account page’s Customer portal section', () => {
  const openAcme = async (page: Page, locale: 'en' | 'ar'): Promise<void> => {
    const t = strings(locale);
    await clickSidebarPage(page, t, 'contacts', t('contacts:segment.accounts'));
    await page.getByRole('link', { name: 'Acme GmbH', exact: true }).click();
    await page.getByRole('heading', { name: 'Acme GmbH', level: 1 }).waitFor();
  };

  test('switches to Managers, warns, ticks a manager and saves', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await turnPortalOn(page, locale);
    await openAcme(page, locale);

    const section = page.getByRole('region', { name: t('contacts:portal.account.heading') });
    await expect(section.getByRole('checkbox', { name: /Mona Khalil/ })).toBeDisabled();
    await section
      .getByRole('radio', { name: new RegExp(t('contacts:portal.account.managers')) })
      .check();
    await expect(section.getByText(t('contacts:portal.account.warning'))).toBeVisible();
    const manager = section.getByRole('checkbox', { name: /Mona Khalil/ });
    await expect(manager).toBeEnabled();
    await manager.check();
    expect(await violations(page)).toEqual([]);

    await section.getByRole('button', { name: t('contacts:portal.account.save') }).click();
    await expect(
      toast(page, t('contacts:portal.account.saved', { name: 'Acme GmbH' })),
    ).toBeVisible();
    await expect(
      section.getByRole('button', { name: t('contacts:portal.account.save') }),
    ).toBeDisabled();
  });

  test('says when the portal is off, with a link to its settings', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openAcme(page, locale);

    const section = page.getByRole('region', { name: t('contacts:portal.account.heading') });
    await expect(
      section.getByText(t('contacts:portal.account.off'), { exact: false }),
    ).toBeVisible();
    await expect(
      section.getByRole('link', { name: t('contacts:portal.account.offLink') }),
    ).toBeVisible();
  });
});

test.describe('the contact page’s Customer portal card', () => {
  test('lists the sessions and signs the contact out behind a confirmation', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openContact(page, locale, 'Mona Khalil');

    const card = page.getByRole('region', { name: t('contacts:portal.contact.heading') });
    await expect(card.getByText(t('contacts:portal.contact.signedIn'))).toBeVisible();
    await expect(card.getByText('Chrome on macOS')).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await card.getByRole('button', { name: t('contacts:portal.contact.signOut') }).click();
    const dialog = page.getByRole('dialog', {
      name: t('contacts:portal.contact.confirmTitle', { name: 'Mona Khalil' }),
    });
    await expect(dialog).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await dialog.getByRole('button', { name: t('contacts:portal.contact.signOut') }).click();
    await expect(
      toast(page, t('contacts:portal.contact.signedOut', { name: 'Mona Khalil' })),
    ).toBeVisible();
    await expect(
      card.getByText(t('contacts:portal.contact.never', { name: 'Mona' })),
    ).toBeVisible();
  });
});

test.describe('the ticket’s Customer portal card', () => {
  test('is drawn only while the portal is on, and marks the ticket private', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await openTicket(page, locale);
    await expect(page.getByRole('region', { name: t('tickets:portal.title') })).toHaveCount(0);

    await turnPortalOn(page, locale);
    await openTicket(page, locale);
    const card = page.getByRole('region', { name: t('tickets:portal.title') });
    await expect(card).toContainText(t('tickets:portal.nowVisible'));
    await expect(card).toContainText('Mona Khalil');
    expect(await violations(page)).toEqual([]);

    await card.getByRole('switch', { name: t('tickets:portal.private') }).click();
    await expect(toast(page, t('tickets:portal.markedOn'))).toBeVisible();
    await expect(card.getByRole('switch', { name: t('tickets:portal.private') })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(card.getByText(/Acme/)).toHaveCount(0);
  });
});

test.describe('the participants card with the portal on', () => {
  test('says how each Cc was added and who sees the ticket in the portal', async ({
    page,
    appLocale: locale,
  }) => {
    const t = strings(locale);
    await signIn(page, locale);
    await turnPortalOn(page, locale);
    await openTicket(page, locale, 'HD-1041');

    const card = page.getByRole('region', { name: t('tickets:participants.title') });
    await card
      .getByRole('button', { name: t('tickets:participants.summary', { count: 3 }) })
      .click();
    const staffAdded = card.getByRole('listitem').filter({ hasText: 'omar@acme.example' });
    await expect(staffAdded).toContainText(
      t('tickets:participants.addedBy', { name: 'Lina Haddad' }),
    );
    await expect(staffAdded).toContainText(t('tickets:participants.seesPortal'));
    const mailCc = card.getByRole('listitem').filter({ hasText: 'sara@acme.example' });
    await expect(mailCc).toContainText(t('tickets:participants.fromEmail'));
    await expect(mailCc).not.toContainText(t('tickets:participants.seesPortal'));
    await expect(card.getByText(t('tickets:participants.portalHint'))).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});
