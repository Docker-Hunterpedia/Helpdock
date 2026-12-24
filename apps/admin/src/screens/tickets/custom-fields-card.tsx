import type { CustomFieldDef } from '@helpdock/schemas';
import { Box, Typography } from '@mui/material';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { useSemanticTokens } from '../../app/tokens.js';
import { customValueText } from '../../custom-fields/choices.js';
import {
  type CustomDraft,
  draftChanges,
  draftOf,
  valueOfDraft,
} from '../../tickets/custom-values.js';
import { editorFor } from '../custom-fields/field-control.tsx';
import { EmailValue, LinkValue, LongTextValue, PersonValue } from './custom-field-values.tsx';

/**
 * The details panel's custom fields, editable (`AdminTicketTags`, panel 3;
 * M1-15): one editor per definition, of the definition's type, each saving on
 * its own through the ticket `PATCH` with `custom: { [key]: value }`.
 *
 * Text, number and date save on blur (and on Enter, which blurs); select,
 * multi-select and checkbox save on change, because a choice is finished the
 * moment it is made. The api is the only judge of a value
 * (`@helpdock/schemas/custom-fields`): when it refuses, the sentence for the
 * field's type goes under the field as an alert and the editor goes back to
 * what is stored, so what the panel shows is always what the ticket holds.
 */
export function CustomFieldsCard({
  fields,
  values,
  canWrite,
  onSave,
}: {
  /** The ticket's definitions this reader may see, in the brand's order. */
  readonly fields: readonly CustomFieldDef[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly canWrite: boolean;
  /** Resolves once saved; rejects with the api's refusal. */
  onSave(key: string, value: unknown): Promise<void>;
}): ReactNode {
  const t = useT();
  const headingId = useId();

  return (
    <Box component="section" aria-labelledby={headingId}>
      <Typography id={headingId} variant="caption" component="h2" sx={{ color: 'text.secondary' }}>
        {t('tickets:details.custom')}
      </Typography>
      {fields.length === 0 ? (
        <Typography variant="body2" sx={{ marginBlockStart: 2, color: 'text.secondary' }}>
          {t('tickets:details.noCustom')}
        </Typography>
      ) : (
        <Box sx={{ marginBlockStart: 2, display: 'grid', gap: 2 }}>
          {fields.map((field) => (
            <CustomFieldEditor
              key={field.id}
              def={field}
              stored={values[field.key]}
              disabled={!canWrite}
              onSave={onSave}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

/** Label column, then the editor, then the refusal under the editor: the artboard's grid. */
function CustomFieldEditor({
  def,
  stored,
  disabled,
  onSave,
}: {
  readonly def: CustomFieldDef;
  readonly stored: unknown;
  readonly disabled: boolean;
  onSave(key: string, value: unknown): Promise<void>;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const { locale } = usePreferences();
  const id = useId();
  const errorId = `${id}-error`;
  const markerId = `${id}-marker`;
  const [draft, setDraft] = useState<CustomDraft>(() => draftOf(def, stored));
  const [refused, setRefused] = useState(false);

  // A save, a colleague's edit or a refetch moved the stored value: draw that.
  const storedJson = JSON.stringify(stored ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `storedJson` is `stored` by value, so an equal read does not reset a draft being typed.
  useEffect(() => {
    setDraft(draftOf(def, stored));
  }, [storedJson, def]);

  const save = async (next: CustomDraft): Promise<void> => {
    if (!draftChanges(def, stored, next)) {
      return;
    }
    setRefused(false);
    try {
      await onSave(def.key, valueOfDraft(def, next));
    } catch {
      setDraft(draftOf(def, stored));
      setRefused(true);
    }
  };

  const label = locale === 'ar' && def.labelAr !== null ? def.labelAr : def.label;
  // A reader who cannot write sees the M14-27 types as they read, not as disabled inputs.
  const display = disabled
    ? displayFor(def, label, stored, t('tickets:details.customNone'), locale)
    : null;
  // The marker and a refusal both describe the control, so a reader hears the former first.
  const described =
    [def.requiredToClose ? markerId : undefined, refused ? errorId : undefined]
      .filter((part) => part !== undefined)
      .join(' ') || undefined;

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: '96px minmax(0, 1fr)',
        columnGap: 2,
        rowGap: 1,
        alignItems: 'center',
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography
          component={display === null ? 'label' : 'span'}
          htmlFor={display === null ? id : undefined}
          variant="caption"
          sx={{ display: 'block', color: 'text.secondary', overflowWrap: 'anywhere' }}
        >
          {label}
        </Typography>
        {def.requiredToClose ? (
          <Typography
            id={markerId}
            variant="caption"
            sx={{ display: 'block', color: 'text.secondary' }}
          >
            {t('tickets:details.requiredToClose')}
          </Typography>
        ) : null}
      </Box>

      {display ??
        editorFor({
          def,
          id,
          label,
          draft,
          disabled,
          refused,
          described,
          none: t('tickets:details.customNone'),
          onDraft: setDraft,
          onCommit: (next) => {
            void save(next);
          },
        })}

      {refused ? (
        <Typography
          id={errorId}
          role="alert"
          variant="caption"
          sx={{ gridColumn: 2, color: tokens['status.danger.text'] }}
        >
          {t(`tickets:details.customRefused.${def.type}`)}
        </Typography>
      ) : null}
    </Box>
  );
}

/** The read-only rendering of the types that read differently from a form control; `null` for the rest. */
function displayFor(
  def: CustomFieldDef,
  label: string,
  stored: unknown,
  none: string,
  locale: 'en' | 'ar',
): ReactNode | null {
  if (!['long_text', 'link', 'email', 'person', 'country'].includes(def.type)) {
    return null;
  }
  if (typeof stored !== 'string' || stored === '') {
    return (
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {none}
      </Typography>
    );
  }

  switch (def.type) {
    case 'long_text':
      return <LongTextValue value={stored} />;
    case 'link':
      return <LinkValue value={stored} label={label} />;
    case 'email':
      return <EmailValue value={stored} />;
    case 'country':
      return <Typography variant="body2">{customValueText(def, stored, locale)}</Typography>;
    default:
      return <PersonValue userId={stored} />;
  }
}
