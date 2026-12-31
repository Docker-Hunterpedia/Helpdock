import type { CustomerLocale } from '@helpdock/i18n';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { articleRoute } from '../../app/route-paths.js';
import { AppRoutes } from '../../app/routes.tsx';
import { MOCK_HELP_CENTER, MockHelpCenterApi } from '../../help-center/mock-api.js';
import { renderApp } from '../../test/render.tsx';
import { signedInMockApis } from '../../test/signed-in.js';

/**
 * `Admin/HelpCenter-ArticleLanguages` (M17-04): the list, the Language panel and
 * an unwritten version, for a brand that offers more than English and Arabic.
 */

const M = MOCK_HELP_CENTER;
const FOUR: readonly CustomerLocale[] = ['en', 'ar', 'fr', 'tr'];

const render = async (path: string, enabled: readonly CustomerLocale[] = FOUR) => {
  const apis = await signedInMockApis();
  const helpCenter = new MockHelpCenterApi(() => enabled);
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    helpCenterApi: helpCenter,
    initialEntries: [path],
  });
  return { ...rendered, helpCenter };
};

const openPanel = async (enabled: readonly CustomerLocale[] = FOUR) => {
  const rendered = await render(articleRoute(M.articles.timelines), enabled);
  const panel = await screen.findByRole(
    'complementary',
    { name: 'Article settings' },
    { timeout: 5000 },
  );
  return {
    ...rendered,
    panel,
    group: within(panel).getByRole('group', { name: 'Article language' }),
  };
};

const rowOf = async (title: string) => {
  const link = await screen.findByRole('link', { name: title }, { timeout: 5000 });
  return within(link.closest('tr') as HTMLElement);
};

describe('the article list', () => {
  it('draws a chip per written language and one chip for several missing ones', async () => {
    await render('/help-center');

    const row = await rowOf('Refund timelines');

    expect(row.getByText('Missing: French, Turkish')).toBeInTheDocument();
    expect(row.getByText('2 missing')).toBeInTheDocument();
  });

  it('keeps a chip per language for a brand with English and Arabic', async () => {
    await render('/help-center', ['en', 'ar']);

    const row = await rowOf('Where is my order?');

    expect(row.getByText('Arabic missing')).toBeInTheDocument();
    expect(row.queryByText(/^\d+ missing$/)).not.toBeInTheDocument();
  });

  it('opens filtered to the language the address asks for', async () => {
    await render('/help-center/articles?missing=fr');

    expect(
      await screen.findByRole('combobox', { name: 'Language' }, { timeout: 5000 }),
    ).toHaveTextContent('Missing in French');
    expect(screen.getByRole('link', { name: 'Refund timelines' })).toBeInTheDocument();
  });

  it('ignores an address that asks for a language the brand does not offer', async () => {
    await render('/help-center/articles?missing=de');

    expect(
      await screen.findByRole('combobox', { name: 'Language' }, { timeout: 5000 }),
    ).toHaveTextContent('Any language');
  });
});

describe('the Language panel', () => {
  it('has one row per enabled language, the default first, each with its state', async () => {
    const { group, panel } = await openPanel(['ar', 'fr', 'en']);

    expect(
      within(group)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['EnglishPublished', 'العربيةScheduled', 'FrançaisNot written']);
    expect(
      within(panel).getByText('Arabic customers get English until Arabic is published.'),
    ).toBeInTheDocument();
  });

  it('keeps two buttons for a brand with two languages', async () => {
    const { group } = await openPanel(['en', 'ar']);

    expect(within(group).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Start from/ })).not.toBeInTheDocument();
  });

  it('offers to start an unwritten version from the default language’s text', async () => {
    const { user, group, helpCenter } = await openPanel();

    await user.click(within(group).getByRole('button', { name: /Français/ }));
    expect(await screen.findByPlaceholderText('Title in French')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Start from the English text' }));

    expect(screen.getByLabelText('Title')).toHaveValue('Refund timelines');
    expect(screen.getByRole('textbox', { name: 'Article body' })).toHaveTextContent(
      'How long each method takes',
    );
    expect(screen.getByRole('textbox', { name: 'Article body' })).toHaveAttribute('lang', 'fr');
    await waitFor(
      async () => {
        const article = await helpCenter.article('brand', M.articles.timelines);
        expect(article.versions.find((row) => row.locale === 'fr')).toMatchObject({
          status: 'draft',
          title: 'Refund timelines',
          publishedAt: null,
        });
      },
      { timeout: 5000 },
    );
  });

  it('keeps a stopped language’s version reachable without a row to write in', async () => {
    const { user, group, panel } = await openPanel(['en', 'fr']);

    expect(within(group).queryByRole('button', { name: /العربية/ })).not.toBeInTheDocument();
    expect(
      within(panel).getByText('Arabic is not offered any more. Its version is kept.'),
    ).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Open the Arabic version' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Title')).toHaveValue('مواعيد استرداد المبالغ');
    });
  });
});
