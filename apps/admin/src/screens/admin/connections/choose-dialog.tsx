import type { ConnectionKind } from '@helpdock/schemas';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { RadioCard } from '../../../ui/radio-card.tsx';
import { CONNECTABLE_KINDS, type ConnectableKindId, connectable, kindIcon } from './kinds.tsx';

/** "Connect a system": one radio card per system this release can connect. */
export function ChooseSystemDialog({
  onChoose,
  onClose,
}: {
  onChoose(kind: ConnectionKind): void;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const id = useId();
  const kinds = Object.keys(CONNECTABLE_KINDS) as ConnectableKindId[];
  const [chosen, setChosen] = useState<ConnectableKindId>(kinds[0] ?? 'custom');

  return (
    <Dialog
      open
      onClose={onClose}
      aria-labelledby={`${id}-title`}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 480, borderRadius: '10px' } } }}
    >
      <DialogTitle id={`${id}-title`} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.choose.title')}
      </DialogTitle>
      <DialogContent>
        <Box
          role="radiogroup"
          aria-label={t('connections:settings.choose.legend')}
          sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          {kinds.map((kind) => {
            const Icon = kindIcon(kind);
            return (
              <RadioCard
                key={kind}
                id={`${id}-${kind}`}
                name={id}
                value={kind}
                checked={chosen === kind}
                icon={<Icon size={16} />}
                title={t(`connections:settings.kinds.${kind}`)}
                description={
                  connectable(kind)?.notYetTested === true
                    ? `${t(`connections:settings.kindHints.${kind}`)} ${t('connections:settings.notTested')}.`
                    : t(`connections:settings.kindHints.${kind}`)
                }
                onSelect={() => setChosen(kind)}
              />
            );
          })}
        </Box>
      </DialogContent>
      <DialogActions sx={{ padding: 4, gap: 2 }}>
        <Button variant="text" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="contained" onClick={() => onChoose(chosen)}>
          {t('connections:settings.choose.continue')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
