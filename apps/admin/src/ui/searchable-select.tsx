import { monoFontStyle } from '@helpdock/ui';
import {
  Autocomplete,
  Box,
  Chip,
  InputAdornment,
  Paper,
  type PaperProps,
  TextField,
  Typography,
} from '@mui/material';
import { Search } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useT } from '../app/i18n.js';
import { type Choice, filterChoices } from '../custom-fields/choices.js';

/**
 * A choice picked by typing (DESIGN §6.1 SearchableSelect): the option select
 * of a long list and the Country select are both this, one value or several.
 *
 * Rows are plain `li`s styled from the list around them, so five hundred of
 * them cost five hundred elements and not five hundred style objects.
 */

interface CommonProps {
  readonly id: string;
  /** The control's name, where no `<label for={id}>` gives it one. */
  readonly label?: string | undefined;
  readonly choices: readonly Choice[];
  readonly disabled?: boolean | undefined;
  readonly invalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
  readonly placeholder?: string | undefined;
  /** Under the list, such as "64 options". */
  readonly caption?: string | undefined;
}

const LISTBOX_SX = {
  '& li': { display: 'flex', gap: 3, fontSize: 14 },
  // The code sits at the far end of the row. An auto margin, because MUI's own
  // option style sets how the row is justified and wins over ours.
  '& [data-code]': {
    ...monoFontStyle,
    marginInlineStart: 'auto',
    fontSize: 12,
    color: 'text.secondary',
    flexShrink: 0,
  },
} as const;

const row = (
  { key, ...props }: React.HTMLAttributes<HTMLLIElement> & { key: React.Key },
  choice: Choice,
) => (
  <li key={key} {...props}>
    <bdi>{choice.label}</bdi>
    {choice.code === null ? null : (
      // The direction is on the text: on the span it would turn its auto margin around.
      <span data-code="">
        <bdi dir="ltr">{choice.code}</bdi>
      </span>
    )}
  </li>
);

/** A stored value the list no longer holds is still drawn, under its own text. */
const choiceFor = (choices: readonly Choice[], value: string): Choice =>
  choices.find((choice) => choice.value === value) ?? {
    value,
    label: value,
    code: null,
    terms: [value.toLowerCase()],
  };

const useListProps = (caption: string | undefined) => {
  const t = useT();
  const PaperWithCaption = useMemo(
    () =>
      function ListPaper({ children, ...props }: PaperProps) {
        return (
          // A menu is elevation 2 (DESIGN §6.1); the autocomplete's default is 1.
          <Paper {...props} elevation={2}>
            {children}
            {caption === undefined ? null : (
              <Typography
                variant="caption"
                component="p"
                sx={{ color: 'text.secondary', paddingInline: 4, paddingBlock: 2 }}
              >
                {caption}
              </Typography>
            )}
          </Paper>
        );
      },
    [caption],
  );

  return {
    autoHighlight: true,
    clearText: t('common:list.clear'),
    closeText: t('common:list.close'),
    openText: t('common:list.open'),
    noOptionsText: t('common:list.none'),
    filterOptions: (options: Choice[], state: { inputValue: string }) =>
      filterChoices(options, state.inputValue),
    getOptionLabel: (choice: Choice) => choice.label,
    isOptionEqualToValue: (choice: Choice, value: Choice) => choice.value === value.value,
    renderOption: row,
    slots: { paper: PaperWithCaption },
    slotProps: { listbox: { sx: LISTBOX_SX } },
  };
};

const searchIcon = (
  <InputAdornment position="start">
    <Search size={16} aria-hidden="true" />
  </InputAdornment>
);

export function SearchableSelect({
  id,
  label,
  choices,
  value,
  disabled = false,
  invalid = false,
  describedBy,
  placeholder,
  caption,
  onChange,
}: CommonProps & {
  /** Empty for nothing chosen. */
  readonly value: string;
  onChange(next: string): void;
}): ReactNode {
  const list = useListProps(caption);

  return (
    <Autocomplete
      id={id}
      size="small"
      {...list}
      disabled={disabled}
      options={choices as Choice[]}
      value={value === '' ? null : choiceFor(choices, value)}
      onChange={(_event, next) => {
        onChange(next?.value ?? '');
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          error={invalid}
          {...(placeholder === undefined ? {} : { placeholder })}
          slotProps={{
            ...params.slotProps,
            input: { ...params.slotProps.input, startAdornment: searchIcon },
            htmlInput: {
              ...params.slotProps.htmlInput,
              ...(label === undefined ? {} : { 'aria-label': label }),
              'aria-invalid': invalid,
              'aria-describedby': describedBy,
              dir: 'auto',
            },
          }}
        />
      )}
    />
  );
}

export function SearchableMultiSelect({
  id,
  label,
  choices,
  values,
  disabled = false,
  invalid = false,
  describedBy,
  placeholder,
  caption,
  onChange,
}: CommonProps & {
  readonly values: readonly string[];
  onChange(next: string[]): void;
}): ReactNode {
  const list = useListProps(caption);

  return (
    <Autocomplete
      id={id}
      multiple
      size="small"
      {...list}
      disableCloseOnSelect
      disabled={disabled}
      options={choices as Choice[]}
      value={values.map((value) => choiceFor(choices, value))}
      onChange={(_event, next) => {
        onChange(next.map((choice) => choice.value));
      }}
      renderValue={(held, getItemProps) =>
        held.map((choice, index) => {
          const { key, ...chipProps } = getItemProps({ index });

          return (
            <Chip
              key={key}
              size="small"
              label={<Box component="bdi">{choice.label}</Box>}
              {...chipProps}
            />
          );
        })
      }
      renderInput={(params) => (
        <TextField
          {...params}
          error={invalid}
          {...(placeholder === undefined || values.length > 0 ? {} : { placeholder })}
          slotProps={{
            ...params.slotProps,
            htmlInput: {
              ...params.slotProps.htmlInput,
              ...(label === undefined ? {} : { 'aria-label': label }),
              'aria-invalid': invalid,
              'aria-describedby': describedBy,
              dir: 'auto',
            },
          }}
        />
      )}
    />
  );
}
