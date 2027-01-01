import { Box, Dialog, IconButton } from '@mui/material';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../../app/i18n.js';
import { BottomSheet } from '../../../ui/bottom-sheet.tsx';
import { useHistoryLayer } from '../../../ui/use-history-layer.js';
import { Composer, type ComposerProps } from '../composer.tsx';
import { TOUCH_TARGETS } from './touch.js';
import { useVisualViewport } from './use-visual-viewport.js';

/**
 * Writing below 600 px (`Admin/Mobile-Composer`, M17-07): the composer as a
 * screen of its own. What it holds is the ticket's draft, so closing it keeps
 * everything and opening it restores it.
 */
export function WritingScreen({
  open,
  composer,
  above,
  macroPicker,
  onClose,
  onSent,
}: {
  readonly open: boolean;
  readonly composer: ComposerProps;
  /** The strips, staged actions and summary drawn above the text. */
  readonly above: ReactNode;
  /** The picker, told how to put the sheet it is in away. */
  macroPicker(done: () => void): ReactNode;
  onClose(): void;
  /** After Send, which closes the screen so the message is seen in the thread. */
  onSent(): void;
}): ReactNode {
  const t = useT();
  const macros = useHistoryLayer('write/macros');
  const viewport = useVisualViewport(open);

  const sending = (send: () => void) => (): void => {
    send();
    if (composer.body.trim() !== '') {
      onSent();
    }
  };

  return (
    <>
      <Dialog
        fullScreen
        open={open}
        onClose={onClose}
        slotProps={{
          paper: {
            'aria-label': t(
              composer.mode === 'note' ? 'tickets:composer.note' : 'tickets:composer.reply',
            ),
            sx: {
              margin: 0,
              border: 0,
              borderRadius: 0,
              height: viewport === null ? '100dvh' : viewport.height,
              ...(viewport === null
                ? {}
                : { position: 'fixed', insetBlockStart: viewport.top, insetInline: 0 }),
            },
          },
        }}
      >
        <Composer
          {...composer}
          // The lists are part of the screen's own scrolling column.
          suggestionHost={undefined}
          // The screen opens with the caret in the text.
          focusSignal={composer.focusSignal ?? 0}
          onSend={sending(composer.onSend)}
          onSendAndClose={
            composer.onSendAndClose === undefined ? undefined : sending(composer.onSendAndClose)
          }
          {...(composer.onOpenMacros === undefined ? {} : { onOpenMacros: macros.show })}
          macrosOpen={macros.open}
          screen={{
            above,
            close: (
              <IconButton aria-label={t('tickets:phone.close')} onClick={onClose}>
                <ChevronDown size={22} aria-hidden="true" />
              </IconButton>
            ),
          }}
        />
      </Dialog>

      <BottomSheet
        open={open && macros.open}
        title={t('tickets:phone.macros')}
        onClose={macros.hide}
      >
        <Box
          sx={{
            ...TOUCH_TARGETS,
            '& > .MuiPaper-root': { border: 0, boxShadow: 'none', margin: 0 },
            '& [role="option"]': { minHeight: 44 },
          }}
        >
          {macroPicker(macros.hide)}
        </Box>
      </BottomSheet>
    </>
  );
}
