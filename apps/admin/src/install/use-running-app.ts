import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isAuthError } from '../auth/api.js';
import { useSession } from '../auth/session.tsx';
import { useBrowserPush, useNotificationsApi } from '../notifications/context.tsx';
import { readPushSubscriptionId, storePushSubscriptionId } from '../notifications/push-storage.js';
import { useNotificationList } from '../notifications/use-notifications.js';
import { PREFERENCES_KEY } from '../notifications/use-preferences.js';
import { showAppBadge } from './app-badge.js';

/** The icon number is the bell's unread count of the brand on screen. */
export function useAppBadge(): void {
  const unread = useNotificationList('all').data?.unreadCount;

  useEffect(() => {
    if (unread !== undefined) {
      showAppBadge(unread);
    }
  }, [unread]);
}

/**
 * Reports this device to the api when the staff app starts with push on, which
 * refreshes its last-used date and ties it to the session now signed in.
 *
 * A subscription the api does not know as this person's is dropped: it belongs
 * to whoever signed in here before, or the person removed it elsewhere. So is
 * one this browser cannot name any more (storage cleared), so the card does not
 * claim a state it cannot act on.
 */
export function useReportDevice(): void {
  const api = useNotificationsApi();
  const push = useBrowserPush();
  const queryClient = useQueryClient();
  const userId = useSession().user.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `userId` is the trigger: another person signed in.
  useEffect(() => {
    const drop = async (): Promise<void> => {
      await push.unsubscribe();
      storePushSubscriptionId(null);
      await queryClient.invalidateQueries({ queryKey: ['push', 'subscribed'] });
      await queryClient.invalidateQueries({ queryKey: PREFERENCES_KEY });
    };
    const report = async (): Promise<void> => {
      if (!(await push.subscribed())) {
        return;
      }
      const id = readPushSubscriptionId();
      if (id === null) {
        await drop();
        return;
      }
      try {
        await api.seen(id);
      } catch (error) {
        // Any other failure says nothing about whose subscription this is, and
        // nor does a 404 alone: an api mid-upgrade may not have the route yet.
        if (isAuthError(error) && error.status === 404) {
          const { push: known } = await api.preferences();
          if (!known.subscriptions.some((row) => row.id === id)) {
            await drop();
          }
        }
      }
    };

    report().catch(() => undefined);
  }, [api, push, queryClient, userId]);
}
