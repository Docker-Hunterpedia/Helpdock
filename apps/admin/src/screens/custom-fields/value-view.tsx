import { type CustomFieldDef, optionCodeOf } from '@helpdock/schemas';
import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { customValueText } from '../../custom-fields/choices.js';
import { DASH } from '../contacts/format.js';
import {
  EmailValue,
  LinkValue,
  LongTextValue,
  PersonValue,
} from '../tickets/custom-field-values.tsx';

/** A stored value as it reads on a details card (M23-01): words, never controls. */
export function CustomValueView({
  def,
  value,
}: {
  readonly def: CustomFieldDef;
  readonly value: unknown;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();

  if (def.type === 'checkbox') {
    return value === true ? t('ticketing:customFields.yes') : DASH;
  }
  const text = customValueText(def, value, locale);
  if (text === null) {
    return DASH;
  }

  switch (def.type) {
    case 'select':
    case 'multi_select':
      return (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3 }}>
          {(Array.isArray(value) ? (value as string[]) : [text]).map((option) => (
            <Option key={option} name={option} code={optionCodeOf(def.optionCodes, option)} />
          ))}
        </Box>
      );
    case 'link':
      return <LinkValue value={text} label={def.label} />;
    case 'email':
      return <EmailValue value={text} />;
    case 'long_text':
      return <LongTextValue value={text} />;
    case 'person':
      return <PersonValue userId={text} />;
    case 'number':
    case 'date':
      return <bdi dir="ltr">{text}</bdi>;
    default:
      return <bdi>{text}</bdi>;
  }
}

function Option({
  name,
  code,
}: {
  readonly name: string;
  readonly code: string | undefined;
}): ReactNode {
  return (
    <span>
      <bdi>{name}</bdi>
      {code === undefined ? null : (
        // The direction is on the text, so the gap is on the side of the row's direction.
        <Typography
          variant="mono"
          component="span"
          sx={{ color: 'text.secondary', marginInlineStart: 2 }}
        >
          <bdi dir="ltr">{code}</bdi>
        </Typography>
      )}
    </span>
  );
}
