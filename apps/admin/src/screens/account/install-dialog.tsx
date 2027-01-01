import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import { Copy } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { useToast } from '../../ui/toasts.tsx';
import { InstallSteps } from './install-steps.tsx';

const TABS = ['ios', 'android', 'computer'] as const;
type DeviceTab = (typeof TABS)[number];

/** "Install on another device" (`Admin/Me-InstallApp`). */
export function InstallDialog({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const toast = useToast();
  const titleId = useId();
  const panelId = useId();
  const [tab, setTab] = useState<DeviceTab>('ios');
  const address = window.location.origin;

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(address);
      toast({ tone: 'success', message: t('me:notifications.install.dialog.copied') });
    } catch {
      toast({ tone: 'danger', message: t('me:notifications.install.dialog.copyFailed') });
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      maxWidth="xs"
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 480, borderRadius: '10px' } } }}
    >
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('me:notifications.install.dialog.title')}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Tabs
          value={tab}
          onChange={(_event, next: DeviceTab) => {
            setTab(next);
          }}
          variant="fullWidth"
          aria-label={t('me:notifications.install.dialog.tabs.label')}
        >
          {TABS.map((name) => (
            <Tab
              key={name}
              value={name}
              id={`${panelId}-${name}`}
              aria-controls={panelId}
              label={t(`me:notifications.install.dialog.tabs.${name}`)}
            />
          ))}
        </Tabs>
        <Box
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelId}-${tab}`}
          sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}
        >
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              {t('me:notifications.install.dialog.address')}
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch' }}>
              <Typography
                variant="mono"
                dir="ltr"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  paddingInline: 2.5,
                  overflowWrap: 'anywhere',
                  borderRadius: '6px',
                  border: `1px solid ${tokens['border.default']}`,
                  backgroundColor: tokens['bg.muted'],
                }}
              >
                {address}
              </Typography>
              <Button
                variant="outlined"
                color="secondary"
                startIcon={<Copy size={16} aria-hidden="true" />}
                onClick={() => {
                  void copy();
                }}
              >
                {t('me:notifications.install.dialog.copy')}
              </Button>
            </Box>
          </Box>
          {tab === 'computer' ? (
            <>
              <Typography variant="body2" component="h3" sx={{ fontWeight: 600 }}>
                {t('me:notifications.install.dialog.chromium')}
              </Typography>
              <InstallSteps set="chromium" />
              <Typography variant="body2" component="h3" sx={{ fontWeight: 600 }}>
                {t('me:notifications.install.dialog.macSafari')}
              </Typography>
              <InstallSteps set="macSafari" />
            </>
          ) : (
            <InstallSteps set={tab} />
          )}
          {tab === 'ios' ? (
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('me:notifications.install.dialog.iosNeeds')}
            </Typography>
          ) : null}
        </Box>
      </DialogContent>
      <DialogActions sx={{ padding: 4 }}>
        <Button variant="contained" onClick={onClose}>
          {t('me:notifications.install.dialog.done')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
