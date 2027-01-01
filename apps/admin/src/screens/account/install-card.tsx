import { Button, Link, Typography } from '@mui/material';
import { Download } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { useInstall } from '../../install/context.tsx';
import type { InstallStatus } from '../../install/installable.js';
import { InstallDialog } from './install-dialog.tsx';
import { InstallSteps, type StepSet } from './install-steps.tsx';
import { SideCard, StatusLine } from './side-card.tsx';

const STEPS: Partial<Record<InstallStatus, StepSet>> = {
  ios: 'ios',
  'mac-safari': 'macSafari',
  manual: 'chromium',
  android: 'android',
};

/** "Install Helpdock" (`Admin/Me-InstallApp`): one card, one answer for this browser. */
export function InstallCard(): ReactNode {
  const t = useT();
  const { status, prompt } = useInstall();
  const [open, setOpen] = useState(false);
  const steps = STEPS[status];

  const intro =
    status === 'installed'
      ? null
      : status === 'insecure'
        ? t('me:notifications.install.insecure')
        : status === 'cannot'
          ? t('me:notifications.install.cannot')
          : status === 'ios'
            ? t('me:notifications.install.iosIntro')
            : t('me:notifications.install.intro');

  return (
    <SideCard icon={Download} title={t('me:notifications.install.title')}>
      {intro === null ? (
        <StatusLine on label={t('me:notifications.install.using')} />
      ) : (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {intro}
        </Typography>
      )}
      {status === 'ready' ? (
        <Button
          variant="contained"
          startIcon={<Download size={16} aria-hidden="true" />}
          onClick={() => {
            // A browser that refuses to show its question leaves the card on
            // the menu steps, which is the way in that is left.
            prompt().catch(() => undefined);
          }}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t('me:notifications.install.button')}
        </Button>
      ) : null}
      {steps === undefined ? null : <InstallSteps set={steps} />}
      {status === 'insecure' ? null : (
        <Link
          component="button"
          type="button"
          onClick={() => {
            setOpen(true);
          }}
          sx={{ alignSelf: 'flex-start', fontSize: 13 }}
        >
          {t('me:notifications.install.other')}
        </Link>
      )}
      <InstallDialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </SideCard>
  );
}
