import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import {
  MOCK_REFUSED_KEY,
  type MockApproval,
  MockConnectionsApi,
  mockConnection,
} from '../../../connections/mock-api.js';
import { renderApp } from '../../../test/render.tsx';
import { signedInMockApis } from '../../../test/signed-in.js';

const render = async (connectionsApi: MockConnectionsApi, path = '/settings/brand/connections') => {
  const { auth, staff, ticketing } = await signedInMockApis();
  renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    ticketingApi: ticketing,
    connectionsApi,
    initialEntries: [path],
  });
  await screen.findByRole('heading', { name: 'Connected systems' });
};

const api = (approval: MockApproval = 'waiting', connections: never[] = []) =>
  new MockConnectionsApi({ approval, connections });

/** The tab the dialog opens for the shop. */
const stubTab = () => {
  const tab = { opener: window, location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  return tab;
};

const startShop = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a system' }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.type(screen.getByLabelText('Your shop’s address'), 'https://shop.example.com');
};

const continueOnSite = () =>
  userEvent.click(screen.getByRole('button', { name: 'Continue on your site' }));

const signedInSwitch = 'Recognise customers who are signed in to this shop';

const listed = async (connectionsApi: MockConnectionsApi) =>
  (await connectionsApi.connections('brand')).connections;

const pending = mockConnection({
  id: '0192d4e0-4c0a-7000-8000-000000000009',
  kind: 'woocommerce',
  name: 'shop.example.com',
  baseUrl: 'https://shop.example.com',
  status: 'pending',
});

describe('WooCommerceSetup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the owner to their shop, then connects the shop they are shown', async () => {
    const tab = stubTab();
    const connectionsApi = api('received');
    await render(connectionsApi);

    await startShop();
    await continueOnSite();

    expect(await screen.findByText('Helpdock Shop')).toBeVisible();
    expect(tab.location.href).toContain('/wc-auth/v1/authorize?app_name=Helpdock&scope=read');
    expect(tab.opener).toBeNull();
    expect(screen.getByLabelText('Name in Helpdock')).toHaveValue('Helpdock Shop');
    expect(screen.getByRole('switch', { name: 'Show orders to agents' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Let the assistant use orders' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: signedInSwitch })).not.toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([
        {
          status: 'connected',
          name: 'Helpdock Shop',
          useInAutoReply: false,
          externalIdIsCustomerId: false,
        },
      ]),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('connects a shop that recognises its signed-in customers', async () => {
    stubTab();
    const connectionsApi = api('received');
    await render(connectionsApi);
    await startShop();
    await continueOnSite();
    await screen.findByText('Helpdock Shop');

    await userEvent.click(screen.getByRole('switch', { name: signedInSwitch }));
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([
        { status: 'connected', externalIdIsCustomerId: true },
      ]),
    );
  });

  it('starts the switch from what the connection already says', async () => {
    const connectionsApi = new MockConnectionsApi({
      approval: 'received',
      connections: [mockConnection({ ...pending, externalIdIsCustomerId: true })],
    });
    await render(connectionsApi);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for shop.example.com' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Set up' }));

    expect(await screen.findByRole('switch', { name: signedInSwitch })).toBeChecked();
  });

  it('edits the switch under the name setup gives it', async () => {
    const connected = mockConnection({
      ...pending,
      status: 'connected',
      externalIdIsCustomerId: true,
    });
    await render(new MockConnectionsApi({ connections: [connected] }));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for shop.example.com' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));

    expect(screen.getByRole('switch', { name: signedInSwitch })).toBeChecked();
  });

  it('waits for the approval, opens the page again, and keeps waiting when closed', async () => {
    const tab = stubTab();
    const connectionsApi = api('waiting');
    await render(connectionsApi);
    await startShop();
    await continueOnSite();

    expect(await screen.findByText(/Waiting for your approval on/)).toBeVisible();
    tab.location.href = '';
    await userEvent.click(screen.getByRole('button', { name: 'Open the page again' }));
    expect(tab.location.href).toContain('/wc-auth/v1/authorize');

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await listed(connectionsApi)).toMatchObject([{ status: 'pending' }]);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for shop.example.com' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Set up' }));
    tab.location.href = '';
    await userEvent.click(await screen.findByRole('button', { name: 'Open the page again' }));
    // Without the first address at hand, a new approval is asked for.
    await waitFor(() => expect(tab.location.href).toContain('/wc-auth/v1/authorize'));
  });

  it('offers to start again after the request expired', async () => {
    const tab = stubTab();
    await render(api('expired'));
    await startShop();
    await continueOnSite();

    expect(await screen.findByText('This request expired. Start again.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Start again' }));

    expect(await screen.findByText(/Waiting for your approval on/)).toBeVisible();
    expect(tab.location.href).toContain('/wc-auth/v1/authorize');
  });

  it('opens a shop the owner came back from having denied', async () => {
    await render(
      new MockConnectionsApi({ connections: [pending] }),
      `/settings/brand/connections?woocommerce=${pending.id}&success=0&user_id=x`,
    );

    expect(await screen.findByText(/Access was not approved on your site/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open the page again' })).toBeEnabled();
  });

  it('removes a shop that is not the owner’s, keeping the address to correct', async () => {
    stubTab();
    const connectionsApi = api('received');
    await render(connectionsApi);
    await startShop();
    await continueOnSite();

    await screen.findByText('Helpdock Shop');
    await userEvent.click(screen.getByRole('button', { name: 'Not my shop' }));

    expect(await screen.findByLabelText('Your shop’s address')).toHaveValue(
      'https://shop.example.com',
    );
    expect(await listed(connectionsApi)).toEqual([]);
  });

  it('asks the owner to look again when the key changed under them', async () => {
    stubTab();
    const connectionsApi = api('received');
    await render(connectionsApi);
    await startShop();
    await continueOnSite();
    await screen.findByText('Helpdock Shop');
    const [shop] = await listed(connectionsApi);
    connectionsApi.replaceKey(shop?.id ?? '');

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText(/The connection changed\. Check the shop again/)).toBeVisible();
    expect(await listed(connectionsApi)).toMatchObject([{ status: 'pending' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(async () =>
      expect(await listed(connectionsApi)).toMatchObject([{ status: 'connected' }]),
    );
  });

  it('announces each step through one region, and moves focus to the confirmation', async () => {
    stubTab();
    const connectionsApi = api('waiting');
    await render(connectionsApi);
    await startShop();
    await continueOnSite();
    const dialog = screen.getByRole('dialog');
    const region = await within(dialog).findByText(/Waiting for the shop’s owner/);
    expect(region).toHaveAttribute('role', 'status');
    const [shop] = await listed(connectionsApi);

    connectionsApi.replaceKey(shop?.id ?? '');

    await waitFor(() => expect(region).toHaveTextContent('The shop answered.'), { timeout: 5000 });
    expect(region).toBeInTheDocument();
    expect(document.activeElement).toContainElement(screen.getByLabelText('Name in Helpdock'));
  }, 10_000);

  it('offers to try again when the approval cannot be read', async () => {
    stubTab();
    const connectionsApi = api('waiting');
    vi.spyOn(connectionsApi, 'connectionApproval').mockRejectedValueOnce(new Error('offline'));
    await render(connectionsApi);
    await startShop();
    await continueOnSite();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 }),
    );

    expect(await screen.findByText(/Waiting for your approval on/)).toBeVisible();
  });

  it('offers no test of a shop that is still to be confirmed', async () => {
    await render(new MockConnectionsApi({ connections: [pending] }));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for shop.example.com' }),
    );

    expect(screen.getByRole('menuitem', { name: 'Set up' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Test' })).not.toBeInTheDocument();
  });

  describe('with a pasted key', () => {
    const paste = async (key: string) => {
      await startShop();
      await userEvent.click(screen.getByRole('button', { name: 'Paste a key instead' }));
      await userEvent.type(screen.getByLabelText('Consumer key'), key);
      await userEvent.type(screen.getByLabelText('Consumer secret'), `cs_${'1'.repeat(40)}`);
      await userEvent.click(screen.getByRole('button', { name: 'Check the key' }));
    };

    it('goes to the confirmation without opening the shop', async () => {
      const open = vi.spyOn(window, 'open');
      await render(api());

      await paste(`ck_${'a'.repeat(40)}`);

      const dialog = screen.getByRole('dialog');
      expect(await within(dialog).findByText('Helpdock Shop')).toBeVisible();
      expect(open).not.toHaveBeenCalled();
    });

    it('keeps nothing when the shop refuses the key', async () => {
      const connectionsApi = api();
      await render(connectionsApi);

      await paste(MOCK_REFUSED_KEY.padEnd(43, 'a'));

      expect(await screen.findByText(/The shop refused the key/)).toBeVisible();
      expect(screen.getByLabelText('Consumer secret')).toHaveValue(`cs_${'1'.repeat(40)}`);
      expect(await listed(connectionsApi)).toEqual([]);
    });

    it('removes the shop it added when reading it fails, so a retry adds one', async () => {
      const connectionsApi = api();
      vi.spyOn(connectionsApi, 'connectionShop').mockRejectedValue(new Error('offline'));
      await render(connectionsApi);

      await paste(`ck_${'a'.repeat(40)}`);

      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.getByLabelText('Consumer key')).toBeVisible();
      expect(await listed(connectionsApi)).toEqual([]);
    });

    it('shows the shop it could not remove, with a way to retry or drop it', async () => {
      const connectionsApi = api();
      vi.spyOn(connectionsApi, 'connectionShop').mockRejectedValue(new Error('offline'));
      vi.spyOn(connectionsApi, 'removeConnection').mockRejectedValue(new Error('offline'));
      await render(connectionsApi);

      await paste(`ck_${'a'.repeat(40)}`);

      expect(await screen.findByRole('button', { name: 'Not my shop' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(screen.queryByLabelText('Consumer key')).not.toBeInTheDocument();
      // Listed behind the dialog, not hidden.
      expect(await listed(connectionsApi)).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: 'Actions for shop.example.com', hidden: true }),
      ).toBeInTheDocument();
    });

    it('says which of the two is not a key', async () => {
      await render(api());

      await paste('ck_short');

      expect(screen.getByText(/A consumer key starts with ck_/)).toBeVisible();
      expect(screen.queryByText(/A consumer secret starts with cs_/)).not.toBeInTheDocument();
    });
  });
});
