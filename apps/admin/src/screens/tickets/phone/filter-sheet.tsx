import type { CustomFieldDef } from '@helpdock/schemas';
import { Box, Button } from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { activeFilterCount, type WorkspaceFilters } from '../../../tickets/views.js';
import { BottomSheet } from '../../../ui/bottom-sheet.tsx';
import { useChoiceLayer } from '../../../ui/use-history-layer.js';
import { SORT_CHOICES, sortChoice, withSortChoice } from '../../admin/ticketing/view-draft.js';
import { WrittenToField } from '../arrival-filters.tsx';
import { FieldFilterEditor } from '../field-filter-editor.tsx';
import {
  cleared,
  type FilterDirectory,
  type FilterSection,
  useFilterSections,
} from '../filter-sections.js';
import { SheetRow } from './sheet-row.tsx';
import { TOUCH_TARGETS } from './touch.js';

/**
 * Filter and sort in one BottomSheet (`Admin/Mobile-TicketList`, M17-07). The
 * choices are a draft: "Show tickets" writes them to the list's address in the
 * sheet's own history entry, and ✕ or Back leaves the list as it was.
 */

const SORT_LABELS = {
  'updatedAt:desc': 'tickets:sort.menu.updatedAt',
  'createdAt:desc': 'tickets:sort.menu.createdNewest',
  'createdAt:asc': 'tickets:sort.menu.createdOldest',
  'priority:desc': 'tickets:sort.menu.priority',
  'slaDue:asc': 'tickets:sort.menu.slaDue',
} as const;

const sortLabel = (sort: string) => SORT_LABELS[sort as keyof typeof SORT_LABELS];

/** The three sections the board draws as one row. */
const OTHER: ReadonlySet<string> = new Set(['mailbox', 'sla', 'source']);

export function FilterSheet({
  open,
  filters,
  directory,
  fields,
  onApply,
  onClose,
}: {
  readonly open: boolean;
  readonly filters: WorkspaceFilters;
  readonly directory: FilterDirectory;
  /** M14-16: the ticket fields the reader may filter by. */
  readonly fields: readonly CustomFieldDef[];
  onApply(filters: WorkspaceFilters): void;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });
  const [draft, setDraft] = useState(filters);
  const { choice, show, hide } = useChoiceLayer('filter');
  const sections = useFilterSections(draft, directory);

  // Each opening starts from what the list shows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the opening resets the draft.
  useEffect(() => {
    if (open) {
      setDraft(filters);
    }
  }, [open]);

  const summaryOf = (section: FilterSection): string => {
    const on = section.options.filter(
      (option) => option.on && !(section.id === 'source' && option.key === 'all'),
    );
    return on.length === 0 ? t('tickets:phone.any') : list.format(on.map((option) => option.label));
  };
  const group = (section: FilterSection): ReactNode => (
    <Box key={section.id} component="fieldset" sx={{ border: 0, margin: 0, padding: 0 }}>
      <Box
        component="legend"
        sx={{ paddingInline: 4, paddingBlockStart: 3, fontSize: 12, color: 'text.secondary' }}
      >
        {section.label}
      </Box>
      {section.options.map((option) => (
        <SheetRow
          key={option.key}
          label={option.label}
          checked={option.on}
          multiple={section.id !== 'source'}
          onClick={() => {
            setDraft(option.next);
          }}
        />
      ))}
    </Box>
  );

  const rows = sections.filter((section) => !OTHER.has(section.id));
  const others = sections.filter((section) => OTHER.has(section.id));
  const chosen = rows.find((section) => section.id === choice);
  const title =
    choice === 'sort'
      ? t('tickets:sort.label')
      : choice === 'other'
        ? t('tickets:phone.other')
        : choice === 'fields'
          ? t('tickets:phone.fields')
          : (chosen?.label ?? t('tickets:phone.filterAndSort'));

  const body = (): ReactNode => {
    if (choice === 'sort') {
      return SORT_CHOICES.map((sort) => (
        <SheetRow
          key={sort}
          label={t(sortLabel(sort))}
          caption={sort === 'slaDue:asc' ? t('tickets:sort.slaDue.hint') : undefined}
          checked={sortChoice(draft) === sort}
          onClick={() => {
            setDraft(withSortChoice(draft, sort));
          }}
        />
      ));
    }
    if (choice === 'other') {
      return (
        <>
          {others.map(group)}
          {directory.mailboxes.length === 0 ? null : (
            <Box sx={{ padding: 4, ...TOUCH_TARGETS }}>
              <WrittenToField
                value={draft.toAddress}
                onChange={(toAddress) => {
                  setDraft((held) => ({ ...held, toAddress }));
                }}
              />
            </Box>
          )}
        </>
      );
    }
    if (choice === 'fields') {
      return (
        <Box sx={{ padding: 4, ...TOUCH_TARGETS }}>
          <FieldFilterEditor
            fields={fields}
            value={draft.fieldFilter}
            applyLabel={t('tickets:fieldFilters.apply')}
            onChange={(fieldFilter) => {
              setDraft((held) => ({ ...held, fieldFilter }));
            }}
          />
        </Box>
      );
    }
    if (chosen !== undefined) {
      return group(chosen);
    }

    return (
      <>
        <SheetRow
          label={t('tickets:sort.label')}
          opens="sort"
          value={t(sortLabel(sortChoice(draft)))}
          onClick={() => {
            show('sort');
          }}
        />
        {rows.map((section) => (
          <SheetRow
            key={section.id}
            label={section.label}
            opens={section.id}
            value={summaryOf(section)}
            onClick={() => {
              show(section.id);
            }}
          />
        ))}
        <SheetRow
          label={t('tickets:phone.other')}
          opens="other"
          value={
            others.some((section) => summaryOf(section) !== t('tickets:phone.any'))
              ? list.format(
                  others.map(summaryOf).filter((summary) => summary !== t('tickets:phone.any')),
                )
              : draft.toAddress || t('tickets:phone.any')
          }
          onClick={() => {
            show('other');
          }}
        />
        {fields.length === 0 ? null : (
          <SheetRow
            label={t('tickets:phone.fields')}
            opens="fields"
            value={
              draft.fieldFilter.length === 0
                ? t('tickets:phone.any')
                : String(draft.fieldFilter.length)
            }
            onClick={() => {
              show('fields');
            }}
          />
        )}
      </>
    );
  };

  return (
    <BottomSheet
      open={open}
      title={title}
      onClose={onClose}
      onBack={choice === null ? undefined : hide}
      footer={
        choice === null ? (
          <>
            <Button
              variant="outlined"
              disabled={activeFilterCount(draft) === 0}
              onClick={() => {
                setDraft(cleared(draft));
              }}
              sx={{ minHeight: 44 }}
            >
              {t('tickets:phone.clear')}
            </Button>
            <Button
              variant="contained"
              onClick={() => {
                onApply(draft);
              }}
              sx={{ flex: 1, minHeight: 44 }}
            >
              {t('tickets:phone.showTickets')}
            </Button>
          </>
        ) : undefined
      }
    >
      {body()}
    </BottomSheet>
  );
}
