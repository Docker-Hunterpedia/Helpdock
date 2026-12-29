import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import { ConnectionsError } from '../../../connections/api.js';
import {
  MOCK_UNANSWERED_EMAIL,
  MockConnectionsApi,
  mockConnection,
} from '../../../connections/mock-api.js';
import { renderApp } from '../../../test/render.tsx';
import { signedInMockApis } from '../../../test/signed-in.js';
import { isolate } from '../../tickets/format.js';

const render = async (connectionsApi: MockConnectionsApi) => {
  const { auth, staff, ticketing } = await signedInMockApis();
  const app = renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    ticketingApi: ticketing,
    connectionsApi,
    initialEntries: ['/settings/brand/connections'],
  });
  await screen.findByRole('heading', { name: 'Connected systems' });
  return { ...app, ticketing };
};

/** Everything a mutation still holds, as text. */
const cached = ({ queryClient }: Awaited<ReturnType<typeof render>>): string =>
  JSON.stringify(
    queryClient
      .getMutationCache()
      .getAll()
      .map((mutation) => [mutation.state.data, mutation.state.variables]),
  );

const chooseOwnSystem = async () => {
  await userEvent.click(screen.getByRole('radio', { name: /^Your own system/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
};

const addSystem = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
  await chooseOwnSystem();
  await userEvent.type(screen.getByLabelText('Name in Helpdock'), 'Bookings');
  await userEvent.type(
    screen.getByLabelText('Address Helpdock calls'),
    'https://api.helpdock.com/records',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByLabelText('Signing secret');
};

const runTest = async (email: string) => {
  await userEvent.clear(screen.getByLabelText('A customer’s email'));
  await userEvent.type(screen.getByLabelText('A customer’s email'), email);
  await userEvent.click(screen.getByRole('button', { name: 'Test' }));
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
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    await chooseOwnSystem();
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

  it('offers Connect only after a test that succeeds, zero records included', async () => {
    const api = new MockConnectionsApi();
    await render(api);
    await addSystem();
    const connect = screen.getByRole('button', { name: 'Connect' });

    expect(connect).toBeDisabled();
    expect(connect).toHaveAccessibleDescription('Run a test that succeeds, then you can connect.');

    await runTest(MOCK_UNANSWERED_EMAIL);
    expect(await screen.findByRole('alert')).toHaveTextContent('did not answer');
    expect(connect).toBeDisabled();

    vi.spyOn(api, 'testConnection').mockResolvedValueOnce({
      outcome: 'ok',
      records: 0,
      code: null,
      durationMs: 400,
    });
    await runTest('mona@example.com');
    await vi.waitFor(() => expect(connect).toBeEnabled());
  });

  it('keeps no signing secret once the setup dialog closes', async () => {
    const app = await render(new MockConnectionsApi());
    await addSystem();

    await userEvent.click(screen.getByRole('button', { name: 'Finish later' }));

    await waitFor(() => expect(cached(app)).not.toContain('whsec_'));
  });

  it('keeps no signing secret once the edit dialog closes', async () => {
    const app = await render(new MockConnectionsApi({ connections: [mockConnection()] }));
    await openMenu('Booking system', 'Edit');
    await userEvent.click(await screen.findByRole('button', { name: 'Make a new signing secret' }));
    expect(screen.getByText(/look-ups fail until your developer installs/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await waitFor(() => expect(cached(app)).not.toContain('whsec_'));
  });

  it('drops the secret it made when the address is put back', async () => {
    const api = new MockConnectionsApi({ connections: [mockConnection()] });
    const update = vi.spyOn(api, 'updateConnection');
    await render(api);
    await openMenu('Booking system', 'Edit');
    const address = await screen.findByLabelText('Address Helpdock calls');

    await userEvent.type(address, 'x');
    await userEvent.type(address, '{Backspace}');
    expect(screen.queryByLabelText('New signing secret')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('secret');
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('baseUrl');
  });

  it('saves without departments, and says so, when they cannot be read', async () => {
    const api = new MockConnectionsApi({ connections: [mockConnection()] });
    const update = vi.spyOn(api, 'updateConnection');
    const app = await render(api);
    vi.spyOn(app.ticketing, 'departments').mockRejectedValue(new Error('down'));
    app.queryClient.removeQueries({ queryKey: ['departments'] });

    await openMenu('Booking system', 'Edit');
    expect(await screen.findByText(/departments could not be loaded/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('departmentIds');
  });

  it('reads the departments again when the api no longer knows one', async () => {
    const api = new MockConnectionsApi({ connections: [mockConnection()] });
    vi.spyOn(api, 'updateConnection').mockRejectedValue(
      new ConnectionsError('connection-department-unknown'),
    );
    const app = await render(api);
    const read = vi.spyOn(app.ticketing, 'departments');
    await openMenu('Booking system', 'Edit');
    await userEvent.click(await screen.findByRole('radio', { name: 'Only these departments' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Billing' }));
    const before = read.mock.calls.length;

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
  });

  it('names a refused address under the field', async () => {
    await render(new MockConnectionsApi());

    await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
    await chooseOwnSystem();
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
    const dialog = await screen.findByRole('dialog', {
      name: `Disconnect ${isolate('Booking system')}?`,
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    expect(await screen.findByText('No systems connected yet')).toBeVisible();
  });
});
