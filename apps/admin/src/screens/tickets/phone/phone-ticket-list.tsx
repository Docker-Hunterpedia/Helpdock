import { Box, Button, ButtonBase, Chip, IconButton, Typography } from '@mui/material';
import {
  ChevronDown,
  ListChecks,
  ListFilter,
  MoreHorizontal,
  Plus,
  TicketIcon,
  X,
} from 'lucide-react';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { useAriaKeyShortcuts } from '../../../keyboard/keyboard-provider.tsx';
import { ShortcutHints } from '../../../keyboard/shortcut-hints.tsx';
import { CountBadge } from '../../../shell/count-badge.tsx';
import { EmptyState } from '../../../shell/empty-state.tsx';
import { activeFilterCount, type WorkspaceFilters } from '../../../tickets/views.js';
import { BottomSheet } from '../../../ui/bottom-sheet.tsx';
import { useHistoryLayer } from '../../../ui/use-history-layer.js';
import { visuallyHidden } from '../../../ui/visually-hidden.js';
import { useFilterSummary } from '../filter-summary.js';
import { singleStatusOf } from '../single-status.js';
import { EMPTY_COPY, EMPTY_HINTS, type TicketList } from '../ticket-list.tsx';
import { TicketRow } from '../ticket-row.tsx';
import { TicketListSkeleton } from '../ticket-skeletons.tsx';
import { TicketViewsNav } from '../views-nav.tsx';
import { FilterSheet } from './filter-sheet.tsx';
import { SheetRow } from './sheet-row.tsx';
import { TOUCH_TARGETS } from './touch.js';

/**
 * The ticket list below 600 px (`Admin/Mobile-TicketList`, M17-07): the view's
 * name opens the views, filter and sort share a sheet, search has its own tab
 * and shows here as a line to remove, and "Select tickets" brings the
 * checkboxes with the bulk actions at the bottom.
 */
export type PhoneTicketListProps = ComponentProps<typeof TicketList> & {
  /** The view the address names is loaded, so its filters are known. */
  readonly viewReady: boolean;
  /** The open view's count, when the api counts it. */
  readonly count: string | undefined;
  /** Writes the sheet's filters over the sheet's history entry. */
  onApplyFilters(filters: WorkspaceFilters): void;
  onClearSearch(): void;
  onClearSelection(): void;
};

const HEADER_BUTTON = { width: 44, height: 44 } as const;

export function PhoneTicketList({
  heading,
  count,
  tickets,
  selectedId,
  now,
  search,
  emptyKind,
  filters,
  statuses,
  departments,
  tags,
  staff,
  fields,
  mailboxes,
  pinnedField,
  viewerId,
  changes,
  openFiltersToken,
  viewReady,
  focusSearchToken = null,
  hasMore,
  loading,
  failed,
  linkSearch,
  selection,
  scrollMemory,
  onFiltersChange,
  onApplyFilters,
  onClearSearch,
  onClearSelection,
  onLoadMore,
  onRetry,
  onNewTicket,
}: PhoneTicketListProps): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const newTicketKeys = useAriaKeyShortcuts('general.newTicket');
  const views = useHistoryLayer('views');
  const filter = useHistoryLayer('filter');
  const menu = useHistoryLayer('menu');
  const [chosen, setChosen] = useState(false);
  const viewButton = useRef<HTMLButtonElement | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);
  const ticked = selection?.ids.size ?? 0;
  // `x` ticks a row too, and that shows the checkboxes it ticked.
  const selecting = selection !== undefined && (chosen || ticked > 0);
  const active = activeFilterCount(filters);
  const filterLabel =
    active === 0 ? t('tickets:list.filter') : t('tickets:list.filterActive', { count: active });
  const summary = useFilterSummary({ statuses, departments, tags, staff, fields, mailboxes });
  const chips = summary.chips(filters);
  const viewStatusId = singleStatusOf(filters, statuses);

  const scroller = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (scroller.current !== null && scrollMemory !== undefined) {
      scroller.current.scrollTop = scrollMemory.current;
    }
  }, [scrollMemory]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the token is the trigger.
  useEffect(() => {
    if (openFiltersToken !== null) {
      filter.show();
    }
  }, [openFiltersToken]);

  // Where the wide list would focus its search box, the view's name takes it.
  useEffect(() => {
    if (focusSearchToken !== null) {
      viewButton.current?.focus();
    }
  }, [focusSearchToken]);

  const stopSelecting = (): void => {
    setChosen(false);
    onClearSelection();
    requestAnimationFrame(() => {
      menuButton.current?.focus();
    });
  };

  return (
    <Box
      component="section"
      aria-label={t('tickets:list.label')}
      sx={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          flexShrink: 0,
          minHeight: 52,
          paddingBlockStart: 'env(safe-area-inset-top)',
          paddingInline: 2,
          borderBlockEnd: `1px solid ${tokens['border.default']}`,
        }}
      >
        {selecting ? (
          <>
            <IconButton
              aria-label={t('tickets:phone.stopSelecting')}
              onClick={stopSelecting}
              sx={HEADER_BUTTON}
            >
              <X size={20} aria-hidden="true" />
            </IconButton>
            <Typography variant="h3" component="h1" sx={{ flex: 1 }}>
              {t('tickets:bulk.bar.count', { count: ticked })}
            </Typography>
            <Button
              ref={(node) => {
                selection.headerRef.current = node;
              }}
              variant="text"
              color="inherit"
              onClick={selection.onSelectPage}
              sx={{ minHeight: 44 }}
            >
              {t(selection.header === 'all' ? 'tickets:phone.clearAll' : 'tickets:phone.selectAll')}
            </Button>
          </>
        ) : (
          <>
            <Typography variant="h3" component="h1" sx={{ flex: 1, minWidth: 0 }}>
              <ButtonBase
                ref={viewButton}
                aria-haspopup="dialog"
                aria-expanded={views.open}
                onClick={views.show}
                sx={{
                  maxWidth: '100%',
                  minHeight: 44,
                  paddingInline: 2,
                  gap: 2,
                  font: 'inherit',
                  borderRadius: '6px',
                  '&.Mui-focusVisible': { outline: `2px solid ${tokens['border.focus']}` },
                }}
              >
                <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                    {heading}
                  </Box>
                </Box>
                {count === undefined ? null : (
                  <Typography component="span" variant="mono" sx={{ color: 'text.secondary' }}>
                    {count}
                  </Typography>
                )}
                <ChevronDown size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              </ButtonBase>
            </Typography>
            <IconButton
              aria-label={filterLabel}
              aria-haspopup="dialog"
              aria-expanded={filter.open}
              onClick={filter.show}
              sx={{ ...HEADER_BUTTON, position: 'relative' }}
            >
              <ListFilter size={20} aria-hidden="true" />
              {active > 0 ? <CountBadge count={active} offset={2} /> : null}
            </IconButton>
            <IconButton
              color="primary"
              aria-label={t('tickets:newTicket.action')}
              aria-keyshortcuts={newTicketKeys}
              onClick={onNewTicket}
              sx={HEADER_BUTTON}
            >
              <Plus size={20} aria-hidden="true" />
            </IconButton>
            {selection === undefined ? null : (
              <IconButton
                ref={menuButton}
                aria-label={t('tickets:phone.listOptions')}
                aria-haspopup="dialog"
                aria-expanded={menu.open}
                onClick={menu.show}
                sx={HEADER_BUTTON}
              >
                <MoreHorizontal size={20} aria-hidden="true" />
              </IconButton>
            )}
          </>
        )}
      </Box>

      {changes === null ? null : (
        <Box
          role="status"
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 2,
            paddingBlock: 2,
            paddingInline: 4,
            backgroundColor: tokens['status.warning.tint'],
            color: tokens['status.warning.text'],
            ...TOUCH_TARGETS,
          }}
        >
          <Typography variant="caption" sx={{ flex: 1, color: 'inherit' }}>
            {t('tickets:viewBar.changed')}
          </Typography>
          <Button variant="text" color="inherit" onClick={changes.onReset}>
            {t('tickets:viewBar.reset')}
          </Button>
          <Button variant="outlined" onClick={changes.onSaveAsNew}>
            {t('tickets:viewBar.saveAsNew')}
          </Button>
          {changes.canSave ? (
            <Button variant="contained" onClick={changes.onSave}>
              {t('tickets:viewBar.save')}
            </Button>
          ) : null}
        </Box>
      )}

      {search === '' && chips.length === 0 ? null : (
        <Box
          component="ul"
          aria-label={t('tickets:viewBar.chips')}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 2,
            margin: 0,
            paddingBlock: 1,
            paddingInline: 4,
            listStyle: 'none',
            borderBlockEnd: `1px solid ${tokens['border.default']}`,
          }}
        >
          {search === '' ? null : (
            <Box component="li" sx={{ minWidth: 0 }}>
              <Chip
                label={t('tickets:phone.search', { term: search })}
                onClick={onClearSearch}
                onDelete={onClearSearch}
                slotProps={{
                  root: { 'aria-label': t('tickets:phone.removeSearch', { term: search }) },
                }}
                sx={{ height: 44, maxWidth: '100%' }}
              />
            </Box>
          )}
          {chips.map((chip) => (
            <Box component="li" key={chip.key}>
              <Chip
                label={chip.label}
                onClick={() => {
                  onFiltersChange(chip.without);
                }}
                onDelete={() => {
                  onFiltersChange(chip.without);
                }}
                slotProps={{
                  root: { 'aria-label': t('tickets:viewBar.remove', { filter: chip.label }) },
                }}
                sx={{ height: 44 }}
              />
            </Box>
          ))}
        </Box>
      )}

      {selecting && selection.capped ? (
        <Typography variant="caption" sx={{ paddingInline: 4, paddingBlock: 1 }}>
          {t('tickets:bulk.headerCapped', {
            selected: ticked,
            loaded: tickets.length,
            max: selection.max,
          })}
        </Typography>
      ) : null}
      {selection === undefined ? null : (
        <Box component="span" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
          {selection.announcement}
        </Box>
      )}

      <Box
        ref={scroller}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', ...TOUCH_TARGETS }}
        aria-busy={loading}
        onScroll={(event) => {
          if (scrollMemory !== undefined) {
            scrollMemory.current = event.currentTarget.scrollTop;
          }
        }}
      >
        {failed ? (
          <EmptyState
            icon={TicketIcon}
            heading={t('tickets:error.listHeading')}
            body={t('tickets:error.listBody')}
            action={
              <Button variant="outlined" onClick={onRetry}>
                {t('tickets:error.retry')}
              </Button>
            }
          />
        ) : tickets.length === 0 && loading ? (
          <TicketListSkeleton />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={TicketIcon}
            heading={t(EMPTY_COPY[emptyKind].heading, { term: search })}
            body={t(EMPTY_COPY[emptyKind].body)}
            action={
              emptyKind === 'search' ? (
                <Button variant="outlined" onClick={onClearSearch}>
                  {t('tickets:empty.clearSearch')}
                </Button>
              ) : emptyKind === 'filtered' ? (
                <Button variant="outlined" onClick={filter.show}>
                  {t('tickets:empty.editFilters')}
                </Button>
              ) : undefined
            }
            hints={<ShortcutHints ids={EMPTY_HINTS} fallbackFocus={() => viewButton.current} />}
          />
        ) : (
          <>
            <Box component="ul" sx={{ margin: 0, padding: 0 }}>
              {tickets.map((ticket) => (
                <TicketRow
                  phone
                  key={ticket.id}
                  ticket={ticket}
                  selected={ticket.id === selectedId}
                  now={now}
                  search={linkSearch}
                  pinnedField={pinnedField}
                  assigneeName={ticket.assignee?.name ?? null}
                  hideStatus={ticket.status.id === viewStatusId}
                  selection={
                    selecting
                      ? {
                          checked: selection.ids.has(ticket.id),
                          onSelect: (range) => {
                            selection.onSelect(ticket.id, range);
                          },
                        }
                      : undefined
                  }
                />
              ))}
            </Box>
            {hasMore ? (
              <Box sx={{ padding: 4, display: 'flex', justifyContent: 'center' }}>
                <Button variant="text" onClick={onLoadMore} disabled={loading}>
                  {t('tickets:list.loadMore')}
                </Button>
              </Box>
            ) : null}
          </>
        )}
      </Box>

      {selecting && selection.bar !== null ? (
        <Box
          sx={{
            flexShrink: 0,
            borderBlockStart: `1px solid ${tokens['border.default']}`,
            paddingBlockEnd: 'env(safe-area-inset-bottom)',
          }}
        >
          {selection.bar}
        </Box>
      ) : null}

      <BottomSheet open={views.open} title={t('tickets:views.label')} onClose={views.hide}>
        <Box sx={{ padding: 2 }}>
          <TicketViewsNav touch />
        </Box>
      </BottomSheet>

      <BottomSheet open={menu.open} title={t('tickets:phone.listOptions')} onClose={menu.hide}>
        <SheetRow
          icon={ListChecks}
          label={t('tickets:phone.selectTickets')}
          onClick={() => {
            setChosen(true);
            menu.hide();
          }}
        />
      </BottomSheet>

      <FilterSheet
        open={filter.open && viewReady}
        filters={filters}
        directory={{ statuses, departments, tags, staff, mailboxes, viewerId }}
        fields={fields}
        onApply={onApplyFilters}
        onClose={filter.hide}
      />
    </Box>
  );
}
