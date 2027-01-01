import { Box, ButtonBase, Typography } from '@mui/material';
import { Check, ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSemanticTokens } from '../../../app/tokens.js';

/**
 * A row of a BottomSheet (DESIGN §6.4): at least 44 px, 16 px inline, a
 * hairline. `checked` makes it a choice — a circle for one of several, a box
 * for any of them — and `opens` names the choice or part it opens.
 */
export function SheetRow({
  label,
  caption,
  icon: Icon,
  value,
  opens,
  checked,
  multiple = false,
  danger = false,
  disabled = false,
  onClick,
}: {
  readonly label: ReactNode;
  readonly caption?: ReactNode;
  readonly icon?: LucideIcon | undefined;
  /** What is chosen now, or a mark beside a choice, at the inline end. */
  readonly value?: ReactNode;
  readonly opens?: string | undefined;
  readonly checked?: boolean | undefined;
  readonly multiple?: boolean;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  onClick(element: HTMLElement): void;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <ButtonBase
      disabled={disabled}
      data-sheet-row={opens}
      aria-pressed={checked}
      onClick={(event) => {
        onClick(event.currentTarget);
      }}
      sx={{
        width: '100%',
        minHeight: 48,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: 3,
        paddingBlock: 2,
        paddingInline: 4,
        textAlign: 'start',
        // A button does not take the page's font by itself.
        fontFamily: 'inherit',
        borderBlockEnd: `1px solid ${tokens['border.default']}`,
        backgroundColor: checked ? tokens['action.primary.tint'] : 'transparent',
        color: danger ? tokens['status.danger.text'] : 'text.primary',
        '&.Mui-focusVisible': { outline: `2px solid ${tokens['border.focus']}`, outlineOffset: -2 },
        '&.Mui-disabled': { color: 'text.secondary' },
      }}
    >
      {checked === undefined ? null : (
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            width: 20,
            height: 20,
            flexShrink: 0,
            display: 'grid',
            placeItems: 'center',
            borderRadius: multiple ? '4px' : '50%',
            border: `${checked && !multiple ? 6 : 1}px solid ${
              checked ? tokens['action.primary'] : tokens['border.strong']
            }`,
            backgroundColor: checked && multiple ? tokens['action.primary'] : 'transparent',
            color: tokens['action.primary.text'],
          }}
        >
          {checked && multiple ? <Check size={14} /> : null}
        </Box>
      )}
      {Icon === undefined ? null : <Icon size={18} aria-hidden="true" style={{ flexShrink: 0 }} />}
      <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="span" variant="body2" sx={{ display: 'block' }}>
          {label}
        </Typography>
        {caption === undefined ? null : (
          <Typography
            component="span"
            variant="caption"
            sx={{ display: 'block', color: 'text.secondary' }}
          >
            {caption}
          </Typography>
        )}
      </Box>
      {value === undefined ? null : (
        <Box
          component="span"
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: 1,
            minWidth: 0,
            maxWidth: '60%',
            fontSize: 14,
            color: 'text.primary',
          }}
        >
          {value}
        </Box>
      )}
      {opens === undefined ? null : (
        <ChevronRight
          size={18}
          aria-hidden="true"
          className="mirror-in-rtl"
          style={{ flexShrink: 0 }}
        />
      )}
    </ButtonBase>
  );
}
