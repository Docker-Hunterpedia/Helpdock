import { type CustomerLocale, LOCALE_REGISTRY, type TextDirection } from '@helpdock/i18n';
import type { SemanticTokens } from '@helpdock/ui';
import { Box, Button, Tab, Tabs, TextField, Typography } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import { CircleAlert, Copy } from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../app/i18n.js';
import { useSemanticTokens } from '../app/tokens.js';
import { Field, type FieldProps, fieldDescribedBy } from './field.tsx';
import { isWritten, languageLayout, type TranslatedValue } from './translated-value.js';
import { visuallyHidden } from './visually-hidden.js';

/** What one language's field says instead of the default, to match an existing form. */
export interface LanguageCopy {
  /** Only where each language has a field of its own. */
  readonly label?: string | undefined;
  readonly hint?: string | undefined;
  readonly placeholder?: string | undefined;
  /** Defaults to the language's own direction. */
  readonly dir?: TextDirection | 'auto' | undefined;
}

export interface TranslatedTextProps {
  readonly label: string;
  readonly value: TranslatedValue;
  /** Left out where the form bounds the text itself. */
  readonly maxLength?: number | undefined;
  readonly multiline?: boolean | undefined;
  /** The height of a multi-line box, in lines, before it grows. */
  readonly rows?: number | undefined;
  /** Draws "12 / 160" beside the label. */
  readonly showCount?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** Defaults to the brand's default language. */
  readonly requiredLanguages?: readonly CustomerLocale[] | undefined;
  readonly errors?: Readonly<Partial<Record<CustomerLocale, string>>> | undefined;
  readonly perLanguage?: Readonly<Partial<Record<CustomerLocale, LanguageCopy>>> | undefined;
  /** On the first box drawn. */
  readonly autoFocus?: boolean | undefined;
  /** Reaches the box that is drawn; with tabs there is one. */
  readonly inputRef?: Ref<HTMLInputElement | HTMLTextAreaElement> | undefined;
  /** Beside the label, such as "Insert placeholder". Replaces the count. */
  readonly action?: ((language: CustomerLocale) => ReactNode) | undefined;
  /** Under the box. */
  readonly below?: ((language: CustomerLocale) => ReactNode) | undefined;
}

interface LanguageProps {
  /** The brand's enabled languages. */
  readonly languages: readonly CustomerLocale[];
  readonly defaultLanguage: CustomerLocale;
  /**
   * Change it whenever a submit is refused, together with setting `errors`: the
   * box then shows the first language that has one. A required text in a hidden
   * language is not in the document, so the form has to check it itself.
   */
  readonly submitAttempt?: number | undefined;
  /** The tab open at first, where the form was opened to write one language. */
  readonly initialLanguage?: CustomerLocale | undefined;
  /** Says which tab is open, for a preview beside the box. Silent without tabs. */
  readonly onShownChange?: ((language: CustomerLocale) => void) | undefined;
}

export type TranslatedGroupProps<Name extends string> = LanguageProps & {
  readonly fields: readonly (TranslatedTextProps & { readonly name: Name })[];
  /**
   * Every text that changed, in one call: copying fills several at once, and a
   * call for each would let the last overwrite the others in a caller's state.
   */
  onChange(changed: Partial<Record<Name, TranslatedValue>>): void;
};

export type TranslatedFieldProps = LanguageProps &
  TranslatedTextProps & { onChange(value: TranslatedValue): void };

/** One brand text in the brand's languages (M17-10, `Admin/Translated-Texts`). */
export function TranslatedField({
  languages,
  defaultLanguage,
  submitAttempt,
  initialLanguage,
  onShownChange,
  onChange,
  ...text
}: TranslatedFieldProps): ReactNode {
  return (
    <TranslatedGroup
      languages={languages}
      defaultLanguage={defaultLanguage}
      submitAttempt={submitAttempt}
      initialLanguage={initialLanguage}
      onShownChange={onShownChange}
      fields={[{ ...text, name: 'text' }]}
      onChange={(changed) => {
        if (changed.text !== undefined) {
          onChange(changed.text);
        }
      }}
    />
  );
}

/**
 * Several brand texts of one form, such as a name and a description. With
 * three languages or more they share one row of language tabs; with fewer,
 * each language is a field of its own, laid out by the form around it.
 */
export function TranslatedGroup<Name extends string>(props: TranslatedGroupProps<Name>): ReactNode {
  const layout = languageLayout(props.languages, props.defaultLanguage);

  return layout.mode === 'tabs' ? (
    <TabbedTexts {...props} order={layout.languages} />
  ) : (
    <SeparateTexts {...props} order={layout.languages} />
  );
}

type LayoutProps<Name extends string> = TranslatedGroupProps<Name> & {
  readonly order: readonly CustomerLocale[];
};

function SeparateTexts<Name extends string>({
  fields,
  order,
  defaultLanguage,
  onChange,
}: LayoutProps<Name>): ReactNode {
  const t = useT();
  const id = useId();

  return fields.map((field) =>
    order.map((language) => {
      const inputId = `${id}-${field.name}-${language}`;

      return (
        <Field
          key={inputId}
          id={inputId}
          label={
            field.perLanguage?.[language]?.label ??
            t('common:translated.pairLabel', {
              field: field.label,
              language: t(`common:translated.language.${language}`),
            })
          }
          {...framing(field, language)}
        >
          <LanguageInput
            autoFocus={field.autoFocus === true && language === order[0]}
            id={inputId}
            field={field}
            language={language}
            required={(field.requiredLanguages ?? [defaultLanguage]).includes(language)}
            onText={(text) =>
              onChange({ [field.name]: { ...field.value, [language]: text } } as Partial<
                Record<Name, TranslatedValue>
              >)
            }
          />
          {field.below?.(language)}
        </Field>
      );
    }),
  );
}

const narrow = (theme: Theme) => theme.breakpoints.down('sm');

function TabbedTexts<Name extends string>({
  fields,
  order,
  defaultLanguage,
  submitAttempt = 0,
  initialLanguage,
  onShownChange,
  onChange,
}: LayoutProps<Name>): ReactNode {
  const t = useT();
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  // Unset until somebody picks, so a default language that loads late still wins.
  const [picked, setPicked] = useState<CustomerLocale | undefined>(initialLanguage);
  const [seenAttempt, setSeenAttempt] = useState(0);
  const focusWanted = useRef<string | null>(null);
  const shown = picked !== undefined && order.includes(picked) ? picked : defaultLanguage;
  useEffect(() => onShownChange?.(shown), [onShownChange, shown]);

  const hasError = (language: CustomerLocale): boolean =>
    fields.some((field) => field.errors?.[language] !== undefined);

  // Adjusted while rendering, so the tab with the error is the first one drawn.
  if (submitAttempt !== seenAttempt) {
    setSeenAttempt(submitAttempt);
    const wrong = order.find(hasError);
    if (wrong !== undefined) {
      setPicked(wrong);
      focusWanted.current = '[aria-invalid="true"]';
    }
  }

  // After every render: the element to focus exists only once its tab is drawn.
  useEffect(() => {
    if (focusWanted.current !== null) {
      panel.current?.querySelector<HTMLElement>(focusWanted.current)?.focus();
      focusWanted.current = null;
    }
  });

  // A text the default language lacks too has nothing to show or to copy.
  const borrowed =
    shown === defaultLanguage
      ? []
      : fields.filter(
          (field) => !isWritten(field.value, shown) && isWritten(field.value, defaultLanguage),
        );
  const copyable = borrowed.filter((field) => !field.disabled);

  const copyDefault = (): void => {
    onChange(
      Object.fromEntries(
        copyable.map((field) => [
          field.name,
          { ...field.value, [shown]: field.value[defaultLanguage] },
        ]),
      ) as Partial<Record<Name, TranslatedValue>>,
    );
    // The button goes away with the gap it filled.
    focusWanted.current = 'input, textarea';
  };

  const only = fields.length === 1 ? fields[0] : undefined;
  const inputId = (name: Name): string => `${id}-${name}`;
  const panelId = `${id}-panel`;
  const tabId = (language: CustomerLocale): string => `${id}-tab-${language}`;

  const tabs = (
    <LanguageTabs
      languages={order}
      shown={shown}
      onPick={setPicked}
      label={
        only === undefined
          ? t('common:translated.tabs')
          : t('common:translated.tabsFor', { field: only.label })
      }
      isEmpty={(language) => fields.every((field) => !isWritten(field.value, language))}
      hasError={hasError}
      tabId={tabId}
      panelId={panelId}
    />
  );

  const inputFor = (field: TranslatedGroupProps<Name>['fields'][number]): ReactNode => (
    <LanguageInput
      // A box per language, so undo never brings back another language's text.
      key={`${field.name}-${shown}`}
      id={inputId(field.name)}
      field={field}
      language={shown}
      required={(field.requiredLanguages ?? [defaultLanguage]).includes(shown)}
      autoFocus={field.autoFocus === true}
      onText={(text) =>
        onChange({ [field.name]: { ...field.value, [shown]: text } } as Partial<
          Record<Name, TranslatedValue>
        >)
      }
    />
  );

  const panelBox = (
    <Box
      ref={panel}
      role="tabpanel"
      id={panelId}
      aria-labelledby={tabId(shown)}
      sx={(theme) => ({
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        [narrow(theme)]: {
          '& .MuiOutlinedInput-root:not(.MuiInputBase-multiline)': { height: 44 },
        },
      })}
    >
      {only === undefined
        ? fields.map((field) => (
            <Field
              key={field.name}
              id={inputId(field.name)}
              label={field.label}
              {...framing(field, shown)}
            >
              {inputFor(field)}
              {field.below?.(shown)}
            </Field>
          ))
        : inputFor(only)}
      {only?.below?.(shown)}
      {borrowed.length === 0 ? null : (
        <EmptyLanguageNote
          language={shown}
          defaultLanguage={defaultLanguage}
          canCopy={copyable.length > 0}
          onCopy={copyDefault}
        />
      )}
    </Box>
  );

  return (
    // The one box takes the whole row where the two fields sat side by side.
    <Box sx={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      {only === undefined ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {tabs}
          {panelBox}
        </Box>
      ) : (
        <Field id={inputId(only.name)} label={only.label} {...framing(only, shown)}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {tabs}
            {panelBox}
          </Box>
        </Field>
      )}
    </Box>
  );
}

export function LanguageTabs({
  languages,
  shown,
  onPick,
  label,
  isEmpty,
  hasError,
  tabId,
  panelId,
}: {
  readonly languages: readonly CustomerLocale[];
  readonly shown: CustomerLocale;
  readonly label: string;
  readonly panelId: string;
  onPick(language: CustomerLocale): void;
  isEmpty(language: CustomerLocale): boolean;
  hasError(language: CustomerLocale): boolean;
  tabId(language: CustomerLocale): string;
}): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Tabs
      value={shown}
      onChange={(_event, language: CustomerLocale) => onPick(language)}
      selectionFollowsFocus
      aria-label={label}
      sx={{
        minHeight: 0,
        borderBottom: 'none',
        // MUI clips its root and scroller, which would cut the focus ring off.
        overflow: 'visible',
        '& .MuiTabs-scroller': { overflow: 'visible !important' },
      }}
      slotProps={{
        indicator: { sx: { display: 'none' } },
        list: { sx: { flexWrap: 'wrap', gap: 2 } },
      }}
    >
      {languages.map((language) => {
        const empty = isEmpty(language);
        const wrong = hasError(language);

        // `Tabs` reads `value` off its own children, so the `Tab` stays here.
        return (
          <Tab
            key={language}
            value={language}
            id={tabId(language)}
            aria-controls={panelId}
            label={<TabName language={language} empty={empty} wrong={wrong} />}
            sx={tabStyle(tokens, empty, wrong)}
          />
        );
      })}
    </Tabs>
  );
}

function TabName({
  language,
  empty,
  wrong,
}: {
  readonly language: CustomerLocale;
  readonly empty: boolean;
  readonly wrong: boolean;
}): ReactNode {
  const t = useT();

  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
      {wrong ? <CircleAlert size={14} aria-hidden="true" /> : null}
      <bdi lang={language}>{LOCALE_REGISTRY[language].nativeName}</bdi>
      {empty ? (
        <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>
          {`· ${t('common:translated.empty')}`}
        </Box>
      ) : null}
      {wrong ? (
        <Box component="span" sx={visuallyHidden}>
          {`· ${t('common:translated.hasError')}`}
        </Box>
      ) : null}
    </Box>
  );
}

const tabStyle = (tokens: SemanticTokens, empty: boolean, wrong: boolean) => (theme: Theme) => ({
  minWidth: 0,
  height: 28,
  minHeight: 28,
  padding: '0 10px',
  borderRadius: '6px',
  color: tokens['text.primary'],
  backgroundColor: empty ? 'transparent' : tokens['bg.surface'],
  border: empty
    ? `1px dashed ${tokens['border.strong']}`
    : `1px solid ${tokens[wrong ? 'status.danger' : 'border.default']}`,
  '&.Mui-selected': {
    color: tokens['action.primary'],
    backgroundColor: tokens['action.primary.tint'],
    border: `1px solid ${tokens['action.primary']}`,
    // Forced colours drop the tint, so the width has to say it.
    '@media (forced-colors: active)': { borderWidth: 2 },
  },
  ...(wrong ? { '&, &.Mui-selected': { color: tokens['status.danger.text'] } } : {}),
  [narrow(theme)]: { height: 44, minHeight: 44 },
});

/** What an empty language means for its readers, and the way to start it. */
function EmptyLanguageNote({
  language,
  defaultLanguage,
  canCopy,
  onCopy,
}: {
  readonly language: CustomerLocale;
  readonly defaultLanguage: CustomerLocale;
  readonly canCopy: boolean;
  onCopy(): void;
}): ReactNode {
  const t = useT();
  const text = t(`common:translated.textName.${defaultLanguage}`);

  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 3,
      }}
    >
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {t('common:translated.emptyHint', {
          readers: t(`common:translated.readers.${language}`),
          text,
        })}
      </Typography>
      <Button
        size="small"
        variant="outlined"
        color="secondary"
        startIcon={<Copy size={16} aria-hidden="true" />}
        disabled={!canCopy}
        onClick={onCopy}
        sx={(theme) => ({ [narrow(theme)]: { height: 44 } })}
      >
        {t('common:translated.copy', { text })}
      </Button>
    </Box>
  );
}

/** What `Field` draws around one language's input: its hint, error and count. */
function framing(
  field: TranslatedTextProps,
  language: CustomerLocale,
): Pick<FieldProps, 'hint' | 'error' | 'action'> {
  return {
    hint: field.perLanguage?.[language]?.hint,
    error: field.errors?.[language],
    action: field.action ? (
      field.action(language)
    ) : field.showCount ? (
      <Typography variant="mono" component="span" dir="ltr" sx={{ color: 'text.secondary' }}>
        {`${field.value[language]?.length ?? 0} / ${field.maxLength}`}
      </Typography>
    ) : undefined,
  };
}

function LanguageInput({
  id,
  field,
  language,
  required,
  autoFocus,
  onText,
}: {
  readonly id: string;
  readonly field: TranslatedTextProps;
  readonly language: CustomerLocale;
  readonly required: boolean;
  readonly autoFocus: boolean;
  onText(text: string): void;
}): ReactNode {
  const copy = field.perLanguage?.[language];
  const error = field.errors?.[language];

  return (
    <TextField
      id={id}
      size="small"
      value={field.value[language] ?? ''}
      required={required}
      autoFocus={autoFocus}
      inputRef={field.inputRef}
      disabled={field.disabled ?? false}
      error={error !== undefined}
      multiline={field.multiline ?? false}
      {...(field.multiline ? { minRows: field.rows ?? 3 } : {})}
      placeholder={copy?.placeholder}
      onChange={(event) => onText(event.target.value)}
      slotProps={{
        htmlInput: {
          lang: language,
          dir: copy?.dir ?? LOCALE_REGISTRY[language].dir,
          ...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
          'aria-describedby': fieldDescribedBy(id, { hint: copy?.hint, error }),
        },
      }}
    />
  );
}
