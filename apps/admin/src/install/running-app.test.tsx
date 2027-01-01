import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../app/routes.tsx';
import { AuthError } from '../auth/api.js';
import { MockBrowserPush } from '../notifications/browser-push.js';
import { MockNotificationsApi } from '../notifications/mock-api.js';
import { PUSH_SUBSCRIPTION_STORAGE } from '../notifications/push-storage.js';
import { renderApp } from '../test/render.tsx';
import { signedInMockApis } from '../test/signed-in.js';
import { openAddressOf, registerServiceWorker } from './service-worker.js';

const start = async ({
  push = new MockBrowserPush(),
  api = new MockNotificationsApi({ pushConfigured: true }),
  path = '/tickets',
} = {}) => {
  const apis = await signedInMockApis();
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    notificationsApi: api,
    browserPush: push,
    initialEntries: [path],
  });

  return { ...rendered, api, push };
};

/** A browser that turned push on earlier, with the id the api gave it. */
const subscribedBrowser = async () => {
  const push = new MockBrowserPush();
  const api = new MockNotificationsApi({ pushConfigured: true });
  const { id } = await api.subscribe(await push.subscribe('key'));
  window.localStorage.setItem(PUSH_SUBSCRIPTION_STORAGE, id);

  return { push, api, id };
};

const signOut = async (user: Awaited<ReturnType<typeof start>>['user']) => {
  await user.click(await screen.findByRole('button', { name: 'Account menu for Lina Haddad' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  await screen.findByRole('heading', { name: 'Sign in', level: 1 });
};

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'setAppBadge');
  Reflect.deleteProperty(navigator, 'clearAppBadge');
});

describe('reporting this device', () => {
  it('tells the api that Helpdock is open on a subscribed browser', async () => {
    const { push, api, id } = await subscribedBrowser();
    const seen = vi.spyOn(api, 'seen');

    await start({ push, api });

    await waitFor(() => expect(seen).toHaveBeenCalledWith(id));
    expect(await push.subscribed()).toBe(true);
  });

  it('drops a subscription that is not this person’s', async () => {
    const { push } = await subscribedBrowser();

    // Another person's api: it has never heard of this browser's id.
    await start({ push });

    await waitFor(async () => expect(await push.subscribed()).toBe(false));
    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).toBeNull();
  });

  it('keeps a subscription the api still lists when the route itself is missing', async () => {
    const { push, api, id } = await subscribedBrowser();
    const seen = vi
      .spyOn(api, 'seen')
      .mockRejectedValue(new AuthError('unavailable', { status: 404 }));
    const preferences = vi.spyOn(api, 'preferences');

    await start({ push, api });

    // The bell reads the preferences too, so only a read after `seen` is the check.
    const checked = () =>
      preferences.mock.invocationCallOrder.findIndex(
        (order) => order > (seen.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY),
      );
    await waitFor(() => expect(checked()).toBeGreaterThanOrEqual(0));
    await preferences.mock.results[checked()]?.value;
    expect(await push.subscribed()).toBe(true);
    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).toBe(id);
  });

  it('keeps the subscription when the api only fails', async () => {
    const { push, api, id } = await subscribedBrowser();
    const seen = vi
      .spyOn(api, 'seen')
      .mockRejectedValue(new AuthError('unavailable', { status: 503 }));

    await start({ push, api });

    await waitFor(() => expect(seen).toHaveBeenCalled());
    expect(await push.subscribed()).toBe(true);
    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).toBe(id);
  });

  it('drops a subscription whose id was forgotten', async () => {
    const { push, api } = await subscribedBrowser();
    window.localStorage.removeItem(PUSH_SUBSCRIPTION_STORAGE);

    await start({ push, api });

    await waitFor(async () => expect(await push.subscribed()).toBe(false));
  });
});

describe('signing out', () => {
  it('unsubscribes this browser, forgets it and clears the icon number', async () => {
    const clearAppBadge = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { setAppBadge: () => Promise.resolve(), clearAppBadge });
    const { push, api } = await subscribedBrowser();
    const { user } = await start({ push, api });

    await signOut(user);

    expect(await push.subscribed()).toBe(false);
    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).toBeNull();
    expect(clearAppBadge).toHaveBeenCalled();
  });

  it('does not wait for a push service that never answers', async () => {
    const { push, api } = await subscribedBrowser();
    push.unsubscribe = () => new Promise<void>(() => undefined);
    const { user } = await start({ push, api });

    await signOut(user);

    expect(window.localStorage.getItem(PUSH_SUBSCRIPTION_STORAGE)).toBeNull();
  });

  it('does the same when signing out everywhere', async () => {
    const { push, api } = await subscribedBrowser();
    const { user } = await start({ push, api, path: '/settings/account/security' });

    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    await screen.findByRole('heading', { name: 'Sign in', level: 1 });

    expect(await push.subscribed()).toBe(false);
  });
});

describe('the icon number', () => {
  it('is the bell’s unread count', async () => {
    const setAppBadge = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { setAppBadge, clearAppBadge: () => Promise.resolve() });

    await start();

    await waitFor(() => expect(setAppBadge).toHaveBeenCalledWith(3));
  });

  it('stays silent when the browser refuses it', async () => {
    const setAppBadge = vi.fn(() => Promise.reject(new Error('not allowed')));
    Object.assign(navigator, { setAppBadge, clearAppBadge: () => Promise.resolve() });

    await start();

    await waitFor(() => expect(setAppBadge).toHaveBeenCalled());
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });
});

describe('a notification clicked while the app is open', () => {
  it('answers the worker and opens the address', async () => {
    const container = Object.assign(new EventTarget(), { startMessages: vi.fn() });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    await start();
    await screen.findByRole('navigation', { name: 'Main' });
    const port = { postMessage: vi.fn() };

    container.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { type: 'helpdock:open', url: '/settings/account/security' },
        ports: [port],
      }),
    );

    expect(port.postMessage).toHaveBeenCalledWith({ type: 'helpdock:opened' });
    expect(await screen.findByRole('button', { name: 'Sign out everywhere' })).toBeInTheDocument();
  });

  it.each([
    [{ type: 'helpdock:open', url: '//evil.example' }],
    [{ type: 'helpdock:open', url: '/\\evil.example' }],
    [{ type: 'helpdock:open', url: 'https://evil.example/tickets' }],
    [{ type: 'other', url: '/tickets' }],
    [null],
  ])('ignores %j', (data) => {
    expect(openAddressOf(data)).toBeNull();
  });
});

describe('registerServiceWorker', () => {
  const target = (secure: boolean, register: () => Promise<unknown>) =>
    ({
      isSecureContext: secure,
      navigator: { serviceWorker: { register } },
    }) as unknown as Window;

  it('registers in a production build on a secure address, and a failure is silent', () => {
    const register = vi.fn(() => Promise.reject(new Error('blocked')));

    registerServiceWorker(true, target(true, register));

    expect(register).toHaveBeenCalledWith('/sw.js');
  });

  it.each([
    ['in development', false, true],
    ['over plain http', true, false],
  ])('does not register %s', (_name, production, secure) => {
    const register = vi.fn(() => Promise.resolve());

    registerServiceWorker(production, target(secure, register));

    expect(register).not.toHaveBeenCalled();
  });
});

describe('the installed app’s shortcuts', () => {
  it.each([
    ['my-open', 'My open'],
    ['unassigned', 'Unassigned'],
  ])('opens the %s view', async (shortcut, heading) => {
    await start({ path: `/tickets?shortcut=${shortcut}` });

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
  });

  it('opens the New ticket dialog', async () => {
    await start({ path: '/tickets?shortcut=new' });

    expect(await screen.findByRole('dialog', { name: 'New ticket' })).toBeInTheDocument();
  });

  it('only opens the list for somebody who may not create tickets', async () => {
    const apis = await signedInMockApis();
    const session = await apis.auth.me();
    if (session === null) throw new Error('expected a session');
    vi.spyOn(apis.auth, 'me').mockResolvedValue({
      ...session,
      user: { ...session.user, role: 'viewer' },
    });

    renderApp(<AppRoutes />, {
      authApi: apis.auth,
      staffApi: apis.staff,
      initialEntries: ['/tickets?shortcut=new'],
    });

    expect(await screen.findByRole('heading', { name: 'My open' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
