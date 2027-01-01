import type { NotificationPreferencesView, PushSubscriptionView } from '@helpdock/schemas';
import { Box, Button, Link, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Monitor, Smartphone } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { ROUTES } from '../../app/route-paths.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { currentBrand, useSession } from '../../auth/session.tsx';
import { useInstall } from '../../install/context.tsx';
import { systemName } from '../../install/platform.js';
import { PushDeniedError, type PushPermission } from '../../notifications/browser-push.js';
import { useBrowserPush, useNotificationsApi } from '../../notifications/context.tsx';
import {
  readPushSubscriptionId,
  storePushSubscriptionId,
} from '../../notifications/push-storage.js';
import { PREFERENCES_KEY } from '../../notifications/use-preferences.js';
import { ConfirmDialog } from '../../ui/confirm-dialog.tsx';
import { useToast } from '../../ui/toasts.tsx';
import { lastUsedOf, shortDate } from './device-dates.js';
import { CardNotice, SideCard, StatusLine } from './side-card.tsx';

/**
 * "Notifications on your devices" (`Admin/Me-Devices`): this browser first,
 * with its switch, then every other place the person turned notifications on.
 */
export function DevicesCard({ view }: { readonly view: NotificationPreferencesView }): ReactNode {
  const t = useT();
  const push = useBrowserPush();
  const [storedId, setStoredId] = useState<string | null>(readPushSubscriptionId);
  const subscribed = useQuery({
    queryKey: ['push', 'subscribed'],
    queryFn: () => push.subscribed(),
  });
  const mine = view.push.subscriptions.find((row) => row.id === storedId);
  const current = subscribed.data === true ? mine : undefined;
  // While the browser has not answered, its own row is not yet "another device".
  const others = view.push.subscriptions.filter(
    (row) => row.id !== storedId || subscribed.data === false,
  );

  return (
    <SideCard icon={Bell} title={t('me:notifications.devices.heading')}>
      {view.push.configured ? (
        <>
          <GroupLabel>{t('me:notifications.devices.thisDevice')}</GroupLabel>
          <ThisDevice
            publicKey={view.push.publicKey ?? ''}
            current={current}
            onStored={setStoredId}
          />
          <OtherDevices devices={others} />
        </>
      ) : (
        <CardNotice tone="neutral" heading={t('me:notifications.devices.notSetUpHeading')}>
          {t('me:notifications.devices.notSetUpBody')}
        </CardNotice>
      )}
    </SideCard>
  );
}

function GroupLabel({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <Typography
      variant="caption"
      component="h3"
      sx={{ fontWeight: 500, color: 'text.secondary' }}
    >
      {children}
    </Typography>
  );
}

const useRefreshDevices = (): (() => Promise<void>) => {
  const queryClient = useQueryClient();

  return async () => {
    await queryClient.invalidateQueries({ queryKey: PREFERENCES_KEY });
    await queryClient.invalidateQueries({ queryKey: ['push', 'subscribed'] });
  };
};

function ThisDevice({
  publicKey,
  current,
  onStored,
}: {
  readonly publicKey: string;
  readonly current: PushSubscriptionView | undefined;
  readonly onStored: (id: string | null) => void;
}): ReactNode {
  const t = useT();
  const api = useNotificationsApi();
  const push = useBrowserPush();
  const toast = useToast();
  const refresh = useRefreshDevices();
  const { locale } = usePreferences();
  const { status, system } = useInstall();
  const brandId = currentBrand(useSession()).id;
  const [permission, setPermission] = useState<PushPermission>(() => push.permission());
  const { browser, os } = push.device();

  const turnOn = useMutation({
    mutationFn: async () =>
      api.subscribe(await push.subscribe(publicKey, { installed: status === 'installed' })),
    onSuccess: async (saved) => {
      storePushSubscriptionId(saved.id);
      onStored(saved.id);
      setPermission(push.permission());
      await refresh();
      toast({ tone: 'success', message: t('me:notifications.devices.turnedOn') });
    },
    onError: (error) => {
      setPermission(push.permission());
      if (!(error instanceof PushDeniedError)) {
        toast({ tone: 'danger', message: t('me:notifications.devices.failed') });
      }
    },
  });

  const turnOff = useMutation({
    mutationFn: async (id: string) => {
      await api.unsubscribe(id);
      await push.unsubscribe();
    },
    onSuccess: async () => {
      storePushSubscriptionId(null);
      onStored(null);
      await refresh();
      toast({ tone: 'success', message: t('me:notifications.devices.turnedOff') });
    },
    onError: () => {
      toast({ tone: 'danger', message: t('me:notifications.failed') });
    },
  });

  const sendTest = useMutation({
    mutationFn: (subscriptionId: string) => api.testPush(brandId, subscriptionId),
    onSuccess: () => {
      toast({ tone: 'success', message: t('me:notifications.devices.testSent') });
    },
    onError: () => {
      toast({ tone: 'danger', message: t('me:notifications.failed') });
    },
  });

  // An iPhone or iPad browser tab has no push at all until Helpdock is on the Home Screen.
  if (status === 'ios') {
    return (
      <CardNotice
        tone="neutral"
        heading={t('me:notifications.devices.iosHeading', { browser, device: systemName(system) })}
      >
        {t('me:notifications.devices.iosBody')}
      </CardNotice>
    );
  }
  if (permission === 'denied') {
    return (
      <CardNotice tone="warning" heading={t('me:notifications.devices.blockedHeading')}>
        {t('me:notifications.devices.blockedBody', { host: window.location.host })}
      </CardNotice>
    );
  }
  if (permission === 'unsupported') {
    return (
      <CardNotice tone="neutral" heading={t('me:notifications.devices.unsupportedHeading')}>
        {t('me:notifications.devices.unsupportedBody')}
      </CardNotice>
    );
  }

  if (current === undefined) {
    return (
      <>
        <StatusLine
          on={false}
          label={t('me:notifications.devices.off')}
          detail={t('me:notifications.devices.device', { browser, os })}
        />
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('me:notifications.devices.askOnce')}
        </Typography>
        <Button
          variant="contained"
          disabled={turnOn.isPending}
          onClick={() => {
            turnOn.mutate();
          }}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t('me:notifications.devices.turnOn')}
        </Button>
      </>
    );
  }

  return (
    <>
      <StatusLine
        on
        label={t('me:notifications.devices.on')}
        detail={t('me:notifications.devices.since', {
          date: shortDate(current.createdAt, locale),
        })}
      />
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        <Button
          size="small"
          variant="outlined"
          color="secondary"
          disabled={sendTest.isPending}
          onClick={() => {
            sendTest.mutate(current.id);
          }}
        >
          {t('me:notifications.devices.test')}
        </Button>
        <Button
          size="small"
          variant="text"
          color="secondary"
          disabled={turnOff.isPending}
          onClick={() => {
            turnOff.mutate(current.id);
          }}
        >
          {t('me:notifications.devices.turnOff')}
        </Button>
      </Box>
    </>
  );
}

/** A phone or tablet by the name the device gave itself; anything else is a screen on a desk. */
const HANDHELD = /iPhone|iPad|Android/;

function OtherDevices({
  devices,
}: {
  readonly devices: readonly PushSubscriptionView[];
}): ReactNode {
  const t = useT();
  const api = useNotificationsApi();
  const toast = useToast();
  const refresh = useRefreshDevices();
  const tokens = useSemanticTokens();
  const { locale } = usePreferences();
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.unsubscribe(id),
    onSuccess: async () => {
      setRemoving(null);
      await refresh();
      toast({ tone: 'success', message: t('me:notifications.devices.removed') });
    },
    onError: () => {
      setRemoving(null);
      toast({ tone: 'danger', message: t('me:notifications.failed') });
    },
  });

  const nameOf = (device: PushSubscriptionView): string =>
    device.installed
      ? t('me:notifications.devices.app', { system: device.label })
      : device.label;

  const usedOf = (device: PushSubscriptionView): string => {
    const used = lastUsedOf(device.lastUsedAt);

    return used === 'today'
      ? t('me:notifications.devices.usedToday')
      : used === 'yesterday'
        ? t('me:notifications.devices.usedYesterday')
        : t('me:notifications.devices.lastUsed', {
            date: shortDate(device.lastUsedAt, locale),
          });
  };

  // Split on a mark the sentence cannot contain, so the link sits where each language puts it.
  const [beforeLink, afterLink] = t('me:notifications.devices.lost', {
    security: '\u0000',
  }).split('\u0000');

  return (
    <>
      {devices.length === 0 ? null : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <GroupLabel>{t('me:notifications.devices.others')}</GroupLabel>
          <Box component="ul" sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {devices.map((device) => {
              const Icon = HANDHELD.test(device.label) ? Smartphone : Monitor;
              const name = nameOf(device);

              return (
                <Box
                  component="li"
                  key={device.id}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2.5,
                    minHeight: 52,
                    borderBlockStart: `1px solid ${tokens['border.default']}`,
                  }}
                >
                  <Box component="span" sx={{ display: 'inline-flex', color: 'text.secondary' }}>
                    <Icon size={16} aria-hidden="true" />
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      <bdi>{name}</bdi>
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                      {usedOf(device)}
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    variant="text"
                    color="secondary"
                    aria-label={t('me:notifications.devices.removeNamed', { device: name })}
                    onClick={() => {
                      setRemoving({ id: device.id, name });
                    }}
                  >
                    {t('me:notifications.devices.remove')}
                  </Button>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('me:notifications.devices.removeTitle')}
        body={t('me:notifications.devices.removeBody', { device: removing?.name ?? '' })}
        confirmLabel={t('me:notifications.devices.remove')}
        destructive
        busy={remove.isPending}
        onConfirm={() => {
          if (removing !== null) {
            remove.mutate(removing.id);
          }
        }}
        onClose={() => {
          setRemoving(null);
        }}
      >
        <CardNotice tone="neutral">
          {beforeLink}
          <Link component={RouterLink} to={ROUTES.security}>
            {t('me:notifications.devices.security')}
          </Link>
          {afterLink}
        </CardNotice>
      </ConfirmDialog>
    </>
  );
}
