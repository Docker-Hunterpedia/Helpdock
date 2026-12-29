import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import {
  MOCK_REFUSED_TOKEN,
  MOCK_UNCHECKED_TOKEN,
  MOCK_UNREACHABLE_TOKEN,
  MockConnectionsApi,
} from '../../../connections/mock-api.js';
import { renderApp } from '../../../test/render.tsx';
import { signedInMockApis } from '../../../test/signed-in.js';

const render = async (connectionsApi: MockConnectionsApi) => {
  const { auth, staff, ticketing } = await signedInMockApis();
  renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    ticketingApi: ticketing,
    connectionsApi,
    initialEntries: ['/settings/brand/connections'],
  });
  await screen.findByRole('heading', { name: 'Connected systems' });
};

const api = () => new MockConnectionsApi({ connections: [] });

const listed = async (connectionsApi: MockConnectionsApi) =>
  (await connectionsApi.connections('brand')).connections;

const check = async (authorization: string) => {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
  await userEvent.click(screen.getByRole('radio', { name: /^Zid/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.type(screen.getByLabelText('Client ID'), '42');
  await userEvent.type(screen.getByLabelText('Client secret'), 'client-secret');
  if (authorization !== '') {
    await userEvent.type(screen.getByLabelText('Authorization token'), authorization);
  }
  await userEvent.type(screen.getByLabelText('Manager token'), 'manager-token');
  await userEvent.type(screen.getByLabelText('Refresh token'), 'refresh-token');
  await userEvent.click(screen.getByRole('button', { name: 'Check and connect' }));
};

describe('ZidSetup', () => {
  it('shows the store’s own name, and connects on Connect', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check('authorization-token');

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Helpdock Shop')).toBeVisible();
    expect(await listed(connectionsApi)).toMatchObject([{ status: 'pending' }]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));

    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([
        { status: 'connected', name: 'Helpdock Shop', useInAutoReply: false },
      ]),
    );
    expect(await screen.findByText('Not yet tested with a real store')).toBeVisible();
  });

  it.each([
    ['authorization-token', /reads its orders\. It cannot change them/],
    [MOCK_UNCHECKED_TOKEN, /could not check what these tokens can do/],
  ])(
    'says about %s only what could be checked, and never mentions customers',
    async (token, text) => {
      await render(api());

      await check(token);

      const dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByText(text)).toBeVisible();
      expect(within(dialog).queryByText(/read its customers/)).toBeNull();
    },
  );

  it('keeps nothing when Zid refuses the tokens, and says so on the field', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check(MOCK_REFUSED_TOKEN);

    expect(await screen.findByText(/Zid refused these tokens/)).toBeVisible();
    expect(screen.getByLabelText('Authorization token')).toHaveAccessibleDescription(
      /Zid refused these tokens/,
    );
    expect(await listed(connectionsApi)).toEqual([]);
  });

  it('keeps nothing when Zid cannot be reached', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check(MOCK_UNREACHABLE_TOKEN);

    expect(await screen.findByText(/Zid could not be reached/)).toBeVisible();
    expect(await listed(connectionsApi)).toEqual([]);
  });

  it('sends nothing while a value is missing', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check('');

    expect(screen.getByLabelText('Authorization token')).toHaveAccessibleDescription(
      /Paste this value/,
    );
    expect(await listed(connectionsApi)).toEqual([]);
  });
});
