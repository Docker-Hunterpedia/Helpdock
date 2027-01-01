import type {
  Department,
  TagSummary,
  TicketMailbox,
  TicketStatus,
  TicketSystemState,
} from '@helpdock/schemas';
import { ticketPrioritySchema, ticketSystemStateSchema } from '@helpdock/schemas';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { usePriorityLabel } from '../../ticketing/priority-labels.tsx';
import { EMPTY_FILTERS, type WorkspaceFilters } from '../../tickets/views.js';
import { statusName } from './format.js';

/**
 * The filters as groups of switches, which the Filter popover draws as chips
 * and the phone's filter sheet as rows (M17-07). One list, so neither offers a
 * filter the other lacks.
 */
export interface FilterOption {
  readonly key: string;
  readonly label: string;
  readonly on: boolean;
  /** The filters with this switch flipped. */
  readonly next: WorkspaceFilters;
}

export type FilterSectionId =
  | 'state'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'department'
  | 'tags'
  | 'mailbox'
  | 'sla'
  | 'source';

export interface FilterSection {
  readonly id: FilterSectionId;
  readonly label: string;
  readonly options: readonly FilterOption[];
}

export interface FilterDirectory {
  readonly statuses: readonly TicketStatus[];
  readonly departments: readonly Department[];
  readonly tags: readonly TagSummary[];
  readonly staff: readonly { readonly userId: string; readonly name: string }[];
  /** M14-26: the brand's mailboxes. */
  readonly mailboxes: readonly TicketMailbox[];
  readonly viewerId: string;
}

/** Clearing keeps the order: it is not a filter, and the list header shows it. */
export const cleared = (filters: WorkspaceFilters): WorkspaceFilters => ({
  ...EMPTY_FILTERS,
  q: filters.q,
  sort: filters.sort,
  direction: filters.direction,
});

const toggle = <T>(values: readonly T[], value: T): readonly T[] =>
  values.includes(value) ? values.filter((member) => member !== value) : [...values, value];

/** A group with nothing to choose from (no departments, tags or mailboxes) is left out. */
export function useFilterSections(
  filters: WorkspaceFilters,
  { statuses, departments, tags, staff, mailboxes, viewerId }: FilterDirectory,
): readonly FilterSection[] {
  const t = useT();
  const priorityLabel = usePriorityLabel();
  const { locale } = usePreferences();

  const many = <K extends 'statusId' | 'departmentId' | 'tagIds' | 'mailboxId' | 'assigneeId'>(
    field: K,
    id: string,
    label: string,
  ): FilterOption => ({
    key: id,
    label,
    on: filters[field].includes(id),
    next: { ...filters, [field]: toggle<string>(filters[field], id) },
  });
  const source = (key: string, label: string, value: boolean | undefined): FilterOption => ({
    key,
    label,
    on: filters.imported === value,
    next: {
      ...filters,
      // "All sources" is not a switch: pressing it again changes nothing.
      imported: filters.imported === value ? undefined : value,
    },
  });

  const sections: readonly FilterSection[] = [
    {
      id: 'state',
      label: t('tickets:filters.state'),
      options: ticketSystemStateSchema.options.map((state: TicketSystemState) => ({
        key: state,
        label: t(`tickets:filters.states.${state}`),
        on: filters.systemState.includes(state),
        next: { ...filters, systemState: toggle(filters.systemState, state) },
      })),
    },
    {
      id: 'status',
      label: t('tickets:filters.status'),
      options: statuses.map((status) => many('statusId', status.id, statusName(status, locale))),
    },
    {
      id: 'priority',
      label: t('tickets:filters.priority'),
      options: ticketPrioritySchema.options.map((priority) => ({
        key: priority,
        label: priorityLabel(priority),
        on: filters.priority.includes(priority),
        next: { ...filters, priority: toggle(filters.priority, priority) },
      })),
    },
    {
      id: 'assignee',
      label: t('tickets:filters.assignee'),
      options: [
        many('assigneeId', 'me', t('tickets:filters.me')),
        many('assigneeId', 'unassigned', t('tickets:filters.unassigned')),
        ...staff
          .filter((member) => member.userId !== viewerId)
          .map((member) => many('assigneeId', member.userId, member.name)),
      ],
    },
    {
      id: 'department',
      label: t('tickets:filters.department'),
      options: departments.map((row) => many('departmentId', row.id, row.name)),
    },
    {
      id: 'tags',
      label: t('tickets:filters.tags'),
      options: tags.map((tag) =>
        many('tagIds', tag.id, locale === 'ar' && tag.nameAr !== null ? tag.nameAr : tag.name),
      ),
    },
    {
      id: 'mailbox',
      label: t('tickets:filters.mailbox'),
      options: mailboxes.map((mailbox) => many('mailboxId', mailbox.id, mailbox.address)),
    },
    {
      id: 'sla',
      label: t('tickets:filters.sla'),
      options: [
        {
          key: 'overdue',
          label: t('tickets:filters.overdue'),
          on: filters.overdue,
          next: { ...filters, overdue: !filters.overdue },
        },
      ],
    },
    {
      id: 'source',
      label: t('tickets:filters.source'),
      options: [
        {
          ...source('all', t('tickets:filters.allSources'), undefined),
          next: { ...filters, imported: undefined },
        },
        source('imported', t('tickets:filters.imported'), true),
        source('native', t('tickets:filters.native'), false),
      ],
    },
  ];

  return sections.filter((section) => section.options.length > 0);
}
