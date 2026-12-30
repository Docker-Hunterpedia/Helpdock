import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import {
  MOCK_REFUSED_SECRET,
  MOCK_UNREACHABLE_STORE,
  MockConnectionsApi,
  type mockConnection,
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

const api = (connections: ReturnType<typeof mockConnection>[] = []) =>
  new MockConnectionsApi({ connections });

const listed = async (connectionsApi: MockConnectionsApi) =>
  (await connectionsApi.connections('brand')).connections;

const check = async (address: string, secret = 'shpss_0123456789abcdef') => {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
  await userEvent.click(screen.getByRole('radio', { name: /^Shopify/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.type(screen.getByLabelText('Store address'), address);
  await userEvent.type(screen.getByLabelText('Client ID'), 'client-id-0123456789');
  await userEvent.type(screen.getByLabelText('Client secret'), secret);
  await userEvent.click(screen.getByRole('button', { name: 'Check and connect' }));
};

describe('ShopifySetup', () => {
  it('shows the shop’s own name, says how far back it reads, and connects on Connect', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check('Acme.myshopify.com');

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Helpdock Shop')).toBeVisible();
    expect(within(dialog).getByText(/orders from the last 60 days only/)).toBeVisible();
    // Only a WooCommerce shop is asked about its signed-in customers at setup.
    expect(within(dialog).getAllByRole('switch')).toHaveLength(2);
    expect(await listed(connectionsApi)).toMatchObject([
      { status: 'pending', baseUrl: 'https://acme.myshopify.com' },
    ]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));

    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([
        { status: 'connected', name: 'Helpdock Shop', useInAutoReply: false },
      ]),
    );
    expect(await screen.findByText('Not yet tested with a real store')).toBeVisible();
  });

  it.each([
    ['acme.myshopify.com', MOCK_REFUSED_SECRET, 'Client secret', /Shopify refused this secret/],
    [MOCK_UNREACHABLE_STORE, 'shpss_0123456789abcdef', 'Store address', /could not be reached/],
  ])('keeps nothing when %s cannot be used', async (address, secret, field, message) => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check(address, secret);

    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByLabelText(field)).toHaveAccessibleDescription(message);
    expect(await listed(connectionsApi)).toEqual([]);
  });

  it('sends nothing for an address that is not a myshopify.com one', async () => {
    const connectionsApi = api();
    await render(connectionsApi);

    await check('shop.example.com');

    expect(screen.getByLabelText('Store address')).toHaveAccessibleDescription(
      /ends in \.myshopify\.com/,
    );
    expect(await listed(connectionsApi)).toEqual([]);
  });

  it('removes a shop the admin says is not theirs and asks for the address again', async () => {
    const connectionsApi = api();
    await render(connectionsApi);
    await check('acme.myshopify.com');

    await userEvent.click(await screen.findByRole('button', { name: 'Not my shop' }));

    expect(await screen.findByLabelText('Store address')).toHaveValue('acme.myshopify.com');
    expect(await listed(connectionsApi)).toEqual([]);
  });
});
