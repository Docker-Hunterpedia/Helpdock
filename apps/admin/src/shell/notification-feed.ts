import type { NotificationKind, NotificationView } from '@helpdock/schemas';
import type { StatusName } from '@helpdock/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClock,
  AtSign,
  ChevronsUp,
  CircleAlert,
  Clock,
  type LucideIcon,
  MessageSquare,
  UserPlus,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { useT } from '../app/i18n.js';
import { ticketRoute } from '../app/route-paths.js';
import { currentBrand, useSession } from '../auth/session.tsx';
import { useKeyboard } from '../keyboard/keyboard-provider.tsx';
import { useNotificationsApi } from '../notifications/context.tsx';
import { notificationsKey } from '../notifications/use-notifications.js';
import { useToast } from '../ui/toasts.tsx';

/**
 * What the bell's panel and the phone's Notifications page share (M17-07): how
 * a kind looks, and what opening a row and "Mark all read" do.
 */

type Tone = StatusName | 'primary' | 'neutral';

export const KIND_LOOK: Record<
  NotificationKind,
  { readonly icon: LucideIcon; readonly tone: Tone }
> = {
  sla_breached: { icon: CircleAlert, tone: 'danger' },
  sla_warning: { icon: Clock, tone: 'warning' },
  escalated: { icon: ChevronsUp, tone: 'escalated' },
  mentioned: { icon: AtSign, tone: 'primary' },
  assigned: { icon: UserPlus, tone: 'neutral' },
  replied: { icon: MessageSquare, tone: 'neutral' },
  snooze_ended: { icon: AlarmClock, tone: 'warning' },
};

export interface NotificationActions {
  markAll(): void;
  readonly markingAll: boolean;
  open(item: NotificationView): void;
  /** One line for a bulk edit's assignments reads them all at once (M14-04). */
  openBulk(items: readonly NotificationView[]): void;
}

export function useNotificationActions({
  onOpen,
  state,
}: {
  /** Closes the panel, before the ticket is gone to. */
  readonly onOpen?: (() => void) | undefined;
  /** The history state the ticket is opened with, e.g. where its Back goes. */
  readonly state?: unknown;
} = {}): NotificationActions {
  const t = useT();
  const api = useNotificationsApi();
  const brandId = currentBrand(useSession()).id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const keyboard = useKeyboard();

  const refresh = (): Promise<void> =>
    queryClient.invalidateQueries({ queryKey: notificationsKey(brandId) });

  const markAll = useMutation({
    mutationFn: () => api.markAllRead(brandId),
    onSuccess: refresh,
    onError: () => {
      toast({ tone: 'danger', message: t('admin:notifications.panel.loadFailed') });
    },
  });

  const open = useMutation({
    mutationFn: (item: NotificationView) =>
      item.readAt === null ? api.markRead(brandId, item.id) : Promise.resolve(),
    onSettled: refresh,
  });

  const openBulk = useMutation({
    mutationFn: (items: readonly NotificationView[]) =>
      Promise.all(
        items.filter((item) => item.readAt === null).map((item) => api.markRead(brandId, item.id)),
      ),
    onSettled: refresh,
  });

  return {
    markAll: () => {
      markAll.mutate();
    },
    markingAll: markAll.isPending,
    open: (item) => {
      open.mutate(item);
      onOpen?.();
      void navigate(ticketRoute(item.ticketId), { state });
    },
    openBulk: (items) => {
      openBulk.mutate(items);
      onOpen?.();
      // Where the assigned tickets are all in one place; the newest ticket when
      // the shortcut is not attached (outside the shell).
      if (!keyboard.run('goTo.myOpen') && items[0] !== undefined) {
        void navigate(ticketRoute(items[0].ticketId), { state });
      }
    },
  };
}
