import { Box, Typography } from '@mui/material';
import { Share } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { useAppName } from '../../install/public-info.js';

export type StepSet = 'ios' | 'macSafari' | 'chromium' | 'android';

/**
 * A catalog step carries two marks, because catalog strings hold no markup:
 * `**Share**` is a menu name, drawn strong, and `[share]` is the Share glyph.
 * `[name]` is what this install calls the app (M17-11), filled in after the
 * split so that a name cannot be read as a mark.
 */
const MARKS = /(\*\*[^*]+\*\*|\[share\])/;

function StepText({
  text,
  appName,
}: {
  readonly text: string;
  readonly appName: string;
}): ReactNode {
  /** The name isolated, so one in the other script does not reorder the sentence. */
  const named = (part: string): ReactNode =>
    part.split('[name]').map((piece, index) => (
      // The pieces of one sentence are positional, and never reorder.
      // biome-ignore lint/suspicious/noArrayIndexKey: as above.
      <Fragment key={index}>
        {index === 0 ? null : <bdi>{appName}</bdi>}
        {piece}
      </Fragment>
    ));

  // The parts of one sentence are positional, and never reorder.
  return text.split(MARKS).map((part, index) => {
    const key = `${index}:${part}`;
    if (part === '[share]') {
      return <Share key={key} size={14} aria-hidden="true" />;
    }
    if (part.startsWith('**')) {
      return (
        <Box component="strong" key={key} sx={{ fontWeight: 600 }}>
          <bdi>{named(part.slice(2, -2))}</bdi>
        </Box>
      );
    }

    return <Fragment key={key}>{named(part)}</Fragment>;
  });
}

export function InstallSteps({ set }: { readonly set: StepSet }): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const appName = useAppName();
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
            <StepText text={step} appName={appName} />
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
