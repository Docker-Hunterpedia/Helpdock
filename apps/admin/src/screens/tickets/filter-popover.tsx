import type {
  CustomFieldDef,
  Department,
  TagSummary,
  TicketMailbox,
  TicketStatus,
} from '@helpdock/schemas';
import { Box, Button, Chip, Popover, Typography } from '@mui/material';
import { Fragment, type ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { activeFilterCount, type WorkspaceFilters } from '../../tickets/views.js';
import { WrittenToField } from './arrival-filters.tsx';
import { FieldFilterEditor } from './field-filter-editor.tsx';
import { cleared, useFilterSections } from './filter-sections.js';

/**
 * The Filter button's popover: state, status, priority, assignee, department,
 * tags and SLA, each a row of toggle chips.
 *
 * There is no Apply button. Every choice is written straight into the query
 * string and the list re-reads, which is the same rule the contact screens
 * follow — the URL is the state, so a filtered list is a link a colleague can
 * open and the back button steps through what somebody looked at. On a saved
 * view the change is what raises "Filters changed" (M1-05).
 *
 * Assignee offers two values that are not people: "Assigned to me" and
 * "Unassigned". They are values of the same filter rather than switches of
 * their own, because `assigneeId` is one parameter and two switches would let
 * a person ask for both at once and get nothing. "Me" is sent as `me`, which
 * the api reads as whoever is asking — so a view saved from it means the same
 * to everybody who opens it.
 */

function Group({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Box component="fieldset" sx={{ border: 0, margin: 0, padding: 0 }}>
      <Typography component="legend" variant="caption" sx={{ color: 'text.secondary' }}>
        {label}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, marginBlockStart: 2 }}>{children}</Box>
    </Box>
  );
}

function FilterChip({
  label,
  on,
  onToggle,
}: {
  readonly label: string;
  readonly on: boolean;
  onToggle(): void;
}): ReactNode {
  return (
    <Chip
      size="small"
      label={label}
      variant={on ? 'filled' : 'outlined'}
      onClick={onToggle}
      // A chip is a button to the keyboard and a switch to a screen reader:
      // what it says is whether this filter is on, not that it can be pressed.
      role="switch"
      aria-checked={on}
    />
  );
}

export function FilterPopover({
  anchorEl,
  filters,
  statuses,
  departments,
  tags,
  staff,
  fields,
  mailboxes,
  viewerId,
  onChange,
  onClose,
}: {
  readonly anchorEl: HTMLElement | null;
  readonly filters: WorkspaceFilters;
  readonly statuses: readonly TicketStatus[];
  readonly departments: readonly Department[];
  readonly tags: readonly TagSummary[];
  readonly staff: readonly { readonly userId: string; readonly name: string }[];
  /** M14-16: the ticket fields the reader may filter by. */
  readonly fields: readonly CustomFieldDef[];
  /** M14-26: the brand's mailboxes. */
  readonly mailboxes: readonly TicketMailbox[];
  readonly viewerId: string;
  onChange(filters: WorkspaceFilters): void;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const sections = useFilterSections(filters, {
    statuses,
    departments,
    tags,
    staff,
    mailboxes,
    viewerId,
  });

  return (
    <Popover
      open={anchorEl !== null}
      anchorEl={anchorEl}
      onClose={onClose}
      // Centred rather than anchored to an edge: MUI's origins are physical,
      // and centre is the one value that means the same in both directions.
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      transformOrigin={{ vertical: 'top', horizontal: 'center' }}
      slotProps={{ paper: { sx: { width: 520, maxWidth: 'calc(100vw - 32px)', padding: 4 } } }}
    >
      <Box
        component="section"
        aria-label={t('tickets:filters.title')}
        sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}
      >
        {sections.map((section) => (
          <Fragment key={section.id}>
            <Group label={section.label}>
              {section.options.map((option) => (
                <FilterChip
                  key={option.key}
                  label={option.label}
                  on={option.on}
                  onToggle={() => {
                    onChange(option.next);
                  }}
                />
              ))}
            </Group>
            {section.id === 'mailbox' ? (
              <WrittenToField
                value={filters.toAddress}
                onChange={(toAddress) => {
                  onChange({ ...filters, toAddress });
                }}
              />
            ) : null}
          </Fragment>
        ))}

        {fields.length === 0 ? null : (
          <Box component="fieldset" sx={{ border: 0, margin: 0, padding: 0 }}>
            <Typography component="legend" variant="caption" sx={{ color: 'text.secondary' }}>
              {t('tickets:fieldFilters.legend')}
            </Typography>
            <Box sx={{ marginBlockStart: 2 }}>
              <FieldFilterEditor
                fields={fields}
                value={filters.fieldFilter}
                applyLabel={t('tickets:fieldFilters.apply')}
                onChange={(fieldFilter) => {
                  onChange({ ...filters, fieldFilter });
                }}
              />
            </Box>
          </Box>
        )}

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
          <Button
            variant="text"
            size="small"
            disabled={activeFilterCount(filters) === 0}
            onClick={() => {
              onChange(cleared(filters));
            }}
          >
            {t('tickets:filters.clear')}
          </Button>
        </Box>
      </Box>
    </Popover>
  );
}
