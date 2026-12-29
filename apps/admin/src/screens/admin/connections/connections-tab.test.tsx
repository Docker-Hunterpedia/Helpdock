import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import { MockConnectionsApi, mockConnection } from '../../../connections/mock-api.js';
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

const openMenu = async (name: string, item: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
};

describe('ConnectionsTab', () => {
  it('invites the first system when none is connected', async () => {
    await render(new MockConnectionsApi());

    expect(await screen.findByText('No systems connected yet')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Connect a system' })).toHaveLength(1);
  });

  it('adds a system, shows its secret, tests it and connects it', async () => {
    const api = new MockConnectionsApi();
    await render(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.type(screen.getByLabelText('Name in Helpdock'), 'Bookings');
    await userEvent.type(
      screen.getByLabelText('Address Helpdock calls'),
      'https://api.helpdock.com/records',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect((await screen.findByLabelText<HTMLInputElement>('Signing secret')).value).toMatch(
      /^whsec_/,
    );
    await userEvent.type(screen.getByLabelText('A customer’s email'), 'mona@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByText('2 records found in 0.4 seconds.')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Connected')).toBeVisible();
    expect((await api.connections('brand')).connections[0]?.status).toBe('connected');
  });

  it('names a refused address under the field', async () => {
    await render(new MockConnectionsApi());

    await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.type(screen.getByLabelText('Name in Helpdock'), 'Bookings');
    await userEvent.type(screen.getByLabelText('Address Helpdock calls'), 'https://crm.internal');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/10\.0\.0\.7/)).toBeVisible();
  });

  it('stops at the limit and says why', async () => {
    const connections = Array.from({ length: 5 }, (_, index) =>
      mockConnection({ id: `id-${index}`, name: `System ${index}` }),
    );
    await render(new MockConnectionsApi({ connections }));

    expect(await screen.findByRole('button', { name: 'Connect a system' })).toBeDisabled();
    expect(screen.getByText(/at most 5 systems/)).toBeVisible();
  });

  it('leaves departments alone unless the admin changes them', async () => {
    const api = new MockConnectionsApi({
      connections: [mockConnection({ departmentIds: ['deleted-department'] })],
    });
    const update = vi.spyOn(api, 'updateConnection');
    await render(api);

    expect(await screen.findByText('No department: choose again')).toBeVisible();
    await openMenu('Booking system', 'Edit');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose who sees it');

    await userEvent.click(screen.getByRole('radio', { name: 'Only these departments' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Billing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(update.mock.calls[0]?.[2].departmentIds).toEqual([
        '0192c3f0-1a2b-7c3d-8e4f-0000000000d2',
      ]);
    });
  });

  it('sends no departments when only the name changed', async () => {
    const api = new MockConnectionsApi({
      connections: [mockConnection({ departmentIds: ['0192c3f0-1a2b-7c3d-8e4f-0000000000d1'] })],
    });
    const update = vi.spyOn(api, 'updateConnection');
    await render(api);

    await openMenu('Booking system', 'Edit');
    await userEvent.type(await screen.findByLabelText('Name in Helpdock'), ' 2');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('departmentIds');
  });

  it('sends a new secret with a new address and asks to connect again', async () => {
    const api = new MockConnectionsApi({ connections: [mockConnection()] });
    const update = vi.spyOn(api, 'updateConnection');
    await render(api);

    await openMenu('Booking system', 'Edit');
    const address = await screen.findByLabelText('Address Helpdock calls');
    await userEvent.clear(address);
    await userEvent.type(address, 'https://records.helpdock.com');
    const secret = screen.getByLabelText<HTMLInputElement>('New signing secret').value;
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Connect' })).toBeVisible();
    expect(update.mock.calls[0]?.[2]).toMatchObject({
      baseUrl: 'https://records.helpdock.com',
      secret,
    });
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('departmentIds');
    expect(screen.queryByLabelText('Signing secret')).not.toBeInTheDocument();
  });

  it('disconnects after asking', async () => {
    const api = new MockConnectionsApi({ connections: [mockConnection()] });
    await render(api);

    await openMenu('Booking system', 'Disconnect');
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Booking system?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    expect(await screen.findByText('No systems connected yet')).toBeVisible();
  });
});
