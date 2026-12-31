import type { BrandLanguages, EnabledBrandLanguage } from '@helpdock/schemas';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import { AuthError } from '../../../auth/api.js';
import { renderApp } from '../../../test/render.tsx';
import { settingsLink } from '../../../test/settings-nav.js';
import { signedInMockApis } from '../../../test/signed-in.js';
import type { TicketingApi } from '../../../ticketing/api.js';

/** Brand › Languages (`Admin/Brand-Languages`) against the fixture, state by state. */

const language = (
  locale: EnabledBrandLanguage['locale'],
  over: Partial<EnabledBrandLanguage> = {},
): EnabledBrandLanguage => ({
  locale,
  completeness: 100,
  beta: false,
  aiEvaluated: locale === 'en' || locale === 'ar',
  publishedArticles: 0,
  texts: { total: 0, missing: 0 },
  missingTexts: [],
  ...over,
});

const languages = (over: Partial<BrandLanguages> = {}): BrandLanguages => ({
  defaultLocale: 'en',
  totalArticles: 47,
  enabled: [
    language('en', { publishedArticles: 47 }),
    language('ar', { publishedArticles: 44 }),
    language('fr', { publishedArticles: 12 }),
  ],
  available: [],
  ...over,
});

const renderLanguages = async (prepare: (api: TicketingApi) => void = () => {}) => {
  const { auth, staff, ticketing } = await signedInMockApis();
  prepare(ticketing);
  const rendered = renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    ticketingApi: ticketing,
    initialEntries: ['/settings/brand/languages'],
  });
  await screen.findByRole('heading', { name: 'Languages', level: 1 }, { timeout: 10_000 });
  return rendered;
};

const table = () => screen.findByRole('table', { name: 'Languages customers can use' });

const rowOf = async (native: string): Promise<HTMLElement> => {
  const rows = within(await table()).getAllByRole('row');
  const row = rows.find((candidate) => within(candidate).queryByText(native) !== null);
  if (row === undefined) {
    throw new Error(`no row for ${native}`);
  }
  return row;
};

type User = Awaited<ReturnType<typeof renderLanguages>>['user'];

const openMenu = async (user: User, name: string): Promise<HTMLElement> => {
  await table();
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('menu', { name: `Actions for ${name}` });
};

const addFrench = async (user: User): Promise<void> => {
  await table();
  await user.click(screen.getByRole('button', { name: 'Add languages' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add languages' });
  await user.click(within(dialog).getByRole('checkbox', { name: /Français/ }));
  await user.click(within(dialog).getByRole('button', { name: 'Add 1 language' }));
  await screen.findByText('1 language added.');
};

const stopFrench = async (user: User): Promise<void> => {
  const menu = await openMenu(user, 'French');
  await user.click(within(menu).getByRole('menuitem', { name: 'Stop offering French' }));
  const dialog = await screen.findByRole('dialog', { name: 'Stop offering French?' });
  await user.click(within(dialog).getByRole('button', { name: 'Stop offering French' }));
};

describe('Brand › Languages', () => {
  it('lists English and Arabic for a brand that has added nothing', async () => {
    await renderLanguages();

    expect(settingsLink('Languages')).toHaveAttribute('aria-current', 'page');
    const english = await rowOf('English');
    expect(within(english).getByText('Default')).toBeVisible();
    expect(within(english).getByText('47')).toBeVisible();
    const arabic = await rowOf('العربية');
    expect(within(arabic).getByText('Arabic')).toBeVisible();
    expect(within(arabic).getByText('44 of 47')).toBeVisible();
    expect(within(arabic).getByText('Complete')).toBeVisible();
    expect(within(arabic).getByText('Tested')).toBeVisible();
    expect(screen.getByText(/they get English, your default/)).toBeVisible();
    expect(screen.queryByText(/^Not tested:/)).not.toBeInTheDocument();
  });

  it('marks a beta language and one the assistant was not tested in', async () => {
    await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockResolvedValue(
        languages({
          enabled: [language('en'), language('tr', { completeness: 94, beta: true })],
        }),
      );
    });

    const turkish = await rowOf('Türkçe');
    expect(within(turkish).getByText('Beta · 94%')).toBeVisible();
    expect(within(turkish).getByText('Not tested')).toBeVisible();
    expect(within(turkish).getByText('0 of 47')).toBeVisible();
    expect(screen.getByText(/^Not tested:/)).toBeVisible();
  });

  it('is busy while the list loads, and offers nothing to add yet', async () => {
    await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockReturnValue(new Promise(() => {}));
    });

    expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Add languages' })).toBeDisabled();
  });

  it('says so when the list cannot be read', async () => {
    await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockRejectedValue(new Error('down'));
    });

    expect(
      await screen.findByText('The languages could not be loaded.', {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('adds what is ticked to the languages the brand has', async () => {
    const { user, ticketingApi } = await renderLanguages();
    const update = vi.spyOn(ticketingApi, 'updateBrand');

    await addFrench(user);

    expect(update).toHaveBeenCalledWith(expect.any(String), {
      enabledLocales: ['en', 'ar', 'fr'],
    });
    expect(within(await rowOf('Français')).getByText('12 of 47')).toBeVisible();
  });

  it('says that beta words show in English, and counts what is ticked', async () => {
    const { user } = await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockResolvedValue(
        languages({
          enabled: [language('en')],
          available: [language('fr'), language('tr', { completeness: 91, beta: true })],
        }),
      );
    });
    await table();

    await user.click(screen.getByRole('button', { name: 'Add languages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add languages' });
    expect(within(dialog).getByRole('button', { name: 'Add languages' })).toBeDisabled();
    expect(within(dialog).getByText('Beta · 91%')).toBeVisible();
    expect(within(dialog).getByText(/show in English/)).toBeVisible();

    await user.click(within(dialog).getByRole('checkbox', { name: /Français/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Türkçe/ }));

    expect(within(dialog).getByRole('button', { name: 'Add 2 languages' })).toBeEnabled();
  });

  it('says when there is no other language to add', async () => {
    const { user } = await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockResolvedValue(languages({ available: [] }));
    });
    await table();

    await user.click(screen.getByRole('button', { name: 'Add languages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add languages' });

    expect(within(dialog).getByText('Helpdock offers no other language yet.')).toBeVisible();
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
  });

  it('keeps the default language from being stopped, and says why', async () => {
    const { user } = await renderLanguages();
    const menu = await openMenu(user, 'English');
    const stop = within(menu).getByRole('menuitem', { name: 'Stop offering English' });

    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(stop).toHaveAccessibleDescription(
      'This is the default language. Make another one the default first.',
    );
    expect(
      within(menu).queryByRole('menuitem', { name: 'Make it the default' }),
    ).not.toBeInTheDocument();

    await user.click(stop);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the article list from a language’s menu', async () => {
    const { user } = await renderLanguages();
    const menu = await openMenu(user, 'Arabic');

    await user.click(within(menu).getByRole('menuitem', { name: 'Arabic articles (44)' }));

    expect(
      await screen.findByRole('heading', { name: 'Help center', level: 1 }, { timeout: 10_000 }),
    ).toBeVisible();
  });

  it('makes a language the default', async () => {
    const { user, ticketingApi } = await renderLanguages();
    const update = vi.spyOn(ticketingApi, 'updateBrand');
    const menu = await openMenu(user, 'Arabic');

    await user.click(within(menu).getByRole('menuitem', { name: 'Make it the default' }));

    expect(await screen.findByText('Arabic is now the default language.')).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith(expect.any(String), { defaultLocale: 'ar' });
    expect(within(await rowOf('العربية')).getByText('Default')).toBeVisible();
  });

  it('warns what stopping hides, then stops the language', async () => {
    const { user } = await renderLanguages();
    await addFrench(user);
    const menu = await openMenu(user, 'French');
    await user.click(within(menu).getByRole('menuitem', { name: 'Stop offering French' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stop offering French?' });

    expect(
      within(dialog).getByText(
        'Customers who use French will see English instead. Your 12 French articles and your French texts are hidden, not deleted. They come back if you add French again.',
      ),
    ).toBeVisible();

    await user.click(within(dialog).getByRole('button', { name: 'Stop offering French' }));
    expect(await screen.findByText('French is no longer offered.')).toBeInTheDocument();
    expect(within(await table()).queryByText('Français')).not.toBeInTheDocument();
  });

  it('says nothing of a number of articles when the language has none', async () => {
    const { user } = await renderLanguages((api) => {
      vi.spyOn(api, 'brandLanguages').mockResolvedValue(
        languages({ enabled: [language('en'), language('fr')] }),
      );
    });
    const menu = await openMenu(user, 'French');

    await user.click(within(menu).getByRole('menuitem', { name: 'Stop offering French' }));

    expect(
      await screen.findByText(
        'Customers who use French will see English instead. Your French articles and texts are hidden, not deleted. They come back if you add French again.',
      ),
    ).toBeVisible();
  });

  it('keeps a language another admin added while this list was open', async () => {
    const { user, ticketingApi } = await renderLanguages();
    await addFrench(user);
    const update = vi
      .spyOn(ticketingApi, 'updateBrand')
      .mockResolvedValue(await ticketingApi.brand(''));
    vi.spyOn(ticketingApi, 'brandLanguages').mockResolvedValue(
      languages({
        enabled: [language('en'), language('ar'), language('fr'), language('de')],
      }),
    );

    await stopFrench(user);

    await screen.findByText('French is no longer offered.');
    expect(update).toHaveBeenCalledWith(expect.any(String), {
      enabledLocales: ['en', 'ar', 'de'],
    });
  });

  it.each([
    {
      case: 'the language became the default meanwhile',
      now: languages({ defaultLocale: 'fr' }),
      message:
        'Another admin made French the default, so it cannot be stopped. The list has been reloaded.',
    },
    {
      case: 'something else changed',
      now: languages(),
      message:
        'The languages changed while you were working, so nothing was saved. The list has been reloaded.',
    },
  ])('explains a refused stop when $case', async ({ now, message }) => {
    const { user, ticketingApi } = await renderLanguages();
    await addFrench(user);
    const read = vi.spyOn(ticketingApi, 'brandLanguages').mockResolvedValue(now);
    vi.spyOn(ticketingApi, 'updateBrand').mockRejectedValue(
      new AuthError('unavailable', { status: 400 }),
    );

    await stopFrench(user);

    expect(await screen.findByText(message)).toBeInTheDocument();
    // Once to build the request, once more to reload what the server holds.
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('explains a refused default when the language was stopped meanwhile', async () => {
    const { user, ticketingApi } = await renderLanguages();
    const menu = await openMenu(user, 'Arabic');
    vi.spyOn(ticketingApi, 'updateBrand').mockRejectedValue(
      new AuthError('unavailable', { status: 400 }),
    );
    vi.spyOn(ticketingApi, 'brandLanguages').mockResolvedValue(
      languages({ enabled: [language('en')], available: [language('ar')] }),
    );

    await user.click(within(menu).getByRole('menuitem', { name: 'Make it the default' }));

    expect(
      await screen.findByText(
        'Another admin stopped offering Arabic, so it cannot be the default. The list has been reloaded.',
      ),
    ).toBeInTheDocument();
    expect(within(await table()).queryByText('العربية')).not.toBeInTheDocument();
  });

  it('explains a refused language Helpdock no longer offers', async () => {
    const { user, ticketingApi } = await renderLanguages();
    await table();
    await user.click(screen.getByRole('button', { name: 'Add languages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add languages' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Français/ }));
    vi.spyOn(ticketingApi, 'updateBrand').mockRejectedValue(
      new AuthError('unavailable', { status: 400 }),
    );
    vi.spyOn(ticketingApi, 'brandLanguages').mockResolvedValue(
      languages({ enabled: [language('en'), language('ar')] }),
    );

    await user.click(within(dialog).getByRole('button', { name: 'Add 1 language' }));

    expect(
      await screen.findByText(
        'French is not translated enough to be offered. The list has been reloaded.',
      ),
    ).toBeInTheDocument();
  });

  it('asks to try again when the save fails for another reason', async () => {
    const { user, ticketingApi } = await renderLanguages();
    const menu = await openMenu(user, 'Arabic');
    vi.spyOn(ticketingApi, 'updateBrand').mockRejectedValue(new Error('down'));

    await user.click(within(menu).getByRole('menuitem', { name: 'Make it the default' }));

    expect(
      await screen.findByText('The languages could not be saved. Try again.'),
    ).toBeInTheDocument();
    expect(within(await rowOf('English')).getByText('Default')).toBeVisible();
  });
});
