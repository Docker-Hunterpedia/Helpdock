import { Box } from '@mui/material';
import { Bell, Inbox, type LucideIcon, Search, User } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useT } from '../app/i18n.js';
import { ROUTES } from '../app/route-paths.js';
import { useSemanticTokens } from '../app/tokens.js';
import { useNotificationList } from '../notifications/use-notifications.js';
import { CountBadge } from './count-badge.tsx';
import { type BottomTab, bottomTabAt } from './phone-areas.js';

export const BOTTOM_NAV_HEIGHT = 56;

/** DESIGN §6.5 BottomNav: the four destinations of the phone layout. */
export function BottomNav(): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const { pathname } = useLocation();
  const unread = useNotificationList('all').data?.unreadCount ?? 0;
  const current = bottomTabAt(pathname);

  const items: readonly {
    readonly tab: BottomTab;
    readonly to: string;
    readonly icon: LucideIcon;
    readonly label: string;
    readonly name?: string | undefined;
  }[] = [
    { tab: 'tickets', to: ROUTES.tickets, icon: Inbox, label: t('admin:nav.tickets') },
    { tab: 'search', to: ROUTES.search, icon: Search, label: t('admin:phone.nav.search') },
    {
      tab: 'notifications',
      to: ROUTES.notifications,
      icon: Bell,
      label: t('admin:notifications.bell.label'),
      name: unread === 0 ? undefined : t('admin:notifications.bell.labelUnread', { count: unread }),
    },
    { tab: 'you', to: ROUTES.you, icon: User, label: t('admin:phone.nav.you') },
  ];

  return (
    <Box
      component="nav"
      aria-label={t('admin:nav.label')}
      sx={{
        position: 'sticky',
        insetBlockEnd: 0,
        zIndex: 'appBar',
        flexShrink: 0,
        display: 'flex',
        paddingBlockEnd: 'env(safe-area-inset-bottom, 0px)',
        borderBlockStart: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      {items.map(({ tab, to, icon: Icon, label, name }) => {
        const active = tab === current;
        return (
          <Box
            key={tab}
            component={Link}
            to={to}
            aria-label={name}
            aria-current={active ? (pathname === to ? 'page' : 'true') : undefined}
            sx={{
              flex: '1 1 0',
              minWidth: 0,
              height: BOTTOM_NAV_HEIGHT,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2px',
              borderBlockStart: `2px solid ${active ? tokens['action.primary'] : 'transparent'}`,
              color: active ? tokens['action.primary'] : tokens['text.secondary'],
              fontSize: 12,
              lineHeight: '16px',
              fontWeight: 500,
              textDecoration: 'none',
              // Forced colours paint a transparent border, which would mark every tab.
              '@media (forced-colors: active)': {
                borderBlockStartColor: active ? 'Highlight' : 'Canvas',
              },
              '&:focus-visible': {
                outline: `2px solid ${tokens['border.focus']}`,
                outlineOffset: -2,
              },
            }}
          >
            <Box component="span" sx={{ position: 'relative', display: 'inline-flex' }}>
              <Icon size={20} aria-hidden="true" />
              {tab === 'notifications' && unread > 0 ? (
                <CountBadge count={unread} offset={-8} />
              ) : null}
            </Box>
            <Box
              component="span"
              sx={{ maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap' }}
            >
              {label}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
