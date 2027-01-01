import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../../app/routes.tsx';
import { MockInstallable } from '../../install/installable.js';
import { MockBrowserPush } from '../../notifications/browser-push.js';
import { MOCK_DEVICES_STORAGE, MockNotificationsApi } from '../../notifications/mock-api.js';
import { PUSH_SUBSCRIPTION_STORAGE } from '../../notifications/push-storage.js';
import { renderApp } from '../../test/render.tsx';
import { settingsLink } from '../../test/settings-nav.js';
import { signedInMockApis } from '../../test/signed-in.js';

/**
 * Your account › Notifications (M3-07): the matrix saves only on Save, Discard
 * puts it back, the push column follows the install, and the push card walks
 * through its four states.
 */

/**
 * The first screen a file draws pays for loading the shell, the session and a
 * redirect; on a loaded CI runner that is more than the default second.
 */
const FIRST_PAINT_MS = 5_000;

const renderTab = async ({
  api = new MockNotificationsApi({ pushConfigured: true }),
  push = new MockBrowserPush(),
  installable = new MockInstallable(),
  path = '/settings/account/notifications',
} = {}) => {
  const { auth, staff } = await signedInMockApis();
  const rendered = renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    notificationsApi: api,
    browserPush: push,
    installable,
    initialEntries: [path],
  });
  await screen.findByRole(
    'heading',
    { name: 'What you are told about, and where' },
    { timeout: FIRST_PAINT_MS },
  );

  return { ...rendered, api, push };
};

afterEach(() => {
  window.localStorage.clear();
});

describe('Your account', () => {
  it('opens Profile from /settings/account, first of the four Your account pages', async () => {
    const { auth, staff } = await signedInMockApis();
    renderApp(<AppRoutes />, {
      authApi: auth,
      staffApi: staff,
      initialEntries: ['/settings/account'],
    });

    await screen.findByRole('heading', { name: 'Profile', level: 1 }, { timeout: FIRST_PAINT_MS });
    const pages = within(
      document.querySelector<HTMLElement>(
        `ul[aria-labelledby="${screen.getByRole('button', { name: 'Your account' }).id}"]`,
      ) as HTMLElement,
    ).getAllByRole('link', { hidden: true });
    expect(pages.map((link) => link.textContent)).toEqual([
      'Profile',
      'Notifications',
      'Security',
      'Email signature',
    ]);
    expect(settingsLink('Profile')).toHaveAttribute('aria-current', 'page');
  });

  it('sends an unknown tab to Profile', async () => {
    const { auth, staff } = await signedInMockApis();
    renderApp(<AppRoutes />, {
      authApi: auth,
      staffApi: staff,
      initialEntries: ['/settings/account/nothing'],
    });

    await screen.findByRole('heading', { name: 'Profile', level: 1 }, { timeout: FIRST_PAINT_MS });
    expect(settingsLink('Profile')).toHaveAttribute('aria-current', 'page');
  });
});

describe('the preference matrix', () => {
  it('shows the defaults, names each box, and says where email goes', async () => {
    await renderTab();

    expect(screen.getByRole('checkbox', { name: 'Assigned to me, email' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'SLA warning, email' })).not.toBeChecked();
    expect(screen.getByText(/Emails go to lina@helpdock.com in English/)).toBeInTheDocument();
    expect(screen.getByText('Someone writes @Lina in an internal note')).toBeInTheDocument();
  });

  it('saves only on Save, and Discard puts the saved state back', async () => {
    const { user, api } = await renderTab();
    const box = screen.getByRole('checkbox', { name: 'SLA warning, email' });
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();

    await user.click(box);
    expect(box).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(box).not.toBeChecked();

    await user.click(box);
    await user.click(save);

    expect(await screen.findByText('Notification settings saved.')).toBeInTheDocument();
    expect((await api.preferences()).preferences.sla_warning.email).toBe(true);
  });

  it('says a save failed and keeps what was chosen', async () => {
    const api = new MockNotificationsApi({ pushConfigured: true });
    api.updatePreferences = () => Promise.reject(new Error('down'));
    const { user } = await renderTab({ api });

    await user.click(screen.getByRole('checkbox', { name: 'Reply on my tickets, email' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('That did not work. Nothing was changed.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Reply on my tickets, email' })).toBeChecked();
  });

  it('disables the push column on an install without VAPID keys, and says why', async () => {
    await renderTab({ api: new MockNotificationsApi({ pushConfigured: false }) });

    expect(screen.getByRole('checkbox', { name: 'SLA breach, devices' })).toBeDisabled();
    expect(screen.getByText('Not set up on this install')).toBeInTheDocument();
  });

  it('says the settings could not be loaded', async () => {
    const api = new MockNotificationsApi();
    api.preferences = () => Promise.reject(new Error('down'));
    const { auth, staff } = await signedInMockApis();
    renderApp(<AppRoutes />, {
      authApi: auth,
      staffApi: staff,
      notificationsApi: api,
      initialEntries: ['/settings/account/notifications'],
    });

    expect(
      await screen.findByText(
        'Your notification settings could not be loaded. Try again in a moment.',
      ),
    ).toBeInTheDocument();
  });
});

describe('notifications on this device', () => {
  it('turns on, sends a test, and turns off', async () => {
    const { user, api, push } = await renderTab();
    expect(screen.getByText('Notifications off')).toBeInTheDocument();
    expect(screen.getByText('· Chrome on Mac')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Turn on for this device' }));

    expect(await screen.findByText('Notifications on')).toBeInTheDocument();
    expect(await push.subscribed()).toBe(true);
    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).not.toBeNull();
    // This device is the card's top half, not one of the others.
    expect(screen.queryByText('Your other devices')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send a test' }));
    await waitFor(() => expect(api.testPushes).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('Notifications off')).toBeInTheDocument();
    expect(await push.subscribed()).toBe(false);
    expect((await api.preferences()).push.subscriptions).toEqual([]);
  });

  it('subscribes the installed app under its system alone', async () => {
    const { user, api } = await renderTab({
      installable: new MockInstallable({ status: 'installed' }),
    });

    await user.click(screen.getByRole('button', { name: 'Turn on for this device' }));

    await screen.findByText('Notifications on');
    expect((await api.preferences()).push.subscriptions).toMatchObject([
      { label: 'Mac', installed: true },
    ]);
  });

  it('says the browser blocked it when the prompt is refused', async () => {
    const { user } = await renderTab({ push: new MockBrowserPush({ answer: 'denied' }) });

    await user.click(screen.getByRole('button', { name: 'Turn on for this device' }));

    expect(await screen.findByText('Blocked by the browser')).toBeInTheDocument();
  });

  it('says a browser that cannot receive push cannot', async () => {
    await renderTab({ push: new MockBrowserPush({ permission: 'unsupported' }) });

    expect(screen.getByText('Not available in this browser')).toBeInTheDocument();
  });

  it('tells an iPhone browser tab to install first, not that push is unavailable', async () => {
    await renderTab({
      push: new MockBrowserPush({ permission: 'unsupported' }),
      installable: new MockInstallable({ status: 'ios' }),
    });

    expect(screen.getByText('Not available in Chrome on iPhone')).toBeInTheDocument();
    expect(screen.queryByText('Not available in this browser')).not.toBeInTheDocument();
  });

  it('says so when turning on fails for another reason', async () => {
    const api = new MockNotificationsApi({ pushConfigured: true });
    api.subscribe = () => Promise.reject(new Error('down'));
    const { user } = await renderTab({ api });

    await user.click(screen.getByRole('button', { name: 'Turn on for this device' }));

    expect(
      await screen.findByText('Notifications could not be turned on. Try again in a moment.'),
    ).toBeInTheDocument();
  });
});

describe('your other devices', () => {
  const presetTwo = (): MockNotificationsApi => {
    window.localStorage.setItem(
      MOCK_DEVICES_STORAGE,
      JSON.stringify([
        { label: 'Windows', installed: true },
        { label: 'Chrome · Android', daysAgo: 1 },
      ]),
    );

    return new MockNotificationsApi({ pushConfigured: true });
  };

  it('lists them by name and last use', async () => {
    await renderTab({ api: presetTwo() });

    expect(screen.getByText('Helpdock app · Windows')).toBeInTheDocument();
    expect(screen.getByText('Used today')).toBeInTheDocument();
    expect(screen.getByText('Chrome · Android')).toBeInTheDocument();
    expect(screen.getByText('Used yesterday')).toBeInTheDocument();
  });

  it('removes one only after the confirmation, which points at Security', async () => {
    const { user, api } = await renderTab({ api: presetTwo() });

    await user.click(screen.getByRole('button', { name: 'Remove Helpdock app · Windows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this device?' });
    expect(within(dialog).getByRole('link', { name: 'Security' })).toHaveAttribute(
      'href',
      '/settings/account/security',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect((await api.preferences()).push.subscriptions).toHaveLength(2);

    await user.click(
      await screen.findByRole('button', { name: 'Remove Helpdock app · Windows' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );

    await waitFor(() =>
      expect(screen.queryByText('Helpdock app · Windows')).not.toBeInTheDocument(),
    );
    expect((await api.preferences()).push.subscriptions).toHaveLength(1);
  });

  it('keeps the device and says so when removing fails', async () => {
    const api = presetTwo();
    api.unsubscribe = () => Promise.reject(new Error('down'));
    const { user } = await renderTab({ api });

    await user.click(screen.getByRole('button', { name: 'Remove Chrome · Android' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );

    expect(await screen.findByText('That did not work. Nothing was changed.')).toBeInTheDocument();
    expect(screen.getByText('Chrome · Android')).toBeInTheDocument();
  });
});

describe('the install card', () => {
  // Scoped: the settings navigation has an "Install" group of its own.
  const card = () => within(screen.getByRole('region', { name: 'Install Helpdock' }));

  it.each([
    ['mac-safari', 'Add to Dock'],
    ['manual', 'Install page as app'],
    ['ios', 'Add to Home Screen'],
    ['android', 'Install and create shortcut'],
  ] as const)('shows the menu steps for %s', async (status, menuName) => {
    await renderTab({ installable: new MockInstallable({ status }) });

    expect(screen.getByText(menuName)).toBeInTheDocument();
    expect(card().queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
  });

  it('turns to the menu steps when the browser question is declined', async () => {
    const { user } = await renderTab();

    await user.click(card().getByRole('button', { name: 'Install' }));

    expect(await screen.findByText('Install page as app')).toBeInTheDocument();
  });

  it('shows neither button nor steps once the question is accepted', async () => {
    const { user } = await renderTab({
      installable: new MockInstallable({ answer: 'accepted' }),
    });

    await user.click(card().getByRole('button', { name: 'Install' }));

    await waitFor(() =>
      expect(card().queryByRole('button', { name: 'Install' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText('Install page as app')).not.toBeInTheDocument();
  });

  it.each([
    ['cannot', /This browser can’t install Helpdock here/, true],
    ['insecure', /Installing needs a secure address/, false],
    ['installed', /You are using the app/, true],
  ] as const)('says its one line when %s', async (status, line, linksToOtherDevices) => {
    await renderTab({ installable: new MockInstallable({ status }) });

    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install on another device' }) !== null).toBe(
      linksToOtherDevices,
    );
  });

  it('gives the address and steps for another device, and copies the address', async () => {
    const { user } = await renderTab();

    await user.click(screen.getByRole('button', { name: 'Install on another device' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(window.location.origin)).toBeInTheDocument();
    expect(dialog.getByText('Needs iOS 16.4 or later.')).toBeInTheDocument();

    await user.click(dialog.getByRole('button', { name: 'Copy' }));
    expect(await navigator.clipboard.readText()).toBe(window.location.origin);

    await user.click(dialog.getByRole('tab', { name: 'Computer' }));
    expect(dialog.getByText('Add to Dock')).toBeInTheDocument();
    expect(dialog.getByText('Install page as app')).toBeInTheDocument();
    expect(dialog.queryByText('Needs iOS 16.4 or later.')).not.toBeInTheDocument();
  });
});
