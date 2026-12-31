import type { CustomFieldDef, CustomFieldTarget, CustomFieldType } from '@helpdock/schemas';
import {
  CUSTOM_FIELD_KEY_MAX,
  CUSTOM_FIELD_LABEL_MAX,
  type CustomFieldOptionRename,
  customFieldTargetSchema,
  customFieldTypeSchema,
  isChoiceField,
} from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import {
  type OptionProblem,
  type OptionRow,
  optionProblems,
  optionRowsOf,
  optionsOfRows,
} from '../../../custom-fields/option-rows.js';
import { Field } from '../../../ui/field.tsx';
import { TranslatedField } from '../../../ui/translated-field.tsx';
import {
  fromTranslatedValue,
  isWritten,
  languageLayout,
  type TranslatedValue,
  type Translations,
  toTranslatedValue,
  translationsField,
  withEnglish,
} from '../../../ui/translated-value.js';
import { useBrandTextLanguages } from '../../../ui/use-brand-text-languages.js';
import { OptionListEditor } from './option-list-editor.tsx';

/**
 * The editor card of the Custom fields tab.
 *
 * Two fields are locked once the definition exists, and the card says so rather
 * than letting somebody try. **The key** is written into every stored value and
 * cannot move; **the type** cannot move while rows carry a value, which only
 * the api knows, so the control stays enabled and the refusal comes back as a
 * toast naming the reason.
 *
 * The key is suggested from the label while a field is being created and stops
 * following it the moment somebody types a key of their own — a suggestion that
 * keeps overwriting what was typed is worse than none.
 */

export interface CustomFieldDraft {
  readonly target: CustomFieldTarget;
  readonly key: string;
  readonly label: string;
  readonly labelAr: string | null;
  readonly translations?: Translations | undefined;
  readonly type: CustomFieldType;
  readonly options: readonly string[];
  readonly optionCodes: Readonly<Record<string, string>>;
  /** Only an edit renames; the stored values follow. */
  readonly renamedOptions: readonly CustomFieldOptionRename[];
  readonly required: boolean;
  /** Only ever sent for a ticket field: nothing else closes (M14-17). */
  readonly requiredToClose?: boolean;
  readonly agentVisible: boolean;
  /** M14-16: shown as a chip on the rows and in the ticket header. */
  readonly pinned: boolean;
}

const labelsOf = (field: CustomFieldDef | null): TranslatedValue =>
  toTranslatedValue({ en: field?.label ?? '', ar: field?.labelAr ?? '' }, field?.translations);

/** `Plan tier` → `plan_tier`: the spelling `customFieldKeySchema` accepts. */
export const keyFromLabel = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([0-9])/, 'f$1')
    .slice(0, CUSTOM_FIELD_KEY_MAX);

export function CustomFieldEditor({
  field,
  target,
  busy,
  onSubmit,
  onCancel,
  onDelete,
}: {
  /** Null while the card is making a new field rather than editing one. */
  readonly field: CustomFieldDef | null;
  /** Which list the new field joins. Ignored while editing: a field never moves. */
  readonly target: CustomFieldTarget;
  readonly busy: boolean;
  onSubmit(draft: CustomFieldDraft): void;
  onCancel(): void;
  onDelete?: (() => void) | undefined;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const keyId = useId();
  const typeId = useId();
  const placementId = useId();
  const requiredToCloseHintId = useId();

  const languages = useBrandTextLanguages();
  const offered = withEnglish(languages.languages);
  const tabbed = languageLayout(offered, languages.defaultLanguage).mode === 'tabs';
  const [labels, setLabels] = useState(() => labelsOf(field));
  const [attempt, setAttempt] = useState(0);
  const label = labels.en ?? '';
  const labelMissing = attempt > 0 && !isWritten(labels, 'en');
  const [key, setKey] = useState(field?.key ?? '');
  const [keyTouched, setKeyTouched] = useState(field !== null);
  const [type, setType] = useState<CustomFieldType>(field?.type ?? 'text');
  const [rows, setRows] = useState<readonly OptionRow[]>(() => optionRowsOf(field));
  const [required, setRequired] = useState(field?.required ?? false);
  const [requiredToClose, setRequiredToClose] = useState(field?.requiredToClose ?? false);
  const [agentVisible, setAgentVisible] = useState(field?.agentVisible ?? true);
  const [pinned, setPinned] = useState(field?.pinned ?? false);
  const [placement, setPlacement] = useState<CustomFieldTarget>(field?.target ?? target);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the identity that means "a different field" is its id.
  useEffect(() => {
    setLabels(labelsOf(field));
    setAttempt(0);
    setKey(field?.key ?? '');
    setKeyTouched(field !== null);
    setType(field?.type ?? 'text');
    setRequired(field?.required ?? false);
    setRequiredToClose(field?.requiredToClose ?? false);
    setAgentVisible(field?.agentVisible ?? true);
    setPinned(field?.pinned ?? false);
    setPlacement(field?.target ?? target);
  }, [field?.id, target]);

  // A save moves the stored options, and the rows have to take their new names as
  // stored, or the next save would rename from a name that is gone. A refused save
  // moves nothing, so what was typed stays.
  const storedOptions = JSON.stringify([field?.id, field?.options, field?.optionCodes]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `storedOptions` is the field's options by value.
  useEffect(() => {
    setRows(optionRowsOf(field));
  }, [storedOptions]);

  const choice = isChoiceField(type);
  const choices = optionsOfRows(rows);
  const problems = choice
    ? optionProblems(rows, field?.options ?? [])
    : new Map<number, OptionProblem>();
  // The chip is on every row, so only a ticket select that Agents may see can be pinned.
  const pinnable = placement === 'ticket' && type === 'select' && agentVisible;
  const effectiveKey = keyTouched ? key : keyFromLabel(label);
  // With tabs the English may be hidden, so submitting says so instead.
  const complete =
    (tabbed || label.trim() !== '') &&
    (effectiveKey !== '' || !isWritten(labels, 'en')) &&
    (!choice || choices.options.length > 0) &&
    problems.size === 0;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!complete) {
      return;
    }
    if (!isWritten(labels, 'en')) {
      setAttempt((held) => held + 1);
      return;
    }
    const { en, ar, translations } = fromTranslatedValue(labels, { en: '', ar: null });

    onSubmit({
      target: placement,
      key: effectiveKey,
      label: en,
      labelAr: ar,
      ...translationsField('translations', translations, field?.translations),
      type,
      options: choice ? choices.options : [],
      optionCodes: choice ? choices.optionCodes : {},
      renamedOptions: choice && field !== null ? choices.renamedOptions : [],
      required,
      // A flag about closing means nothing on a target that never closes, so
      // the request stays silent about it there.
      // A field agents cannot see is one they could never fill in, so it never gates a close.
      ...(placement === 'ticket' ? { requiredToClose: requiredToClose && agentVisible } : {}),
      agentVisible,
      pinned: pinned && pinnable,
    });
  };

  const heading =
    field === null
      ? t('ticketing:customFields.editor.newHeading')
      : t('ticketing:customFields.editor.heading');

  return (
    <Box
      component="form"
      onSubmit={submit}
      aria-label={heading}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
        padding: 5,
        borderRadius: '10px',
        border: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <Typography variant="h3" component="h2">
        {heading}
      </Typography>

      <TranslatedField
        {...languages}
        languages={offered}
        submitAttempt={attempt}
        label={t('ticketing:customFields.editor.label')}
        maxLength={CUSTOM_FIELD_LABEL_MAX}
        requiredLanguages={['en']}
        value={labels}
        errors={labelMissing ? { en: t('common:translated.englishRequired') } : {}}
        perLanguage={{
          en: {
            label: t('ticketing:customFields.editor.label'),
            dir: 'auto',
            hint: offered === languages.languages ? undefined : t('common:translated.teamHint'),
          },
          ar: {
            label: t('ticketing:customFields.editor.labelAr'),
            hint: t('ticketing:customFields.editor.labelArHint'),
          },
        }}
        onChange={setLabels}
      />

      <Field
        id={keyId}
        label={t('ticketing:customFields.editor.key')}
        hint={
          field === null
            ? t('ticketing:customFields.editor.keyHint')
            : t('ticketing:customFields.editor.keyLocked')
        }
      >
        <TextField
          id={keyId}
          value={effectiveKey}
          disabled={field !== null}
          onChange={(event) => {
            setKeyTouched(true);
            setKey(event.target.value);
          }}
          size="small"
          slotProps={{
            htmlInput: {
              maxLength: CUSTOM_FIELD_KEY_MAX,
              // A key is code, not prose, and it is printed in exports and rule
              // conditions; mono is what DESIGN §3 gives that.
              style: { ...monoFontStyle },
            },
          }}
        />
      </Field>

      <Field id={typeId} label={t('ticketing:customFields.editor.type')}>
        <Select
          id={typeId}
          value={type}
          onChange={(event) => {
            setType(event.target.value as CustomFieldType);
          }}
          size="small"
          inputProps={{ 'aria-label': t('ticketing:customFields.editor.type') }}
        >
          {customFieldTypeSchema.options.map((candidate) => (
            <MenuItem key={candidate} value={candidate}>
              {t(`ticketing:customFields.types.${candidate}`)}
            </MenuItem>
          ))}
        </Select>
      </Field>

      {choice ? (
        <OptionListEditor
          key={field?.id ?? 'new'}
          rows={rows}
          problems={problems}
          target={placement}
          stored={field !== null}
          disabled={busy}
          onChange={setRows}
        />
      ) : null}

      <FormControlLabel
        control={
          <Checkbox
            checked={required}
            onChange={(event) => {
              setRequired(event.target.checked);
            }}
          />
        }
        label={t('ticketing:customFields.editor.required')}
      />

      {placement === 'ticket' ? (
        <Box>
          <FormControlLabel
            control={
              <Checkbox
                checked={requiredToClose && agentVisible}
                disabled={!agentVisible}
                onChange={(event) => {
                  setRequiredToClose(event.target.checked);
                }}
                slotProps={{ input: { 'aria-describedby': requiredToCloseHintId } }}
              />
            }
            label={t('ticketing:customFields.editor.requiredToClose')}
          />
          <Typography
            id={requiredToCloseHintId}
            variant="caption"
            sx={{ color: 'text.secondary', marginBlockStart: -4 }}
          >
            {agentVisible
              ? t('ticketing:customFields.editor.requiredToCloseHint')
              : t('ticketing:customFields.editor.requiredToCloseHidden')}
          </Typography>
        </Box>
      ) : null}

      <Field id={placementId} label={t('ticketing:customFields.editor.placement')}>
        <Select
          id={placementId}
          value={placement}
          disabled={field !== null}
          onChange={(event) => {
            setPlacement(event.target.value as CustomFieldTarget);
          }}
          size="small"
          inputProps={{ 'aria-label': t('ticketing:customFields.editor.placement') }}
        >
          {customFieldTargetSchema.options.map((candidate) => (
            <MenuItem key={candidate} value={candidate}>
              {t(`ticketing:customFields.targets.${candidate}`)}
            </MenuItem>
          ))}
        </Select>
      </Field>

      <FormControlLabel
        control={
          <Checkbox
            checked={agentVisible}
            onChange={(event) => {
              setAgentVisible(event.target.checked);
            }}
          />
        }
        label={t('ticketing:customFields.editor.agentVisible')}
      />
      <Typography variant="caption" sx={{ color: 'text.secondary', marginBlockStart: -4 }}>
        {t('ticketing:customFields.editor.agentVisibleHint')}
      </Typography>

      {pinnable ? (
        <>
          <FormControlLabel
            control={
              <Checkbox
                checked={pinned}
                onChange={(event) => {
                  setPinned(event.target.checked);
                }}
              />
            }
            label={t('ticketing:customFields.editor.pinned')}
          />
          <Typography variant="caption" sx={{ color: 'text.secondary', marginBlockStart: -4 }}>
            {t('ticketing:customFields.editor.pinnedHint')}
          </Typography>
        </>
      ) : null}

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
        <Button variant="text" onClick={onCancel} disabled={busy}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" variant="contained" disabled={busy || !complete}>
          {field === null
            ? t('ticketing:customFields.editor.create')
            : t('ticketing:customFields.editor.save')}
        </Button>
      </Box>

      {onDelete === undefined ? null : (
        <Button
          variant="text"
          color="error"
          onClick={onDelete}
          disabled={busy}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t('ticketing:customFields.editor.delete')}
        </Button>
      )}
    </Box>
  );
}
