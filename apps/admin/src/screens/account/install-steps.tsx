import { Box, Typography } from '@mui/material';
import { Share } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';

export type StepSet = 'ios' | 'macSafari' | 'chromium' | 'android';

/**
 * A catalog step carries two marks, because catalog strings hold no markup:
 * `**Share**` is a menu name, drawn strong, and `[share]` is the Share glyph.
 */
const MARKS = /(\*\*[^*]+\*\*|\[share\])/;

function StepText({ text }: { readonly text: string }): ReactNode {
  return text.split(MARKS).map((part, index) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one sentence are positional.
    const key = index;
    if (part === '[share]') {
      return <Share key={key} size={14} aria-hidden="true" />;
    }
    if (part.startsWith('**')) {
      return (
        <Box component="strong" key={key} sx={{ fontWeight: 600 }}>
          <bdi>{part.slice(2, -2)}</bdi>
        </Box>
      );
    }

    return <Fragment key={key}>{part}</Fragment>;
  });
}

export function InstallSteps({ set }: { readonly set: StepSet }): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const steps: Record<StepSet, readonly string[]> = {
    ios: [
      t('me:notifications.install.steps.ios.one'),
      t('me:notifications.install.steps.ios.two'),
      t('me:notifications.install.steps.ios.three'),
      t('me:notifications.install.steps.ios.four'),
    ],
    macSafari: [
      t('me:notifications.install.steps.macSafari.one'),
      t('me:notifications.install.steps.macSafari.two'),
    ],
    chromium: [
      t('me:notifications.install.steps.chromium.one'),
      t('me:notifications.install.steps.chromium.two'),
    ],
    android: [
      t('me:notifications.install.steps.android.one'),
      t('me:notifications.install.steps.android.two'),
      t('me:notifications.install.steps.android.three'),
    ],
  };

  return (
    <Box
      component="ol"
      sx={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      {steps[set].map((step, index) => (
        <Box component="li" key={step} sx={{ display: 'flex', gap: 2 }}>
          <Box
            component="span"
            aria-hidden="true"
            sx={{
              width: 20,
              height: 20,
              flexShrink: 0,
              borderRadius: '999px',
              backgroundColor: tokens['bg.muted'],
              fontSize: 12,
              fontWeight: 500,
              lineHeight: '20px',
              textAlign: 'center',
            }}
          >
            {index + 1}
          </Box>
          <Typography component="span" variant="body2">
            <StepText text={step} />
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
