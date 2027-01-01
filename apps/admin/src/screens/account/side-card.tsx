import { Box, Typography } from '@mui/material';
import { Info, type LucideIcon, TriangleAlert } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { useSemanticTokens } from '../../app/tokens.js';

/**
 * The shell of the InstallCard and the DevicesCard (DESIGN §6.3,
 * `Admin/Me-InstallApp` and `Admin/Me-Devices`): a titled card, and the two
 * things both draw inside it.
 */
export function SideCard({
  icon: Icon,
  title,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();
  const headingId = useId();

  return (
    <Box
      component="section"
      aria-labelledby={headingId}
      sx={{
        padding: 4,
        borderRadius: '10px',
        border: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
        minWidth: 0,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <Icon size={16} aria-hidden="true" />
        <Typography
          id={headingId}
          component="h2"
          sx={{ fontSize: 14, lineHeight: '20px', fontWeight: 600 }}
        >
          {title}
        </Typography>
      </Box>
      {children}
    </Box>
  );
}

/** A dot and a few words: the dot's colour never says anything the words do not. */
export function StatusLine({
  on,
  label,
  detail,
}: {
  readonly on: boolean;
  readonly label: string;
  readonly detail?: string;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
      <Box
        component="span"
        aria-hidden="true"
        sx={{
          width: 8,
          height: 8,
          flexShrink: 0,
          borderRadius: '999px',
          backgroundColor: on ? tokens['status.success'] : tokens['text.disabled'],
        }}
      />
      <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
        {label}
      </Typography>
      {detail === undefined ? null : (
        <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}>
          · {detail}
        </Typography>
      )}
    </Box>
  );
}

export function CardNotice({
  tone,
  heading,
  children,
}: {
  readonly tone: 'warning' | 'neutral';
  readonly heading?: string;
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();
  const Icon = tone === 'warning' ? TriangleAlert : Info;

  return (
    <Box
      role="status"
      sx={{
        display: 'flex',
        gap: 2,
        padding: 3,
        borderRadius: '6px',
        backgroundColor: tone === 'warning' ? tokens['status.warning.tint'] : tokens['bg.muted'],
        color: tone === 'warning' ? tokens['status.warning.text'] : tokens['text.primary'],
      }}
    >
      <Icon size={16} aria-hidden="true" style={{ flexShrink: 0, marginBlockStart: 2 }} />
      <Typography variant="body2" component="span" sx={{ color: 'inherit' }}>
        {heading === undefined ? null : (
          <Box component="strong" sx={{ display: 'block', fontWeight: 600 }}>
            {heading}
          </Box>
        )}
        {children}
      </Typography>
    </Box>
  );
}
