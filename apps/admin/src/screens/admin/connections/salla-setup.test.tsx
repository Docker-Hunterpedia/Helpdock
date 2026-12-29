import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import {
  MOCK_SILENT_SECRET,
  MOCK_UNCHECKED_SECRET,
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

const fill = async ({ clientSecret = 'client-secret', webhookSecret = 'webhook-secret' } = {}) => {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
  await userEvent.click(screen.getByRole('radio', { name: /^Salla/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByLabelText('Webhook address');
  await userEvent.type(screen.getByLabelText('Client ID'), 'client-id-42');
  await userEvent.type(screen.getByLabelText('Client secret'), clientSecret);
  await userEvent.type(screen.getByLabelText('Webhook secret'), webhookSecret);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
};

describe('SallaSetup', () => {
  it('adds the connection at the address it showed, then confirms the store', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await fill();

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Helpdock Shop')).toBeVisible();
    const [added] = await listed(connectionsApi);
    expect((await connectionsApi.sallaState('brand', added?.id ?? '')).webhookUrl).toContain(
      added?.id,
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));

    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([
        { kind: 'salla', status: 'connected', name: 'Helpdock Shop' },
      ]),
    );
  });

  it('waits while nothing has arrived, and opens there again from Set up', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await fill({ webhookSecret: MOCK_SILENT_SECRET });
    expect(await screen.findByText('Waiting for Salla to send its keys')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: /actions/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Set up' }));

    expect(await screen.findByLabelText('Webhook address')).toBeVisible();
    expect(await listed(connectionsApi)).toMatchObject([{ status: 'pending' }]);
  });

  it('keeps the green box to the store’s name and warns apart when scopes could not be read', async () => {
    await render(api());

    await fill({ clientSecret: MOCK_UNCHECKED_SECRET });

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/could not check what these tokens/)).toBeVisible();
    expect(within(dialog).queryByText(/It cannot change them/)).toBeNull();
  });

  it('asks for every value before anything is sent', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await fill({ clientSecret: 'short' });

    expect(screen.getByLabelText('Client secret')).toHaveAccessibleDescription(
      'Paste this value on one line, with no spaces.',
    );
    expect(await listed(connectionsApi)).toEqual([]);
  });
});
