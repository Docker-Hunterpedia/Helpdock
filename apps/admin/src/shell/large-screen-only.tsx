import { Box, Button, Typography } from '@mui/material';
import { Copy, Monitor } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../app/i18n.js';
import { useSemanticTokens } from '../app/tokens.js';
import { useToast } from '../ui/toasts.tsx';
import type { LargeScreenArea } from './phone-areas.js';

/** `Admin/Mobile-LargeScreenOnly`: what an area made for a computer shows below 600 px. */
export function LargeScreenOnly({
  area,
  onOpenAnyway,
}: {
  readonly area: LargeScreenArea;
  readonly onOpenAnyway: () => void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const toast = useToast();

  const copyLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast({ tone: 'success', message: t('admin:phone.largeScreen.copied') });
    } catch {
      toast({ tone: 'danger', message: t('admin:phone.largeScreen.copyFailed') });
    }
  };

  return (
    <Box
      sx={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        paddingBlock: 8,
        paddingInline: 8,
        textAlign: 'center',
      }}
    >
      <Monitor size={32} aria-hidden="true" color={tokens['text.secondary']} />
      <Typography component="h2" sx={{ fontSize: 16, lineHeight: '24px', fontWeight: 600 }}>
        {t('admin:phone.largeScreen.title')}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t(`admin:phone.largeScreen.${area}`)}
      </Typography>
      <Button
        variant="contained"
        startIcon={<Copy size={16} aria-hidden="true" />}
        onClick={() => {
          void copyLink();
        }}
        sx={{ minHeight: 44 }}
      >
        {t('admin:phone.largeScreen.copy')}
      </Button>
      <Button variant="text" color="inherit" onClick={onOpenAnyway} sx={{ minHeight: 44 }}>
        {t('admin:phone.largeScreen.openAnyway')}
      </Button>
    </Box>
  );
}
