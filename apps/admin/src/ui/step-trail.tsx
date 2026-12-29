import { Box, Typography } from '@mui/material';
import { Circle, CircleCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSemanticTokens } from '../app/tokens.js';
import { visuallyHidden } from './visually-hidden.js';

/**
 * DESIGN §6.2 StepTrail: where a short setup in a dialog is. The icon and the
 * weight say it as well as the colour; a finished step says so to a screen
 * reader and the current one is `aria-current="step"`.
 */
export function StepTrail({
  steps,
  current,
  doneLabel,
  label,
}: {
  readonly steps: readonly string[];
  /** The index of the step under way. */
  readonly current: number;
  readonly doneLabel: string;
  readonly label: string;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box
      component="ol"
      aria-label={label}
      sx={{ display: 'flex', flexWrap: 'wrap', gap: 4, margin: 0, padding: 0, listStyle: 'none' }}
    >
      {steps.map((step, index) => {
        const done = index < current;
        const Icon = done ? CircleCheck : Circle;
        return (
          <Box
            component="li"
            key={step}
            aria-current={index === current ? 'step' : undefined}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 1,
              color: index === current ? 'text.primary' : tokens['text.secondary'],
            }}
          >
            <Icon size={14} aria-hidden="true" />
            <Typography variant="caption" sx={{ fontWeight: index === current ? 600 : 400 }}>
              {step}
            </Typography>
            {done ? (
              <Box component="span" sx={visuallyHidden}>
                {doneLabel}
              </Box>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
}
