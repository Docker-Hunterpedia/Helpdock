import { Box, Typography } from '@mui/material';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSemanticTokens } from '../app/tokens.js';

/**
 * One row of a phone list (`Admin/Mobile-Tabs`): at least 48 px, 16 px inline
 * padding, a hairline above. A link with `to`, a button with `onClick`.
 */
export function PhoneRow({
  icon: Icon,
  leading,
  label,
  hint,
  end,
  chevron = true,
  danger = false,
  to,
  state,
  onClick,
  ...aria
}: {
  readonly icon?: LucideIcon | undefined;
  /** Drawn instead of an icon: an avatar, a brand mark. */
  readonly leading?: ReactNode | undefined;
  readonly label: ReactNode;
  readonly hint?: ReactNode | undefined;
  readonly end?: ReactNode | undefined;
  /** Whether the row leads somewhere, so says so at its inline end. */
  readonly chevron?: boolean;
  readonly danger?: boolean;
  readonly to?: string | undefined;
  readonly state?: unknown;
  readonly onClick?: (() => void) | undefined;
  readonly role?: 'switch';
  readonly disabled?: boolean | undefined;
  readonly 'aria-label'?: string | undefined;
  readonly 'aria-checked'?: boolean | undefined;
  readonly 'aria-describedby'?: string | undefined;
  readonly 'aria-haspopup'?: 'dialog' | undefined;
}): ReactNode {
  const tokens = useSemanticTokens();
  const color = danger ? tokens['status.danger.text'] : tokens['text.primary'];

  return (
    <Box
      {...(to === undefined
        ? { component: 'button' as const, type: 'button' as const, onClick }
        : { component: Link, to, state, onClick })}
      {...aria}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 3,
        width: '100%',
        minHeight: 48,
        boxSizing: 'border-box',
        paddingBlock: 1.5,
        paddingInline: 4,
        border: 0,
        borderBlockStart: `1px solid ${tokens['bg.muted']}`,
        borderRadius: 0,
        background: 'none',
        color,
        font: 'inherit',
        textAlign: 'start',
        textDecoration: 'none',
        cursor: 'pointer',
        '&:disabled': { cursor: 'default' },
        '&:focus-visible': { outline: `2px solid ${tokens['border.focus']}`, outlineOffset: -2 },
      }}
    >
      {Icon === undefined ? null : (
        <Icon
          size={16}
          aria-hidden="true"
          color={danger ? color : tokens['text.secondary']}
          style={{ flexShrink: 0 }}
        />
      )}
      {leading}
      <Box component="span" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Typography component="span" variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {label}
        </Typography>
        {hint === undefined ? null : (
          <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>
            {hint}
          </Typography>
        )}
      </Box>
      {end}
      {chevron ? (
        <ChevronRight
          size={16}
          aria-hidden="true"
          className="mirror-in-rtl"
          color={tokens['text.secondary']}
          style={{ flexShrink: 0 }}
        />
      ) : null}
    </Box>
  );
}

/** The 12 px heading over a group of rows. */
export function PhoneSectionHeading({
  id,
  children,
}: {
  readonly id?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Typography
      id={id}
      component="h2"
      sx={{
        margin: 0,
        paddingBlockStart: 3.5,
        paddingBlockEnd: 1.5,
        paddingInline: 4,
        fontSize: 12,
        lineHeight: '16px',
        fontWeight: 500,
        color: 'text.secondary',
      }}
    >
      {children}
    </Typography>
  );
}
