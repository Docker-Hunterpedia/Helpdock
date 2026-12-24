import {
  CUSTOM_FIELD_OPTION_MAX,
  CUSTOM_FIELD_OPTIONS_MAX,
  type CustomFieldTarget,
} from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import { Box, Button, IconButton, InputAdornment, TextField, Typography } from '@mui/material';
import { ArrowDown, ArrowUp, CircleAlert, Plus, Search, X } from 'lucide-react';
import {
  type Dispatch,
  memo,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useId,
  useState,
} from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { SEARCHABLE_OPTIONS_FROM } from '../../../custom-fields/choices.js';
import {
  nextRowId,
  type OptionProblem,
  type OptionRow,
} from '../../../custom-fields/option-rows.js';
import { moveBy } from './reorder.js';

/** The rows the scroll area is tall enough to show at once. */
const VISIBLE_ROWS = 4;
/** Rows are drawn in batches as the list is scrolled: five hundred at once is slow to open. */
const BATCH = 50;

/**
 * The options of a `select` or `multi_select` field: a row per choice with its
 * name, its optional code, Remove and two move buttons (M23-04,
 * `Admin/Ticketing-ContactFields`). From eleven options there is a find box and
 * the rows scroll.
 *
 * **Keyboard first.** `↑` and `↓` inside a row move that option, and the two
 * buttons do the same thing for a pointer. Moving is off while the find box
 * filters, because a move past a hidden row would be invisible.
 *
 * The order matters: it is the order the menu offers, and the api stores the
 * array as it arrives.
 */
export function OptionListEditor({
  rows,
  problems,
  target,
  stored,
  disabled,
  onChange,
}: {
  readonly rows: readonly OptionRow[];
  readonly problems: ReadonlyMap<number, OptionProblem>;
  readonly target: CustomFieldTarget;
  /** Whether the field exists, so a changed name is a rename of stored values. */
  readonly stored: boolean;
  readonly disabled: boolean;
  onChange: Dispatch<SetStateAction<readonly OptionRow[]>>;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(BATCH);
  const [added, setAdded] = useState<number | null>(null);

  const long = rows.length >= SEARCHABLE_OPTIONS_FROM;
  const needle = long ? query.trim().toLowerCase() : '';
  const filtering = needle !== '';
  // A row with something wrong is always drawn, or Save is off for no visible reason.
  const matching = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row, index }) =>
      filtering
        ? problems.has(row.id) ||
          row.name.toLowerCase().includes(needle) ||
          row.code.toLowerCase().includes(needle)
        : index < shown || problems.has(row.id),
    );

  const change = useCallback(
    (id: number, patch: Partial<OptionRow>): void => {
      onChange((held) => held.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    },
    [onChange],
  );
  const remove = useCallback(
    (id: number): void => {
      onChange((held) => held.filter((row) => row.id !== id));
    },
    [onChange],
  );
  const move = useCallback(
    (id: number, offset: number): void => {
      onChange((held) => {
        const ids = held.map((row) => String(row.id));
        const moved = moveBy(ids, String(id), offset);

        return moved === ids
          ? held
          : moved.map((key) => held.find((row) => String(row.id) === key) as OptionRow);
      });
    },
    [onChange],
  );

  const add = (): void => {
    const id = nextRowId(rows);
    setQuery('');
    setShown(rows.length + 1);
    setAdded(id);
    onChange([...rows, { id, name: '', code: '', original: null }]);
  };

  const problemText = (problem: OptionProblem): string => {
    if (problem.field === 'name') {
      return t(`ticketing:customFields.editor.name.${problem.kind}`, { name: problem.name });
    }

    return problem.kind === 'invalid'
      ? t('ticketing:customFields.editor.code.invalid')
      : t('ticketing:customFields.editor.code.used', { code: problem.code, name: problem.by });
  };

  return (
    <Box role="group" aria-labelledby={listId}>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginBlockEnd: '6px',
        }}
      >
        <Typography
          id={listId}
          component="p"
          sx={{ fontSize: 13, fontWeight: 500, lineHeight: '20px' }}
        >
          {t('ticketing:customFields.editor.options')}
        </Typography>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('ticketing:customFields.editor.optionsOf', {
            total: rows.length,
            max: CUSTOM_FIELD_OPTIONS_MAX,
          })}
        </Typography>
      </Box>

      {long ? (
        <TextField
          type="search"
          size="small"
          fullWidth
          value={query}
          placeholder={t('ticketing:customFields.editor.find')}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            // Enter here means "I have typed my search", not "save the field".
            if (event.key === 'Enter') {
              event.preventDefault();
            }
          }}
          slotProps={{
            htmlInput: { 'aria-label': t('ticketing:customFields.editor.find') },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <Search size={16} aria-hidden="true" />
                </InputAdornment>
              ),
            },
          }}
          sx={{ marginBlockEnd: 2 }}
        />
      ) : null}

      {rows.length === 0 ? null : (
        <Box aria-hidden="true" sx={{ display: 'flex', gap: 1, marginBlockEnd: 1 }}>
          <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>
            {t('ticketing:customFields.editor.nameColumn')}
          </Typography>
          {/* The code box and the three buttons after it, so the heading sits over the codes. */}
          <Typography variant="caption" sx={{ width: 180, color: 'text.secondary' }}>
            {t('ticketing:customFields.editor.codeColumn')}
          </Typography>
        </Box>
      )}

      <Box
        onScroll={(event) => {
          const box = event.currentTarget;
          if (!filtering && box.scrollTop + box.clientHeight >= box.scrollHeight - 80) {
            setShown((held) => Math.min(held + BATCH, rows.length));
          }
        }}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          // The padding keeps a focused row's ring from being clipped by the scroll area.
          ...(long ? { maxHeight: 208, overflowY: 'auto', padding: '2px' } : {}),
        }}
      >
        {matching.map(({ row, index }) => {
          const problem = problems.get(row.id);

          return (
            <OptionLine
              key={row.id}
              row={row}
              position={index + 1}
              first={index === 0}
              last={index === rows.length - 1}
              fixed={filtering}
              disabled={disabled}
              autoFocus={row.id === added}
              errorField={problem?.field}
              error={problem === undefined ? undefined : problemText(problem)}
              onChange={change}
              onRemove={remove}
              onMove={move}
            />
          );
        })}
      </Box>

      {long && !filtering ? (
        <Typography
          variant="caption"
          component="p"
          sx={{ color: 'text.secondary', marginBlockStart: 2 }}
        >
          {t('ticketing:customFields.editor.more', { count: rows.length - VISIBLE_ROWS })}
        </Typography>
      ) : null}
      {filtering && matching.length === 0 ? (
        <Typography
          variant="caption"
          component="p"
          role="status"
          sx={{ color: 'text.secondary', marginBlockStart: 2 }}
        >
          {t('common:list.none')}
        </Typography>
      ) : null}

      <Button
        variant="text"
        disabled={disabled || rows.length >= CUSTOM_FIELD_OPTIONS_MAX}
        startIcon={<Plus size={16} aria-hidden="true" />}
        onClick={add}
        sx={{ marginBlockStart: 2 }}
      >
        {t('ticketing:customFields.editor.addOption')}
      </Button>

      <Typography
        variant="caption"
        component="p"
        sx={{ color: tokens['text.secondary'], marginBlockStart: '6px' }}
      >
        {stored
          ? t(`ticketing:customFields.editor.renameHint.${target}`)
          : t('ticketing:customFields.editor.optionsHint')}
      </Typography>
    </Box>
  );
}

const OptionLine = memo(function OptionLine({
  row,
  position,
  first,
  last,
  fixed,
  disabled,
  autoFocus,
  errorField,
  error,
  onChange,
  onRemove,
  onMove,
}: {
  readonly row: OptionRow;
  readonly position: number;
  readonly first: boolean;
  readonly last: boolean;
  /** Moving is off while the list is filtered. */
  readonly fixed: boolean;
  readonly disabled: boolean;
  readonly autoFocus: boolean;
  readonly errorField: 'name' | 'code' | undefined;
  readonly error: string | undefined;
  onChange(id: number, patch: Partial<OptionRow>): void;
  onRemove(id: number): void;
  onMove(id: number, offset: number): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const errorId = useId();
  const name =
    row.name === '' ? t('ticketing:customFields.editor.optionLabel', { position }) : row.name;

  const onArrow = (event: React.KeyboardEvent): void => {
    if (!fixed && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      onMove(row.id, event.key === 'ArrowUp' ? -1 : 1);
    }
  };
  const describe = (field: 'name' | 'code') => ({
    'aria-invalid': errorField === field,
    'aria-describedby': errorField === field ? errorId : undefined,
  });

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <TextField
          value={row.name}
          disabled={disabled}
          size="small"
          autoFocus={autoFocus}
          error={errorField === 'name'}
          onChange={(event) => {
            onChange(row.id, { name: event.target.value });
          }}
          onKeyDown={onArrow}
          slotProps={{
            htmlInput: {
              maxLength: CUSTOM_FIELD_OPTION_MAX,
              dir: 'auto',
              'aria-label': t('ticketing:customFields.editor.optionLabel', { position }),
              ...describe('name'),
            },
          }}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <TextField
          value={row.code}
          disabled={disabled}
          size="small"
          error={errorField === 'code'}
          onChange={(event) => {
            onChange(row.id, { code: event.target.value });
          }}
          onKeyDown={onArrow}
          slotProps={{
            htmlInput: {
              dir: 'ltr',
              style: { ...monoFontStyle },
              'aria-label': t('ticketing:customFields.editor.codeLabel', { name }),
              ...describe('code'),
            },
          }}
          sx={{ width: 76, flexShrink: 0 }}
        />
        <IconButton
          size="small"
          aria-label={t('ticketing:customFields.editor.moveOptionUp', { name })}
          disabled={disabled || fixed || first}
          onClick={() => {
            onMove(row.id, -1);
          }}
        >
          <ArrowUp size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          size="small"
          aria-label={t('ticketing:customFields.editor.moveOptionDown', { name })}
          disabled={disabled || fixed || last}
          onClick={() => {
            onMove(row.id, 1);
          }}
        >
          <ArrowDown size={16} aria-hidden="true" />
        </IconButton>
        <IconButton
          size="small"
          aria-label={t('ticketing:customFields.editor.removeOption', { name })}
          disabled={disabled}
          onClick={() => {
            onRemove(row.id);
          }}
        >
          <X size={16} aria-hidden="true" />
        </IconButton>
      </Box>
      {error === undefined ? null : (
        <Typography
          id={errorId}
          role="alert"
          variant="caption"
          component="p"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            marginBlockStart: 1,
            color: tokens['status.danger.text'],
          }}
        >
          <CircleAlert size={14} aria-hidden="true" />
          {error}
        </Typography>
      )}
    </Box>
  );
});
