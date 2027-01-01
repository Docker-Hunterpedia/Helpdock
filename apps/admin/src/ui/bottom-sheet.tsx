import { tokens as design } from '@helpdock/ui';
import { Box, Drawer, IconButton } from '@mui/material';
import { ChevronLeft, X } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../app/i18n.js';
import { useSemanticTokens } from '../app/tokens.js';

const REST_HEIGHT = '66.67dvh';
const GROWN_HEIGHT = 'calc(100dvh - 64px)';

/**
 * DESIGN §6.4 BottomSheet (M17-07), below 600 px and on the You page.
 *
 * `onBack` is set while the sheet shows a choice: `Esc` then leaves the choice
 * before it closes the sheet. A row that opens one names itself with
 * `data-sheet-row`, and gets the focus back when the choice is left.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  onBack,
  footer,
  children,
}: {
  readonly open: boolean;
  onClose(): void;
  readonly title: string;
  readonly onBack?: (() => void) | undefined;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const titleId = useId();
  const [grown, setGrown] = useState(false);
  const paper = useRef<HTMLDivElement | null>(null);
  const back = useRef<HTMLButtonElement | null>(null);
  const openedRow = useRef<string | null>(null);
  const inChoice = onBack !== undefined;
  const wasInChoice = useRef(inChoice);

  useEffect(() => {
    if (!open) {
      setGrown(false);
      openedRow.current = null;
    }
  }, [open]);

  // The row that was pressed goes away with the list it was in, and back again.
  useEffect(() => {
    if (wasInChoice.current === inChoice) {
      return;
    }
    wasInChoice.current = inChoice;
    if (inChoice) {
      back.current?.focus();
      return;
    }
    const row = paper.current?.querySelector<HTMLElement>(
      `[data-sheet-row="${openedRow.current}"]`,
    );
    (row ?? paper.current)?.focus();
  }, [inChoice]);

  const rememberRow = (event: MouseEvent): void => {
    const row = (event.target as Element).closest('[data-sheet-row]');
    if (row !== null) {
      openedRow.current = row.getAttribute('data-sheet-row');
    }
  };

  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={(_event, reason) => {
        if (reason === 'escapeKeyDown' && onBack !== undefined) {
          onBack();
          return;
        }
        onClose();
      }}
      // The sheet is modal, so it sits with the dialogs rather than the drawers.
      sx={{ zIndex: (theme) => theme.zIndex.modal }}
      slotProps={{
        paper: {
          ref: paper,
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': titleId,
          tabIndex: -1,
          sx: {
            maxHeight: grown ? GROWN_HEIGHT : REST_HEIGHT,
            borderStartStartRadius: `${design.radius.xl}px`,
            borderStartEndRadius: `${design.radius.xl}px`,
            backgroundColor: tokens['bg.surface'],
            backgroundImage: 'none',
            boxShadow: 3,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          },
        },
      }}
    >
      <Box
        aria-hidden="true"
        sx={{
          flexShrink: 0,
          alignSelf: 'center',
          inlineSize: 36,
          blockSize: 4,
          borderRadius: `${design.radius.full}px`,
          marginBlockStart: 2,
          backgroundColor: tokens['border.strong'],
        }}
      />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, paddingInline: 2, minHeight: 52 }}>
        {onBack === undefined ? null : (
          <IconButton
            ref={back}
            aria-label={t('common:actions.back')}
            onClick={onBack}
            sx={{ inlineSize: 44, blockSize: 44 }}
          >
            <ChevronLeft size={20} aria-hidden="true" className="mirror-in-rtl" />
          </IconButton>
        )}
        <Box
          component="h2"
          id={titleId}
          sx={{
            flex: 1,
            minWidth: 0,
            margin: 0,
            paddingInlineStart: onBack === undefined ? 2 : 0,
            fontSize: 16,
            lineHeight: '24px',
            fontWeight: 600,
          }}
        >
          {title}
        </Box>
        <IconButton
          aria-label={t('common:actions.close')}
          onClick={onClose}
          sx={{ inlineSize: 44, blockSize: 44 }}
        >
          <X size={20} aria-hidden="true" />
        </IconButton>
      </Box>
      <Box
        onClick={rememberRow}
        onScroll={(event) => {
          if (event.currentTarget.scrollTop > 0) {
            setGrown(true);
          }
        }}
        sx={{
          flex: '1 1 auto',
          minHeight: 0,
          overflowY: 'auto',
          paddingBlockEnd: footer === undefined ? 'env(safe-area-inset-bottom)' : 0,
        }}
      >
        {children}
      </Box>
      {footer === undefined ? null : (
        <Box
          sx={{
            flexShrink: 0,
            display: 'flex',
            gap: 2,
            padding: 4,
            paddingBlockEnd: 'calc(16px + env(safe-area-inset-bottom))',
            borderBlockStart: `1px solid ${tokens['border.default']}`,
          }}
        >
          {footer}
        </Box>
      )}
    </Drawer>
  );
}
