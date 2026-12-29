import type { Connection } from '@helpdock/schemas';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { isolate } from '../../tickets/format.js';
import { TryIt } from './try-it.tsx';

/** The row menu's "Test": the setup form's "Try it", on a connection that exists. */
export function TestDialog({
  connection,
  onClose,
}: {
  readonly connection: Connection;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const titleId = useId();
  const formId = useId();
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open
      onClose={onClose}
      aria-labelledby={titleId}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 480, borderRadius: '10px' } } }}
    >
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.test.title', { name: isolate(connection.name) })}
      </DialogTitle>
      <DialogContent>
        <TryIt connection={connection} formId={formId} onBusyChange={setBusy} />
      </DialogContent>
      <DialogActions sx={{ padding: 4, gap: 2 }}>
        <Button variant="text" onClick={onClose}>
          {t('connections:settings.test.close')}
        </Button>
        <Button type="submit" form={formId} variant="contained" disabled={busy}>
          {t('connections:settings.test.run')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
