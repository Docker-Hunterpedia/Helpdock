import type { CustomFieldDef } from '@helpdock/schemas';
import { Checkbox, MenuItem, TextField } from '@mui/material';
import type { ReactNode } from 'react';
import { isSearchableChoice } from '../../custom-fields/choices.js';
import type { CustomDraft } from '../../tickets/custom-values.js';
import { LinkInput, PersonSelect } from '../tickets/custom-field-values.tsx';
import { CountrySelect, OptionMultiSelect, OptionSelect } from './choice-controls.tsx';

export interface EditorProps {
  readonly def: CustomFieldDef;
  readonly id: string;
  readonly label: string;
  readonly draft: CustomDraft;
  readonly disabled: boolean;
  readonly refused: boolean;
  readonly described: string | undefined;
  /** The "nothing chosen" option of a select. */
  readonly none: string;
  onDraft(next: CustomDraft): void;
  /** Save this state: on blur for what is typed, on change for what is chosen. */
  onCommit(next: CustomDraft): void;
}

/**
 * One control per type: the details panel, the close gate, the bulk bar's Field
 * dialog (M14-04) and the contact form (M23-01) draw the same ones.
 */
export function editorFor(props: EditorProps): ReactNode {
  const { def, id, label, draft, disabled, refused, described, none, onDraft, onCommit } = props;
  const aria = { 'aria-invalid': refused, 'aria-describedby': described };

  switch (def.type) {
    case 'checkbox':
      return (
        <Checkbox
          id={id}
          checked={draft === true}
          disabled={disabled}
          onChange={(event) => {
            onDraft(event.target.checked);
            onCommit(event.target.checked);
          }}
          slotProps={{ input: aria }}
          sx={{ justifySelf: 'start', padding: 0 }}
        />
      );

    case 'country':
      return (
        <CountrySelect
          id={id}
          label={label}
          value={typeof draft === 'string' ? draft : ''}
          disabled={disabled}
          invalid={refused}
          describedBy={described}
          onChange={(next) => {
            onDraft(next);
            onCommit(next);
          }}
        />
      );

    case 'select':
      if (isSearchableChoice(def)) {
        return (
          <OptionSelect
            def={def}
            id={id}
            label={label}
            value={typeof draft === 'string' ? draft : ''}
            disabled={disabled}
            invalid={refused}
            describedBy={described}
            onChange={(next) => {
              onDraft(next);
              onCommit(next);
            }}
          />
        );
      }

      return (
        <TextField
          id={id}
          select
          size="small"
          disabled={disabled}
          error={refused}
          value={typeof draft === 'string' ? draft : ''}
          onChange={(event) => {
            onDraft(event.target.value);
            onCommit(event.target.value);
          }}
          slotProps={{
            select: {
              displayEmpty: true,
              SelectDisplayProps: { 'aria-label': label, ...aria },
            },
          }}
        >
          <MenuItem value="">{none}</MenuItem>
          {def.options.map((option) => (
            <MenuItem key={option} value={option}>
              {option}
            </MenuItem>
          ))}
        </TextField>
      );

    case 'multi_select':
      return (
        <OptionMultiSelect
          def={def}
          id={id}
          values={Array.isArray(draft) ? draft : []}
          disabled={disabled}
          invalid={refused}
          describedBy={described}
          onChange={(next) => {
            onDraft(next);
            onCommit(next);
          }}
        />
      );

    case 'person':
      return (
        <PersonSelect
          id={id}
          value={typeof draft === 'string' ? draft : ''}
          disabled={disabled}
          describedBy={described}
          invalid={refused}
          label={label}
          onChange={(next) => {
            onDraft(next);
            onCommit(next);
          }}
        />
      );

    case 'long_text':
      return (
        <TextField
          id={id}
          size="small"
          multiline
          minRows={3}
          maxRows={8}
          disabled={disabled}
          value={typeof draft === 'string' ? draft : ''}
          error={refused}
          onChange={(event) => {
            onDraft(event.target.value);
          }}
          onBlur={(event) => {
            onCommit(event.target.value);
          }}
          slotProps={{ htmlInput: aria }}
        />
      );

    case 'link':
      return (
        <LinkInput
          id={id}
          label={label}
          value={typeof draft === 'string' ? draft : ''}
          disabled={disabled}
          invalid={refused}
          describedBy={described}
          onDraft={onDraft}
          onCommit={onCommit}
        />
      );

    default:
      return (
        <TextField
          id={id}
          size="small"
          disabled={disabled}
          type={def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : 'text'}
          value={typeof draft === 'string' ? draft : ''}
          error={refused}
          onChange={(event) => {
            onDraft(event.target.value);
          }}
          onBlur={(event) => {
            onCommit(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              (event.target as HTMLInputElement).blur();
            }
          }}
          slotProps={{
            // Numbers, days and addresses stay left to right in an Arabic desk.
            htmlInput: { ...aria, dir: def.type === 'text' ? 'auto' : 'ltr' },
          }}
        />
      );
  }
}
