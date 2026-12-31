import type { NotificationView, Session } from '@helpdock/schemas';
import { screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_BRANDS } from '../auth/mock-api.js';
import { SessionProvider } from '../auth/session.tsx';
import { MOCK_EMAIL_STATE_STORAGE, MockNotificationsApi } from '../notifications/mock-api.js';
import { MockRealtimeClient } from '../realtime/mock-client.js';
import { RealtimeProvider } from '../realtime/realtime-provider.tsx';
import { renderApp } from '../test/render.tsx';
import { signedInMockApis } from '../test/signed-in.js';
import { MOCK_TICKET_REFUND } from '../tickets/mock-api.js';
import { NotificationBell } from './notification-bell.tsx';

/**
 * The bell and its panel (M3-07). The count is in the bell's name as well as
 * on it; opening a row marks it read and goes to its ticket; a socket frame
 * for this brand refreshes the count.
 */

const BRAND = MOCK_BRANDS[0]?.id ?? '';

const session = async (): Promise<Session> => {
  const found = await (await signedInMockApis()).auth.me();
  if (found === null) {
    throw new Error('the fixture did not produce a session');
  }

  return found;
};

const Where = (): ReactNode => <output data-testid="where">ticket</output>;

const renderBell = async ({
  api = new MockNotificationsApi(),
  client = new MockRealtimeClient(),
} = {}) => {
  const rendered = renderApp(
    <SessionProvider session={await session()}>
      <RealtimeProvider client={client}>
        <Routes>
          <Route path="/tickets/:ticketId" element={<Where />} />
          <Route path="*" element={<NotificationBell />} />
        </Routes>
      </RealtimeProvider>
    </SessionProvider>,
    { notificationsApi: api, initialEntries: ['/tickets'] },
  );

  return { ...rendered, api, client };
};

const bell = (unread: number) =>
  screen.findByRole('button', {
    name: unread === 0 ? 'Notifications' : `Notifications, ${String(unread)} unread`,
  });

afterEach(() => {
  window.localStorage.clear();
});

describe('NotificationBell', () => {
  // The panel groups by day: minutes before a real midnight would be yesterday's.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says how many are unread, in its name as well as on it', async () => {
    await renderBell();

    expect(await bell(3)).toHaveTextContent('3');
  });

  it('opens the panel with the rows grouped by day, and marks them all read', async () => {
    const { user } = await renderBell();
    await user.click(await bell(3));

    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    const list = within(panel).getByRole('list', { name: 'Notifications' });
    expect(within(list).getByText('SLA breach · first response')).toBeInTheDocument();
    expect(within(list).getByText('Omar Nasser mentioned you')).toBeInTheDocument();
    expect(within(list).getByText('Today')).toBeInTheDocument();
    expect(within(list).getAllByText('Unread')).toHaveLength(3);

    await user.click(within(panel).getByRole('button', { name: 'Mark all read' }));

    await waitFor(() => expect(within(list).queryAllByText('Unread')).toHaveLength(0));
    within(panel).getByRole('button', { name: 'All' }).focus();
    await user.keyboard('{Escape}');
    expect(await bell(0)).toBeInTheDocument();
  });

  it('heads the panel with why email is stopped, and resumes from there (M14-11)', async () => {
    window.localStorage.setItem(
      MOCK_EMAIL_STATE_STORAGE,
      JSON.stringify({ pausedUntil: new Date(Date.now() + 3_600_000).toISOString() }),
    );
    const { user, api } = await renderBell();
    await user.click(await bell(3));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });

    expect(await within(panel).findByRole('status')).toHaveTextContent(
      // An hour from now is tomorrow's date during the last hour of the day, and then the line names the day.
      /^Paused until (\w{3} \d{1,2} \w{3}, )?\d\d:\d\d/,
    );
    await user.click(within(panel).getByRole('button', { name: 'Resume now' }));

    await waitFor(() => expect(within(panel).queryByRole('status')).toBeNull());
    expect((await api.preferences()).emailDelivery.pausedUntil).toBeNull();
  });

  it('shows no line while email is flowing, and none for an install without outgoing email', async () => {
    window.localStorage.setItem(MOCK_EMAIL_STATE_STORAGE, JSON.stringify({ smtp: false }));
    const { user } = await renderBell();
    await user.click(await bell(3));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    await within(panel).findByRole('list', { name: 'Notifications' });

    expect(within(panel).queryByRole('status')).toBeNull();
  });

  it('filters to the unread, and says so when there are none', async () => {
    const { user, api } = await renderBell();
    await api.markAllRead(BRAND);
    await user.click(await bell(3));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });

    await user.click(within(panel).getByRole('button', { name: 'Unread' }));

    expect(await within(panel).findByText('Nothing unread.')).toBeInTheDocument();
  });

  it('opens the ticket a row is about, and marks it read', async () => {
    const { user, api } = await renderBell();
    await user.click(await bell(3));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });

    await user.click(within(panel).getByText('SLA breach · first response'));

    expect(await screen.findByTestId('where')).toBeInTheDocument();
    const after = await api.list(BRAND, 'all');
    expect(after.items.find((item) => item.ticketId === MOCK_TICKET_REFUND)?.readAt).not.toBeNull();
  });

  it('shows that nothing has happened in the last 30 days', async () => {
    const { user } = await renderBell({ api: new MockNotificationsApi({ items: [] }) });
    await user.click(await bell(0));

    expect(
      await screen.findByRole('heading', { name: 'You are all caught up' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Notification settings' })[0]).toHaveAttribute(
      'href',
      '/settings/account/notifications',
    );
  });

  it('re-reads the count when the socket says there is something new for this brand', async () => {
    const api = new MockNotificationsApi({ items: [] });
    const { client } = await renderBell({ api });
    await bell(0);

    const [fresh] = (await new MockNotificationsApi().list(BRAND, 'unread')).items;
    if (fresh === undefined) {
      throw new Error('the fixture has an unread row');
    }
    const withOne = new MockNotificationsApi({ items: [fresh] });
    api.list = (brandId, filter) => withOne.list(brandId, filter);

    client.emitNotificationCreated({ brandId: 'another-brand', notificationId: fresh.id });
    client.emitNotificationCreated({ brandId: BRAND, notificationId: fresh.id });

    expect(await bell(1)).toBeInTheDocument();
  });

  it('says the list could not be loaded', async () => {
    const api = new MockNotificationsApi();
    api.list = () => Promise.reject(new Error('down'));
    const { user } = await renderBell({ api });
    await user.click(await bell(0));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Notifications could not be loaded. Try again in a moment.',
    );
  });

  describe('a bulk edit’s assignments (M14-04)', () => {
    const OPERATION = '0192c3f0-1a2b-7c3d-8e4f-0000000b0001';
    const assigned = (
      n: number,
      operation: string | null = OPERATION,
      total = 4,
    ): NotificationView => ({
      id: `0192c3f0-1a2b-7c3d-8e4f-0000000a10${String(n).padStart(2, '0')}`,
      kind: 'assigned',
      ticketId: `0192c3f0-1a2b-7c3d-8e4f-0000000010${String(n).padStart(2, '0')}`,
      ticketReference: `HD-10${String(n).padStart(2, '0')}`,
      subject: `Subject ${String(n)}`,
      departmentName: 'Billing',
      departmentNameAr: 'الفوترة',
      actorName: 'Omar Nasser',
      excerpt: null,
      messageChannel: null,
      bulkOperationId: operation,
      bulkOperationCount: operation === null ? 0 : total,
      detail: { assignedBy: 'person' },
      createdAt: new Date(Date.now() - n * 60_000).toISOString(),
      readAt: null,
    });

    it('is one line, and opening it reads every row of the operation', async () => {
      const api = new MockNotificationsApi({
        items: [assigned(1), assigned(2), assigned(3), assigned(4)],
      });
      const { user } = await renderBell({ api });
      await user.click(await bell(4));

      const panel = await screen.findByRole('dialog', { name: 'Notifications' });
      const list = within(panel).getByRole('list', { name: 'Notifications' });
      expect(within(list).getAllByRole('link')).toHaveLength(1);
      expect(within(list).getByText('Omar Nasser assigned you 4 tickets')).toBeInTheDocument();
      expect(within(list).getByText('HD-1001, HD-1002, HD-1003 and 1 more')).toBeInTheDocument();

      await user.click(within(list).getByRole('link'));

      await waitFor(async () => expect((await api.list(BRAND, 'unread')).unreadCount).toBe(0));
    });

    it('says the operation’s total when the panel shows only some of its rows', async () => {
      const api = new MockNotificationsApi({
        items: [assigned(1, OPERATION, 12), assigned(2, OPERATION, 12)],
      });
      const { user } = await renderBell({ api });
      await user.click(await bell(2));

      const list = within(await screen.findByRole('dialog', { name: 'Notifications' })).getByRole(
        'list',
        { name: 'Notifications' },
      );
      expect(within(list).getByText('Omar Nasser assigned you 12 tickets')).toBeInTheDocument();
      expect(within(list).getByText('HD-1001, HD-1002 and 10 more')).toBeInTheDocument();
    });

    it('leaves a lone assignment as its own row', async () => {
      const api = new MockNotificationsApi({ items: [assigned(1), assigned(2, null)] });
      const { user } = await renderBell({ api });
      await user.click(await bell(2));

      const list = within(await screen.findByRole('dialog', { name: 'Notifications' })).getByRole(
        'list',
        { name: 'Notifications' },
      );
      expect(within(list).getAllByRole('link')).toHaveLength(2);
    });
  });
});
