import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../app/routes.tsx';
import type { AdminApis } from '../auth/select-api.js';
import { MOCK_SUPPORT_BOT } from '../telegram/mock-api.js';
import { renderApp } from '../test/render.tsx';
import { signedInMockApis } from '../test/signed-in.js';
import { MOCK_BRAND_LANGUAGES_KEY } from '../ticketing/mock-languages.js';

/**
 * M17-10: every form that writes a brand text, for a brand that offers French
 * too. The English-and-Arabic forms are covered by the screens' own tests.
 */

const render = async (
  path: string,
  prepare: (apis: AdminApis) => Promise<void> = async () => {},
) => {
  localStorage.setItem(MOCK_BRAND_LANGUAGES_KEY, 'en,ar,fr');
  const apis = await signedInMockApis();
  await prepare(apis);
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    ticketingApi: apis.ticketing,
    ticketsApi: apis.tickets,
    channelsApi: apis.channels,
    emailApi: apis.email,
    telegramApi: apis.telegram,
    aiApi: apis.ai,
    helpCenterApi: apis.helpCenter,
    initialEntries: [path],
  });
  return { ...rendered, apis };
};

type User = Awaited<ReturnType<typeof render>>['user'];

const french = async (scope: ReturnType<typeof within> = screen): Promise<HTMLElement> =>
  scope.findByRole('tab', { name: /Français/u });

/** Opens the French tab of one field and types into it. */
const writeFrench = async (
  user: User,
  field: string,
  text: string,
  scope: ReturnType<typeof within> = screen,
): Promise<void> => {
  const tabs = await scope.findByRole('tablist', { name: `${field}: language` });
  await user.click(within(tabs).getByRole('tab', { name: /Français/u }));
  await user.type(scope.getByRole('textbox', { name: field }), text);
};

describe('brand texts in a third language', () => {
  it('saves a French greeting from the widget settings', async () => {
    const { user, apis } = await render('/settings/channels/widget');
    const save = vi.spyOn(apis.channels, 'saveWidgetAppearance');

    await writeFrench(user, 'Greeting', 'Bonjour');
    const card = screen.getByRole('textbox', { name: 'Greeting' }).closest('form');
    await user.click(within(card as HTMLElement).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1].greetingTranslations).toEqual({ fr: 'Bonjour' });
  });

  it('saves a French thank-you message from the web form settings', async () => {
    const { user, apis } = await render('/settings/channels/web-form');
    const save = vi.spyOn(apis.channels, 'saveWebForm');

    await writeFrench(user, 'Thank-you message', 'Merci');
    const card = screen.getByRole('textbox', { name: 'Thank-you message' }).closest('form');
    await user.click(within(card as HTMLElement).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1].thankYou.translations).toEqual({ fr: 'Merci' });
  });

  it('saves a French handoff message from the assistant', async () => {
    const { user, apis } = await render('/settings/ai/assistant');
    const save = vi.spyOn(apis.ai, 'saveModes');

    await writeFrench(user, 'Handoff message', 'Un instant');
    await user.click(screen.getByRole('button', { name: 'Save modes' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(JSON.stringify(save.mock.calls[0])).toContain('"fr":"Un instant"');
  });

  it('saves a French Telegram welcome', async () => {
    const { user, apis } = await render(`/settings/channels/telegram/${MOCK_SUPPORT_BOT}`);
    const save = vi.spyOn(apis.telegram, 'updateBot');

    await writeFrench(user, 'Welcome message', 'Bienvenue');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[2].welcomeTranslations).toEqual({ fr: 'Bienvenue' });
  });

  it('keeps the text of a language the brand stopped offering', async () => {
    const { user, apis } = await render('/settings/inbox/departments', async ({ ticketing }) => {
      const { departments } = await ticketing.departments('brand');
      const support = departments.find((row) => row.name === 'Support');
      await ticketing.updateDepartment('brand', support?.id ?? '', {
        translations: { de: 'Hilfe' },
      });
    });
    const save = vi.spyOn(apis.ticketing, 'updateDepartment');

    await user.click(await screen.findByRole('button', { name: 'Edit Support' }));
    await writeFrench(user, 'Name', 'Assistance');
    expect(screen.queryByRole('tab', { name: /Deutsch/u })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[2].translations).toEqual({
      de: 'Hilfe',
      fr: 'Assistance',
    });
  });

  it('moves to the English tab when the required English name is missing', async () => {
    const { user, apis } = await render('/settings/inbox/departments');
    const save = vi.spyOn(apis.ticketing, 'createDepartment');

    await user.click(await screen.findByRole('button', { name: 'Add department' }));
    await writeFrench(user, 'Name', 'Ventes');
    await user.click(screen.getByRole('button', { name: 'Create department' }));

    const english = await screen.findByRole('tab', { name: /English/u });
    await waitFor(() => expect(english).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    expect(save).not.toHaveBeenCalled();
  });

  it('copies the English text into an empty language', async () => {
    const { user } = await render('/settings/inbox/departments');

    await user.click(await screen.findByRole('button', { name: 'Add department' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Sales');
    await user.click(await french());
    await user.click(screen.getByRole('button', { name: 'Copy the English text' }));

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Sales');
  });

  it('opens a field on the language the address names, with its French label saved', async () => {
    const { ticketing } = await signedInMockApis();
    const { fields } = await ticketing.customFields('brand');
    const field = fields.find((row) => row.target === 'ticket');
    const { user, apis } = await render(`/settings/inbox/custom-fields?id=${field?.id}&lang=fr`);
    const save = vi.spyOn(apis.ticketing, 'updateCustomField');

    const tab = await french();
    expect(tab).toHaveAttribute('aria-selected', 'true');
    await user.type(screen.getByRole('textbox', { name: 'Label' }), 'Numéro');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[2].translations).toEqual({ fr: 'Numéro' });
  });

  it('writes a saved reply in French, inserting a placeholder into the open language', async () => {
    const { user, apis } = await render('/settings/inbox/macros');
    const create = vi.spyOn(apis.ticketing, 'createMacro');

    await user.click(await screen.findByRole('button', { name: 'New' }));
    await user.click(screen.getByRole('menuitem', { name: 'Canned response' }));
    await user.type(screen.getByLabelText(/^Name/u), 'Merci');
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Thanks');
    await user.click(await french());
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Merci ');
    await user.click(screen.getByRole('button', { name: 'Placeholder' }));
    await user.click(screen.getByRole('option', { name: /contact\.first_name/u }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[1].bodies).toEqual({
      en: 'Thanks',
      ar: '',
      translations: { fr: 'Merci {{contact.first_name}}' },
    });
  });

  it('writes an auto-reply in French with subject and body on one row of tabs', async () => {
    const { user, apis } = await render(
      '/settings/channels/outgoing?template=acknowledgment&lang=fr',
    );
    const save = vi.spyOn(apis.email, 'saveAutoReplies');

    const dialog = within(await screen.findByRole('dialog', { name: 'Acknowledgment' }));
    expect(dialog.getAllByRole('tablist')).toHaveLength(1);
    await user.type(dialog.getByRole('textbox', { name: 'Subject' }), 'Reçu');
    await user.click(dialog.getByRole('button', { name: 'Save template' }));
    // A subject alone is half a template.
    expect(dialog.getByRole('textbox', { name: 'Body' })).toBeInvalid();
    expect(save).not.toHaveBeenCalled();
    await user.type(dialog.getByRole('textbox', { name: 'Body' }), 'Bien reçu');
    await user.click(dialog.getByRole('button', { name: 'Save template' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1].acknowledgment.templates.translations).toEqual({
      fr: { subject: 'Reçu', body: 'Bien reçu' },
    });
  });

  it('saves a French job title', async () => {
    const { user, apis } = await render('/settings/account/profile');
    const save = vi.spyOn(apis.staff, 'updateProfile');

    await writeFrench(user, 'Job title', 'Conseillère');
    const card = screen.getByRole('textbox', { name: 'Job title' }).closest('form');
    await user.click(within(card as HTMLElement).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0].jobTitleTranslations).toEqual({ fr: 'Conseillère' });
  });

  it('saves a French signature', async () => {
    const { user, apis } = await render('/settings/account/signature');
    const save = vi.spyOn(apis.email, 'saveSignature');

    await writeFrench(user, 'Signature', 'Cordialement');
    await user.click(screen.getByRole('button', { name: 'Save signature' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0].translations).toEqual({ fr: 'Cordialement' });
  });

  it('renames a category in French from the articles screen', async () => {
    const { user, apis } = await render(
      '/help-center/articles?edit=category:0193b000-0000-7000-8000-000000000001&lang=fr',
    );
    const save = vi.spyOn(apis.helpCenter, 'updateCategory');

    const dialog = within(await screen.findByRole('dialog', { name: 'Edit category' }));
    expect(dialog.getAllByRole('tablist')).toHaveLength(1);
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Commandes');
    await user.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[2].names?.translations).toEqual({ fr: 'Commandes' });
  });

  it('shows one label column, for the open language, in the links card', async () => {
    const { user, apis } = await render('/help-center/settings?lang=fr');
    const save = vi.spyOn(apis.helpCenter, 'saveLinks');

    const card = within(
      (await screen.findByRole('heading', { name: 'Header and footer links' })).closest(
        'form',
      ) as HTMLElement,
    );
    await user.click(await french(card));
    expect(card.getAllByRole('columnheader', { name: 'Label' })).not.toHaveLength(0);
    const label = card.getByRole('textbox', { name: 'Main site, French label' });
    expect(label).toHaveAttribute('placeholder', 'Main site');
    await user.type(label, 'Site principal');
    await user.click(card.getByRole('button', { name: /Save/u }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[1].header[0]?.translations).toEqual({ fr: 'Site principal' });
  });

  it('counts what French lacks and takes the reader to write it', async () => {
    const { user } = await render('/settings/brand/languages');

    expect(await screen.findAllByText('All 14')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: '5 texts missing in French' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Missing in French' }));
    expect(dialog.getByText('2 category names')).toBeVisible();
    expect(dialog.getByRole('link', { name: 'Write it: Chat greeting' })).toHaveAttribute(
      'href',
      '/settings/channels/widget?lang=fr',
    );
    await user.click(dialog.getByRole('link', { name: 'Write it: Chat greeting' }));

    expect(await french()).toHaveAttribute('aria-selected', 'true');
  });

  it('offers the missing texts in the language menu with their count', async () => {
    const { user } = await render('/settings/brand/languages');

    await user.click(await screen.findByRole('button', { name: 'Actions for French' }));
    await user.click(await screen.findByRole('menuitem', { name: /Texts missing in French.*5/u }));

    expect(await screen.findByRole('dialog', { name: 'Missing in French' })).toBeVisible();
  });
});
