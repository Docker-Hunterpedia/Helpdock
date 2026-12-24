import type { ContactSummary } from '@helpdock/schemas';
import { Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { usePreferences } from '../../app/providers.tsx';
import { customValueText } from '../../custom-fields/choices.js';
import { useContactFields } from '../../custom-fields/use-fields.js';
import { fieldLabel } from '../../tickets/custom-values.js';

/**
 * Why a search found somebody, when nothing on their row says so (M23-01):
 * "Pilgrim number: 1447-00312". `fallback` is the row's usual second line,
 * drawn until the field's definition is read.
 */
export function MatchedLine({
  matched,
  fallback = null,
}: {
  readonly matched: NonNullable<ContactSummary['matchedField']>;
  readonly fallback?: ReactNode;
}): ReactNode {
  const { locale } = usePreferences();
  const def = useContactFields().fields.find((candidate) => candidate.key === matched.key);
  if (def === undefined) {
    return fallback;
  }

  return (
    <Typography
      variant="caption"
      component="span"
      sx={{ display: 'block', color: 'text.secondary' }}
    >
      {fieldLabel(def, locale)}: <bdi>{customValueText(def, matched.value, locale)}</bdi>
    </Typography>
  );
}
