import type { Locale } from '@helpdock/i18n';
import type {
  TicketChannel,
  TicketFieldFilter,
  TicketPriority,
  TicketSort,
  TicketSortDirection,
  TicketSystemState,
  TicketView,
  TicketViewFilters,
  TicketViewFiltersInput,
} from '@helpdock/schemas';
import { ticketFieldFilterSchema } from '@helpdock/schemas';
import type { TicketQuery } from './api.js';

/**
 * Saved views on the client (M1-05): what a view resolves to, and how the URL
 * carries a view and the filters somebody changed on top of it.
 *
 * **A view is a list query with a name**, and its filters are the list's own
 * query schema, so resolving one is a copy: nothing is computed here that the
 * api does not compute again. `me` and `overdue` travel as they are and the
 * api evaluates them for the reader.
 *
 * **The URL is the state.** `?view=<id>` names the view. Changing a filter on
 * it writes the *whole* resulting filter set into the query string with
 * `custom=1`, so a changed view is still a link a colleague can open, "Filters
 * changed" is a comparison of the URL against the saved view, and Reset is
 * dropping the filter parameters. `?view=all` is the unfiltered desk, and no
 * `view` at all is the first view of the sidebar.
 */

export const ALL_VIEW = 'all';

export type SnoozedFilter = 'exclude' | 'only' | 'include';

/** Every filter the workspace carries, whether it came from a view or from the URL. */
export interface WorkspaceFilters {
  readonly statusId: readonly string[];
  readonly systemState: readonly TicketSystemState[];
  readonly priority: readonly TicketPriority[];
  /** People, `unassigned`, or `me`. */
  readonly assigneeId: readonly string[];
  readonly departmentId: readonly string[];
  readonly tagIds: readonly string[];
  readonly channel: readonly TicketChannel[];
  /** M14-26. The mailboxes the ticket arrived at (any of). */
  readonly mailboxId: readonly string[];
  /** M14-26. The address the customer wrote to, exactly; empty is no filter. */
  readonly toAddress: string;
  readonly overdue: boolean;
  readonly imported?: boolean | undefined;
  /** M14-16. Filters on ticket custom fields; all of them have to match. */
  readonly fieldFilter: readonly TicketFieldFilter[];
  /** M14-02. Snoozed tickets are left out unless a view (Snoozed) or the URL asks for them. */
  readonly snoozed: SnoozedFilter;
  readonly q: string;
  readonly sort: TicketSort;
  readonly direction: TicketSortDirection;
}

export const EMPTY_FILTERS: WorkspaceFilters = {
  statusId: [],
  systemState: [],
  priority: [],
  assigneeId: [],
  departmentId: [],
  tagIds: [],
  channel: [],
  mailboxId: [],
  toAddress: '',
  overdue: false,
  imported: undefined,
  fieldFilter: [],
  snoozed: 'exclude',
  q: '',
  sort: 'updatedAt',
  direction: 'desc',
};

/** The live states: everything not closed, which is what "open" means at a desk. */
export const LIVE_STATES: readonly TicketSystemState[] = ['open', 'on_hold', 'escalated'];

/** A saved view's filters as the workspace holds them. */
export const filtersOfView = (filters: TicketViewFilters): WorkspaceFilters => ({
  statusId: filters.statusId ?? [],
  systemState: filters.systemState ?? [],
  priority: filters.priority ?? [],
  assigneeId: filters.assigneeId ?? [],
  departmentId: filters.departmentId ?? [],
  // One filter, two spellings on the wire (M1-06); one here.
  tagIds: [...new Set([...(filters.tagId ?? []), ...(filters.tagIds ?? [])])],
  channel: filters.channel ?? [],
  mailboxId: filters.mailboxId ?? [],
  toAddress: filters.toAddress ?? '',
  overdue: filters.overdue ?? false,
  imported: filters.imported,
  fieldFilter: filters.fieldFilter ?? [],
  snoozed: filters.snoozed ?? 'exclude',
  q: filters.q ?? '',
  sort: filters.sort,
  direction: filters.direction,
});

const some = <T>(values: readonly T[]): T[] | undefined =>
  values.length === 0 ? undefined : [...values];

/** What a view saves: every filter that is on, and the order. */
export const viewFiltersOf = (filters: WorkspaceFilters): TicketViewFiltersInput => {
  const saved: Record<string, unknown> = {
    statusId: some(filters.statusId),
    systemState: some(filters.systemState),
    priority: some(filters.priority),
    assigneeId: some(filters.assigneeId),
    departmentId: some(filters.departmentId),
    tagIds: some(filters.tagIds),
    channel: some(filters.channel),
    mailboxId: some(filters.mailboxId),
    toAddress: filters.toAddress === '' ? undefined : filters.toAddress,
    overdue: filters.overdue ? true : undefined,
    imported: filters.imported,
    fieldFilter: some(filters.fieldFilter),
    snoozed: filters.snoozed === 'exclude' ? undefined : filters.snoozed,
    q: filters.q === '' ? undefined : filters.q,
    sort: filters.sort,
    direction: filters.direction,
  };

  return Object.fromEntries(
    Object.entries(saved).filter(([, value]) => value !== undefined),
  ) as TicketViewFiltersInput;
};

/** What the list is asked for. The api's defaults are left to the api. */
export const queryOf = (filters: WorkspaceFilters): TicketQuery => {
  const { sort, direction, ...rest } = viewFiltersOf(filters);

  return {
    ...rest,
    ...(sort === EMPTY_FILTERS.sort ? {} : { sort }),
    ...(direction === EMPTY_FILTERS.direction ? {} : { direction }),
  } as TicketQuery;
};

// ------------------------------------------------------------------ the URL

/** Short names, because they are what a person sees in a link they paste. */
const PARAM = {
  statusId: 'status',
  systemState: 'state',
  priority: 'priority',
  assigneeId: 'assignee',
  departmentId: 'department',
  tagIds: 'tag',
  channel: 'channel',
  mailboxId: 'mailbox',
} as const;

/** One `field=<json>` per custom-field filter (M14-16). */
const FIELD = 'field';
const TO_ADDRESS = 'to';
const OVERDUE = 'overdue';
const IMPORTED = 'imported';
const SNOOZED = 'snoozed';
const SORT = 'sort';
const DIRECTION = 'dir';
const SEARCH = 'q';
/** Present when the URL's filters replace the view's rather than being empty. */
export const CUSTOM = 'custom';

const SORTS: readonly TicketSort[] = ['updatedAt', 'createdAt', 'number', 'priority', 'slaDue'];

/**
 * The custom-field filters a link carries. A parameter that is not JSON, or
 * not a filter the api's schema knows, is dropped rather than raising: a link
 * edited by hand opens an unfiltered list instead of a broken page.
 */
const fieldFiltersFromParams = (params: URLSearchParams): TicketFieldFilter[] =>
  params.getAll(FIELD).flatMap((raw) => {
    try {
      const parsed = ticketFieldFilterSchema.safeParse(JSON.parse(raw));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });

/** The filters as the query string carries them. */
export const filtersFromParams = (params: URLSearchParams): WorkspaceFilters => {
  const sort = params.get(SORT);
  return {
    statusId: params.getAll(PARAM.statusId),
    systemState: params.getAll(PARAM.systemState) as TicketSystemState[],
    priority: params.getAll(PARAM.priority) as TicketPriority[],
    assigneeId: params.getAll(PARAM.assigneeId),
    departmentId: params.getAll(PARAM.departmentId),
    tagIds: params.getAll(PARAM.tagIds),
    channel: params.getAll(PARAM.channel) as TicketChannel[],
    mailboxId: params.getAll(PARAM.mailboxId),
    toAddress: params.get(TO_ADDRESS) ?? '',
    overdue: params.get(OVERDUE) === '1',
    imported:
      params.get(IMPORTED) === '1' ? true : params.get(IMPORTED) === '0' ? false : undefined,
    fieldFilter: fieldFiltersFromParams(params),
    snoozed:
      params.get(SNOOZED) === 'only' || params.get(SNOOZED) === 'include'
        ? (params.get(SNOOZED) as SnoozedFilter)
        : 'exclude',
    q: params.get(SEARCH) ?? '',
    sort: SORTS.includes(sort as TicketSort) ? (sort as TicketSort) : EMPTY_FILTERS.sort,
    direction: params.get(DIRECTION) === 'asc' ? 'asc' : 'desc',
  };
};

/** `params` without any filter, keeping the view and anything else it carried. */
export const withoutFilters = (params: URLSearchParams): URLSearchParams => {
  const next = new URLSearchParams(params);
  for (const key of [
    ...Object.values(PARAM),
    TO_ADDRESS,
    OVERDUE,
    IMPORTED,
    FIELD,
    SNOOZED,
    SORT,
    DIRECTION,
    SEARCH,
    CUSTOM,
  ]) {
    next.delete(key);
  }

  return next;
};

/** `params` carrying exactly `filters`, marked as replacing the view's. */
export const withFilters = (
  params: URLSearchParams,
  filters: WorkspaceFilters,
): URLSearchParams => {
  const next = withoutFilters(params);
  for (const [field, key] of Object.entries(PARAM) as [keyof typeof PARAM, string][]) {
    for (const value of filters[field]) {
      next.append(key, value);
    }
  }
  if (filters.toAddress !== '') {
    next.set(TO_ADDRESS, filters.toAddress);
  }
  if (filters.overdue) {
    next.set(OVERDUE, '1');
  }
  if (filters.imported !== undefined) next.set(IMPORTED, filters.imported ? '1' : '0');
  for (const filter of filters.fieldFilter) {
    next.append(FIELD, JSON.stringify(filter));
  }
  if (filters.snoozed !== 'exclude') {
    next.set(SNOOZED, filters.snoozed);
  }
  if (filters.q !== '') {
    next.set(SEARCH, filters.q);
  }
  if (filters.sort !== EMPTY_FILTERS.sort) {
    next.set(SORT, filters.sort);
  }
  if (filters.direction !== EMPTY_FILTERS.direction) {
    next.set(DIRECTION, filters.direction);
  }
  next.set(CUSTOM, '1');

  return next;
};

const canonical = (filter: TicketFieldFilter): string => {
  // `any_of` is a set: the same options in another order are the same question.
  const same = filter.op === 'any_of' ? { ...filter, values: [...filter.values].sort() } : filter;
  return JSON.stringify(Object.entries(same).sort(([a], [b]) => a.localeCompare(b)));
};

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && new Set([...left, ...right]).size === new Set(left).size;

/** Whether two filter sets ask for the same tickets in the same order. */
export const sameFilters = (left: WorkspaceFilters, right: WorkspaceFilters): boolean =>
  sameSet(left.statusId, right.statusId) &&
  sameSet(left.systemState, right.systemState) &&
  sameSet(left.priority, right.priority) &&
  sameSet(left.assigneeId, right.assigneeId) &&
  sameSet(left.departmentId, right.departmentId) &&
  sameSet(left.tagIds, right.tagIds) &&
  sameSet(left.channel, right.channel) &&
  sameSet(left.mailboxId, right.mailboxId) &&
  left.toAddress === right.toAddress &&
  left.overdue === right.overdue &&
  left.imported === right.imported &&
  sameSet(left.fieldFilter.map(canonical), right.fieldFilter.map(canonical)) &&
  left.snoozed === right.snoozed &&
  left.q === right.q &&
  left.sort === right.sort &&
  left.direction === right.direction;

// ---------------------------------------------------------------- resolving

/** The views the sidebar draws: shared first in the brand's order, then "Mine". */
export const sidebarViews = (
  views: readonly TicketView[],
): { readonly shared: readonly TicketView[]; readonly mine: readonly TicketView[] } => ({
  shared: views.filter((view) => view.visibility.kind !== 'personal' && !view.hidden),
  mine: views.filter((view) => view.visibility.kind === 'personal'),
});

/** The view a workspace opens on when the URL names none: the first in the sidebar. */
export const defaultView = (views: readonly TicketView[]): TicketView | null => {
  const { shared, mine } = sidebarViews(views);

  return shared[0] ?? mine[0] ?? null;
};

export interface ResolvedWorkspace {
  /** The view the URL names, or null for the whole desk. */
  readonly view: TicketView | null;
  readonly filters: WorkspaceFilters;
  /** The URL's filters replace the view's and ask for something else. */
  readonly changed: boolean;
}

/**
 * What the list shows: the view the URL names, and either its own filters or
 * the ones the URL replaced them with. A view id the reader cannot see — a
 * link from somebody else's personal view — falls back to the whole desk,
 * filtered by whatever the link carried.
 */
export const resolveWorkspace = (
  views: readonly TicketView[],
  params: URLSearchParams,
): ResolvedWorkspace => {
  const id = params.get('view');
  const view =
    id === ALL_VIEW
      ? null
      : id === null
        ? defaultView(views)
        : (views.find((candidate) => candidate.id === id) ?? null);

  if (view === null) {
    return { view, filters: filtersFromParams(params), changed: false };
  }

  const saved = filtersOfView(view.filters);
  if (!params.has(CUSTOM)) {
    return { view, filters: saved, changed: false };
  }

  const filters = filtersFromParams(params);
  return { view, filters, changed: !sameFilters(filters, saved) };
};

/** A view's name in the reader's language, falling back to the one it was given. */
export const viewLabel = (view: TicketView, locale: Locale): string =>
  locale === 'ar' && view.nameAr !== null && view.nameAr !== '' ? view.nameAr : view.name;

/** How many chips a filter set has on, for the count beside the Filter button. */
export const activeFilterCount = (filters: WorkspaceFilters): number =>
  filters.statusId.length +
  filters.systemState.length +
  filters.priority.length +
  filters.assigneeId.length +
  filters.departmentId.length +
  filters.tagIds.length +
  filters.channel.length +
  filters.mailboxId.length +
  (filters.toAddress === '' ? 0 : 1) +
  filters.fieldFilter.length +
  (filters.overdue ? 1 : 0) +
  (filters.imported === undefined ? 0 : 1);

// ------------------------------------------------------------------ intents

/**
 * Something the sidebar or a shortcut asks the workspace to do once it is on
 * screen: open the filters of the view it named ("Edit filters"), the "Save
 * as a view" dialog (the + beside Views), the new-ticket dialog (`c`) or the
 * list's search box (`/`, M14-01). The workspace acts on it and drops it from
 * the URL, so a reload or the back button never opens a dialog by itself.
 */
export const INTENT = 'intent';
const INTENTS = ['filters', 'save', 'new', 'search'] as const;
export type WorkspaceIntent = (typeof INTENTS)[number];

export const intentOf = (params: URLSearchParams): WorkspaceIntent | null => {
  const intent = params.get(INTENT);
  return INTENTS.find((candidate) => candidate === intent) ?? null;
};

/** `search` with `intent` added, everything else in it kept. */
export const withIntent = (search: string, intent: WorkspaceIntent): string => {
  const params = new URLSearchParams(search);
  params.set(INTENT, intent);
  return `?${params.toString()}`;
};

/** The installed app's shortcuts, as its manifests spell them (M17-06). */
export const SHORTCUT = 'shortcut';

/** The built-in view a shortcut opens; `null` for `new`, which is a dialog, and for anything else. */
export const shortcutView = (shortcut: string): 'my_open' | 'unassigned' | null =>
  shortcut === 'my-open' ? 'my_open' : shortcut === 'unassigned' ? 'unassigned' : null;

/** The query string of a link to a view, optionally with an intent. */
export const viewSearch = (viewId: string, intent?: WorkspaceIntent): string => {
  const params = new URLSearchParams({ view: viewId });
  if (intent !== undefined) {
    params.set(INTENT, intent);
  }

  return `?${params.toString()}`;
};

/** Which sidebar row is current: the one the URL names, or the one the desk opens on. */
export const selectedViewId = (views: readonly TicketView[], params: URLSearchParams): string =>
  params.get('view') ?? defaultView(views)?.id ?? ALL_VIEW;

// ------------------------------------------------------------ empty states

/** Which words an empty list says (M14-06, `Admin/Tickets-Empty`). */
export type EmptyKind = 'search' | 'myOpen' | 'unassigned' | 'overdue' | 'filtered' | 'plain';

/**
 * A search wins over everything, since it is what the person just did. Then
 * a view whose filters the URL replaced (`changed`), which is the person's own
 * filter set whatever the view is. Then
 * the three built-in views that each have their own words; then a saved view
 * (or the whole desk) with filters on, whose filters are what exclude every
 * ticket; and "Nothing in this view" for the rest.
 */
export const emptyKindOf = (
  view: TicketView | null,
  search: string,
  filters: WorkspaceFilters,
  changed = false,
): EmptyKind => {
  if (search !== '') {
    return 'search';
  }
  // The URL's filters replaced the view's: what is empty is the new set, not the view.
  if (changed) {
    return 'filtered';
  }
  switch (view?.builtIn) {
    case 'my_open':
      return 'myOpen';
    case 'unassigned':
      return 'unassigned';
    case 'overdue':
      return 'overdue';
    case 'escalated':
    case 'department_open':
      // Their filters are what the view is, not something that excludes tickets.
      return 'plain';
    default:
      return activeFilterCount(filters) > 0 ? 'filtered' : 'plain';
  }
};
