import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../app/routes.tsx';
import { renderApp } from '../test/render.tsx';
import { signedInMockApis } from '../test/signed-in.js';
import { MOCK_TICKET_REFUND } from '../tickets/mock-api.js';

/**
 * The frame below 600 px (M17-07): what the bottom bar, You, Search and the
 * larger-screen page hold for whom. Sizes, history in a real browser and axe
 * are `e2e/phone-frame.spec.ts`.
 */

/** A phone: every `max-width` query answers yes and every `min-width` one no. */
const phoneViewport = (): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
};

const renderAt = async (path: string, { role }: { role?: 'agent' } = {}) => {
  const apis = await signedInMockApis();
  if (role !== undefined) {
    const session = await apis.auth.me();
    vi.spyOn(apis.auth, 'me').mockResolvedValue(
      session === null
        ? null
        : { ...session, user: { ...session.user, role, installAdmin: false } },
    );
  }
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    contactsApi: apis.contacts,
    ticketingApi: apis.ticketing,
    ticketsApi: apis.tickets,
    initialEntries: [path],
  });
  await screen.findByRole('navigation', { name: 'Main' });

  return rendered;
};

const bar = () => screen.getByRole('navigation', { name: 'Main' });

beforeEach(phoneViewport);
afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the bottom bar', () => {
  it('has four destinations, says the unread count and marks the current one', async () => {
    await renderAt('/you');

    const notifications = await within(bar()).findByRole('link', {
      name: /^Notifications, \d+ unread$/,
    });
    expect(notifications).toHaveAttribute('href', '/notifications');
    expect(within(bar()).getAllByRole('link')).toHaveLength(4);
    expect(within(bar()).getByRole('link', { name: 'You' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.queryByRole('button', { name: 'Open navigation' })).toBeNull();
  });

  it('is gone while a ticket is open', async () => {
    const apis = await signedInMockApis();
    renderApp(<AppRoutes />, {
      authApi: apis.auth,
      staffApi: apis.staff,
      ticketsApi: apis.tickets,
      initialEntries: [`/tickets/${MOCK_TICKET_REFUND}`],
    });

    expect(await screen.findAllByText(/Refund for order 42/)).not.toHaveLength(0);
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });
});

describe('You', () => {
  it('offers an Agent no Reports and no Settings beyond their own', async () => {
    await renderAt('/you', { role: 'agent' });

    expect(screen.getByRole('link', { name: 'Contacts' })).toHaveAttribute('href', '/contacts');
    expect(screen.getByRole('link', { name: 'Accounts' })).toHaveAttribute(
      'href',
      '/contacts/accounts',
    );
    expect(screen.queryByRole('link', { name: /^Reports/ })).toBeNull();
    // Macros is the one Settings page outside their account an Agent has.
    expect(screen.getByRole('link', { name: /^Settings/ })).toHaveAttribute(
      'href',
      '/settings/inbox/macros',
    );
  });

  it('sets presence to away with the switch', async () => {
    const { user } = await renderAt('/you');
    const presence = screen.getByRole('switch', { name: 'Online' });
    await waitFor(() => expect(presence).toBeChecked());
    expect(presence.querySelector('[data-status="online"]')).toBeInTheDocument();

    await user.click(presence);

    await waitFor(() => expect(presence).not.toBeChecked());
    expect(presence.querySelector('[data-status="away"]')).toBeInTheDocument();
    expect(presence).toHaveAccessibleDescription(/You are away/);
  });

  it('switches brand from a sheet that closes on the choice', async () => {
    const { user } = await renderAt('/you');

    await user.click(screen.getByRole('button', { name: /Switch brand/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Switch brand' });
    await user.click(within(sheet).getByRole('button', { name: 'Helpdock EU' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /Switch brand/ })).toHaveTextContent('Helpdock EU');
  });

  it('turns the app to Arabic', async () => {
    const { user } = await renderAt('/you');

    await user.click(screen.getByRole('button', { name: 'Switch to العربية' }));

    await waitFor(() => expect(document.documentElement).toHaveAttribute('dir', 'rtl'));
    expect(screen.getByRole('heading', { level: 1, name: 'أنت' })).toBeInTheDocument();
  });
});

describe('the areas made for a computer', () => {
  it('asks for a larger screen, then opens them all once told to, with the tree to move by', async () => {
    const { user } = await renderAt('/reports');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Open this on a larger screen' }),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Open it here anyway' }));

    expect(screen.queryByRole('heading', { name: 'Open this on a larger screen' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const tree = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(tree).getByRole('link', { name: 'Settings' }));
    await user.click(await within(tree).findByRole('button', { name: 'Brand' }));
    await user.click(within(tree).getByRole('link', { name: 'General' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Open this on a larger screen' })).toBeNull();
  });

  it('does not ask on your own account, and gives it a header with Back', async () => {
    await renderAt('/settings/account/profile');

    expect(screen.queryByRole('heading', { name: 'Open this on a larger screen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    // The page's own h1 stays for assistive technology.
    expect(await screen.findByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
  });
});

describe('/ on a phone', () => {
  it('goes to the Search page and puts the caret in its field', async () => {
    await renderAt('/contacts');

    fireEvent.keyDown(document.body, { key: '/' });

    await waitFor(() => {
      expect(screen.getByRole('searchbox', { name: 'Tickets, contacts, articles' })).toHaveFocus();
    });
  });
});
