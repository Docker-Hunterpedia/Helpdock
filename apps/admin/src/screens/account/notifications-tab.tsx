import { Box } from '@mui/material';
import type { ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { useNotificationPreferences } from '../../notifications/use-preferences.js';
import { AlertBanner } from '../../ui/alert-banner.tsx';
import { DevicesCard } from './devices-card.tsx';
import { EmailScheduleCard } from './email-schedule-card.tsx';
import { InstallCard } from './install-card.tsx';
import { PreferencesForm } from './preferences-form.tsx';
import { SoundsCard } from './sounds-card.tsx';

/**
 * The Notifications tab of Your account (artboards `AdminNotifications`,
 * `Admin/Me-InstallApp` and `Admin/Me-Devices`). The install and devices cards
 * come first, side by side from `md`; at `xl` they move to the side column.
 */
export function NotificationsTab(): ReactNode {
  const t = useT();
  const view = useNotificationPreferences();

  if (view.isError) {
    return <AlertBanner tone="danger">{t('me:notifications.loadFailed')}</AlertBanner>;
  }
  if (view.data === undefined) {
    return null;
  }

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 760px) 340px' },
        gap: 8,
        alignItems: 'start',
      }}
    >
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: 'minmax(0, 1fr)',
            md: 'repeat(2, minmax(0, 1fr))',
            xl: 'minmax(0, 1fr)',
          },
          gap: 6,
          alignItems: 'start',
          gridColumn: { xl: 2 },
          gridRow: { xl: 1 },
        }}
      >
        <InstallCard />
        <DevicesCard view={view.data} />
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          minWidth: 0,
          gridColumn: { xl: 1 },
          gridRow: { xl: 1 },
        }}
      >
        <EmailScheduleCard view={view.data} />
        <PreferencesForm view={view.data} />
        <SoundsCard view={view.data} />
      </Box>
    </Box>
  );
}
