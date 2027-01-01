import type { NotificationView } from '@helpdock/schemas';
import {
  Box,
  Button,
  IconButton,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { Bell, Settings } from 'lucide-react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useT } from '../app/i18n.js';
import { ROUTES, ticketRoute } from '../app/route-paths.js';
import { useSemanticTokens } from '../app/tokens.js';
import { EmailStatusLines } from '../notifications/email-status-line.tsx';
import {
  bulkLine,
  bulkTitle,
  foldBulk,
  groupByDay,
  notificationLine,
  notificationTitle,
  timeAgo,
} from '../notifications/format.js';
import { useNotificationList } from '../notifications/use-notifications.js';
import { useNotificationPreferences } from '../notifications/use-preferences.js';
import { useMinuteClock } from '../screens/tickets/meta/use-minute-clock.js';
import { visuallyHidden } from '../ui/visually-hidden.js';
import {
  KIND_LOOK,
  type NotificationActions,
  useNotificationActions,
} from './notification-feed.js';
import { usePageTitle } from './page-title.js';
import { PHONE_ICON_BUTTON, PhoneHeader } from './phone-header.tsx';
import { PhoneSectionHeading } from './phone-row.tsx';

/** The bell's list as a page (`Admin/Mobile-Tabs`, M17-07). */
export function NotificationsPage(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const list = useNotificationList(filter);
  const unread = list.data?.unreadCount ?? 0;
  const preferences = useNotificationPreferences();
  const actions = useNotificationActions({ state: { returnTo: ROUTES.notifications } });
  const title = t('admin:notifications.panel.title');
  usePageTitle(title);

  return (
    <Box sx={{ maxInlineSize: 640, marginInline: 'auto', backgroundColor: tokens['bg.surface'] }}>
      <PhoneHeader
        title={title}
        actions={
          <IconButton
            component={Link}
            to={ROUTES.meNotifications}
            aria-label={t('admin:notifications.panel.settings')}
            sx={PHONE_ICON_BUTTON}
          >
            <Settings size={20} aria-hidden="true" />
          </IconButton>
        }
      />
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 2,
          paddingBlock: 2,
          paddingInlineStart: 4,
          paddingInlineEnd: 1,
          borderBlockEnd: `1px solid ${tokens['bg.muted']}`,
        }}
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          value={filter}
          aria-label={t('admin:notifications.panel.show')}
          onChange={(_event, next: 'all' | 'unread' | null) => {
            if (next !== null) {
              setFilter(next);
            }
          }}
          sx={{ '& .MuiToggleButton-root': { minHeight: 44, minWidth: 44 } }}
        >
          <ToggleButton value="all">{t('admin:notifications.panel.all')}</ToggleButton>
          <ToggleButton value="unread">
            {unread === 0
              ? t('admin:notifications.panel.unreadFilter')
              : t('admin:phone.notifications.unreadCount', { count: unread })}
          </ToggleButton>
        </ToggleButtonGroup>
        <Button
          variant="text"
          color="inherit"
          disabled={unread === 0 || actions.markingAll}
          onClick={actions.markAll}
          sx={{ minHeight: 44 }}
        >
          {t('admin:notifications.panel.markAllRead')}
        </Button>
      </Box>

      {preferences.data === undefined ? null : (
        <Box sx={{ paddingInline: 4, '&:not(:empty)': { paddingBlockStart: 2 } }}>
          <EmailStatusLines view={preferences.data} only="first" />
        </Box>
      )}

      {list.isError ? (
        <Typography variant="body2" role="alert" sx={{ padding: 4, color: 'text.secondary' }}>
          {t('admin:notifications.panel.loadFailed')}
        </Typography>
      ) : list.data === undefined ? null : list.data.items.length === 0 ? (
        <Empty unreadOnly={filter === 'unread'} />
      ) : (
        <Rows items={list.data.items} actions={actions} />
      )}

      <Typography
        variant="caption"
        component="p"
        sx={{ margin: 0, padding: 4, color: 'text.secondary' }}
      >
        {t('admin:notifications.panel.window')}
      </Typography>
    </Box>
  );
}

function Empty({ unreadOnly }: { readonly unreadOnly: boolean }): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();

  if (unreadOnly) {
    return (
      <Typography variant="body2" sx={{ padding: 4, color: 'text.secondary' }}>
        {t('admin:notifications.panel.emptyUnread')}
      </Typography>
    );
  }

  return (
    <Box
      sx={{
        paddingBlock: 8,
        paddingInline: 6,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
        textAlign: 'center',
      }}
    >
      <Bell size={24} aria-hidden="true" color={tokens['text.disabled']} />
      <Typography variant="h3" component="h2">
        {t('admin:notifications.panel.emptyHeading')}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t('admin:notifications.panel.emptyBody')}
      </Typography>
    </Box>
  );
}

function Rows({
  items,
  actions,
}: {
  readonly items: readonly NotificationView[];
  readonly actions: NotificationActions;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const now = useMinuteClock(true);

  return groupByDay(items, now).map(({ group, items: rows }) => (
    <Box key={group} component="section">
      <PhoneSectionHeading>{t(`admin:notifications.panel.${group}`)}</PhoneSectionHeading>
      <Box component="ul" sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {foldBulk(rows).map((entry) => {
          const members = entry.type === 'item' ? [entry.item] : entry.items;
          const item = members[0] as NotificationView;
          const Icon = KIND_LOOK[item.kind].icon;
          const unread = members.some((member) => member.readAt === null);

          return (
            <Box component="li" key={entry.type === 'item' ? item.id : `bulk-${entry.operationId}`}>
              <Box
                component="a"
                href={ticketRoute(item.ticketId)}
                onClick={(event: MouseEvent) => {
                  event.preventDefault();
                  if (entry.type === 'item') {
                    actions.open(item);
                  } else {
                    actions.openBulk(entry.items);
                  }
                }}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 3,
                  minHeight: 68,
                  boxSizing: 'border-box',
                  paddingBlock: 2.5,
                  paddingInline: 4,
                  borderBlockEnd: `1px solid ${tokens['bg.muted']}`,
                  color: tokens['text.primary'],
                  textDecoration: 'none',
                  backgroundColor: unread ? tokens['action.primary.tint'] : 'transparent',
                  '&:focus-visible': {
                    outline: `2px solid ${tokens['border.focus']}`,
                    outlineOffset: -2,
                  },
                }}
              >
                <Icon
                  size={16}
                  aria-hidden="true"
                  color={unread ? tokens['text.link'] : tokens['text.secondary']}
                  style={{ flexShrink: 0 }}
                />
                <Box
                  component="span"
                  sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}
                >
                  <Typography
                    component="span"
                    variant="body2"
                    sx={{ fontWeight: unread ? 600 : 500 }}
                  >
                    {entry.type === 'item' ? notificationTitle(t, item) : bulkTitle(t, entry.items)}
                  </Typography>
                  <Typography
                    component="span"
                    variant="caption"
                    noWrap
                    sx={{ color: 'text.secondary' }}
                  >
                    {entry.type === 'item' ? (
                      <>
                        <bdi dir="ltr">{item.ticketReference}</bdi>{' '}
                        <bdi>{notificationLine(t, item)}</bdi>
                      </>
                    ) : (
                      <bdi>{bulkLine(t, entry.items)}</bdi>
                    )}
                  </Typography>
                </Box>
                <Box
                  component="span"
                  sx={{
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: 1.5,
                  }}
                >
                  <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>
                    {timeAgo(t, item.createdAt, now)}
                  </Typography>
                  {unread ? (
                    <Box
                      component="span"
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '999px',
                        backgroundColor: tokens['action.primary'],
                      }}
                    >
                      <Box component="span" sx={visuallyHidden}>
                        {t('admin:notifications.panel.unreadDot')}
                      </Box>
                    </Box>
                  ) : null}
                </Box>
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  ));
}
