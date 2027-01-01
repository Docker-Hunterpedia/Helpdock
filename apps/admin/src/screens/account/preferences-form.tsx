import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KINDS,
  type NotificationChannel,
  type NotificationKind,
  type NotificationPreferences,
  type NotificationPreferencesView,
} from '@helpdock/schemas';
import {
  Box,
  Button,
  Checkbox,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { useSession } from '../../auth/session.tsx';
import { useNotificationsApi } from '../../notifications/context.tsx';
import { PREFERENCES_KEY } from '../../notifications/use-preferences.js';
import { useToast } from '../../ui/toasts.tsx';

/**
 * The matrix of Your account › Notifications (M3-07): which events reach this
 * person through which channel. Nothing is saved until Save, and Discard puts
 * the saved state back. The devices column is disabled while the install has no
 * VAPID keys, and the DevicesCard says why (ADR 0002).
 */

/** The kinds that may cut a Right away wait (DOMAIN-RULES §20). */
const URGENT_KINDS: ReadonlySet<NotificationKind> = new Set([
  'mentioned',
  'sla_breached',
  'escalated',
]);

export function PreferencesForm({
  view,
}: {
  readonly view: NotificationPreferencesView;
}): ReactNode {
  const t = useT();
  const api = useNotificationsApi();
  const tokens = useSemanticTokens();
  const toast = useToast();
  const queryClient = useQueryClient();
  const session = useSession();
  const [draft, setDraft] = useState<NotificationPreferences | null>(null);
  const shown = draft ?? view.preferences;
  const firstName = session.user.name.trim().split(/\s+/)[0] ?? session.user.name;

  const save = useMutation({
    mutationFn: (preferences: NotificationPreferences) => api.updatePreferences(preferences),
    onSuccess: (saved) => {
      queryClient.setQueryData(PREFERENCES_KEY, saved);
      setDraft(null);
      toast({ tone: 'success', message: t('me:notifications.saved') });
    },
    onError: () => {
      toast({ tone: 'danger', message: t('me:notifications.failed') });
    },
  });

  const toggle = (kind: NotificationKind, channel: NotificationChannel, on: boolean): void => {
    setDraft({ ...shown, [kind]: { ...shown[kind], [channel]: on } });
  };

  return (
    <Box
      component="section"
      aria-labelledby="notification-preferences-heading"
      sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Typography
          id="notification-preferences-heading"
          component="h2"
          sx={{ fontSize: 16, lineHeight: '24px', fontWeight: 600 }}
        >
          {t('me:notifications.heading')}
        </Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('me:notifications.caption', {
            email: view.email,
            language: t(`common:language.${view.locale}`),
          })}
        </Typography>
      </Box>

      <Paper
        component="form"
        elevation={0}
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(shown);
        }}
        sx={{
          borderRadius: '10px',
          border: `1px solid ${tokens['border.default']}`,
          backgroundColor: tokens['bg.surface'],
          overflow: 'hidden',
        }}
      >
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell scope="col">{t('me:notifications.event')}</TableCell>
              {NOTIFICATION_CHANNELS.map((channel) => (
                <TableCell key={channel} scope="col" align="center" sx={{ width: 110 }}>
                  {t(`me:notifications.channels.${channel}`)}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {NOTIFICATION_KINDS.map((kind) => {
              const label = t(`me:notifications.kinds.${kind}.label`);

              return (
                <TableRow key={kind}>
                  <TableCell component="th" scope="row" sx={{ paddingBlock: 3 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {label}
                      {URGENT_KINDS.has(kind) ? (
                        <Typography
                          component="span"
                          variant="caption"
                          sx={{ marginInlineStart: 2, color: tokens['status.danger.text'] }}
                        >
                          {t('me:notifications.schedule.urgent')}
                        </Typography>
                      ) : null}
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                      {t(`me:notifications.kinds.${kind}.hint`, { name: firstName })}
                    </Typography>
                  </TableCell>
                  {NOTIFICATION_CHANNELS.map((channel) => {
                    const pushOff = channel === 'push' && !view.push.configured;

                    return (
                      <TableCell key={channel} align="center">
                        <Checkbox
                          size="small"
                          checked={shown[kind][channel] && !pushOff}
                          disabled={pushOff || save.isPending}
                          onChange={(event) => {
                            toggle(kind, channel, event.target.checked);
                          }}
                          slotProps={{
                            input: {
                              'aria-label': t('me:notifications.cell', {
                                event: label,
                                channel: t(`me:notifications.channelNames.${channel}`),
                              }),
                            },
                          }}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <Box
          sx={{
            paddingBlock: 3,
            paddingInline: 5,
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            flexWrap: 'wrap',
            borderBlockStart: `1px solid ${tokens['border.default']}`,
            backgroundColor: tokens['bg.canvas'],
          }}
        >
          <Typography variant="caption" sx={{ color: 'text.secondary', marginInlineEnd: 'auto' }}>
            {t('me:notifications.footer')}
          </Typography>
          <Button
            variant="text"
            disabled={draft === null || save.isPending}
            onClick={() => {
              setDraft(null);
            }}
          >
            {t('me:notifications.discard')}
          </Button>
          <Button type="submit" variant="contained" disabled={draft === null || save.isPending}>
            {t('me:notifications.save')}
          </Button>
        </Box>
      </Paper>

      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {t('me:notifications.note')}
      </Typography>
    </Box>
  );
}
