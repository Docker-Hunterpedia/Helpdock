import type { CustomFieldDef, Ticket } from '@helpdock/schemas';
import { Box, Button, ButtonBase, IconButton, Typography } from '@mui/material';
import { ChevronDown, ChevronLeft, Clock, Eye, Lock, MoreHorizontal, PenLine } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import type { ComposerDraft } from '../../../tickets/composer-drafts.js';
import { BottomSheet } from '../../../ui/bottom-sheet.tsx';
import { type HistoryLayer, useHistoryLayer } from '../../../ui/use-history-layer.js';
import { visuallyHidden } from '../../../ui/visually-hidden.js';
import { PriorityBadge, SlaTimer, StatusBadge } from '../badges.tsx';
import type { ComposerMode, ComposerProps } from '../composer.tsx';
import type { DetailsPanelProps } from '../details-panel.tsx';
import { ticketReference } from '../format.js';
import { SnoozeMenu } from '../snooze/snooze-control.tsx';
import type { TicketAction } from '../ticket-actions-menu.tsx';
import { collisionText, type HeaderViewer } from '../ticket-header.tsx';
import { type DetailCards, PhoneDetails } from './phone-details.tsx';
import { SheetRow } from './sheet-row.tsx';
import { TOUCH_TARGETS } from './touch.js';
import { WritingScreen } from './writing-screen.tsx';

/**
 * A ticket below 600 px (`Admin/Mobile-Ticket`, M17-07): a two-line header, one
 * line of state that opens the details, the conversation, and a bar with Reply
 * and Note that open the writing screen.
 */

export interface PhoneTicketNav {
  /** Where Back goes, which names the button. */
  readonly viewName: string;
  readonly backRef: RefObject<HTMLButtonElement | null>;
  /** Back goes to another page the ticket was opened from, not to the view. */
  readonly returning: boolean;
  onBack(): void;
}

/**
 * Back, which takes the focus as it appears when nothing else holds it: the row
 * that opened the ticket has gone, and so has the Back of the loading screen.
 */
function BackButton({ viewName, backRef, returning, onBack }: PhoneTicketNav): ReactNode {
  const t = useT();

  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement === null) {
      backRef.current?.focus();
    }
  }, [backRef]);

  return (
    <IconButton
      ref={backRef}
      aria-label={
        returning ? t('tickets:phone.back') : t('tickets:narrow.back', { view: viewName })
      }
      onClick={onBack}
      sx={{ width: 44, height: 44 }}
    >
      <ChevronLeft size={22} aria-hidden="true" className="mirror-in-rtl" />
    </IconButton>
  );
}

/** A ticket still loading, or not there: the bottom bar is hidden, so Back is drawn. */
export function PhonePlaceholder({
  children,
  ...nav
}: PhoneTicketNav & { readonly children: ReactNode }): ReactNode {
  const tokens = useSemanticTokens();

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          minHeight: 52,
          paddingBlockStart: 'env(safe-area-inset-top)',
          paddingInline: 1,
          borderBlockEnd: `1px solid ${tokens['border.default']}`,
          backgroundColor: tokens['bg.surface'],
        }}
      >
        <BackButton {...nav} />
      </Box>
      {children}
    </Box>
  );
}

export function PhoneTicket({
  viewName,
  backRef,
  returning,
  onBack,
  ticket,
  departmentName,
  channelHandle,
  channelAccount,
  pinnedField,
  viewers,
  now,
  draft,
  writing,
  composer,
  onMode,
  picking,
  onPickingChange,
  actions,
  snooze,
  banners,
  thread,
  summary,
  strips,
  stagedChips,
  macroPicker,
  details,
  cards,
  closeFields,
  dialogs,
}: PhoneTicketNav & {
  readonly ticket: Ticket;
  readonly departmentName: string | undefined;
  readonly channelHandle: string | undefined;
  readonly channelAccount: string | undefined;
  readonly pinnedField: CustomFieldDef | undefined;
  readonly viewers: readonly HeaderViewer[];
  readonly now: number;
  readonly draft: ComposerDraft;
  readonly writing: HistoryLayer;
  /** Null for a merged ticket and for a reader who cannot reply. */
  readonly composer: ComposerProps | null;
  onMode(mode: ComposerMode): void;
  /** `m`: the macro picker was asked for. */
  readonly picking: boolean;
  onPickingChange(picking: boolean): void;
  readonly actions: readonly TicketAction[];
  readonly snooze:
    | {
        readonly brandId: string;
        readonly busy: boolean;
        /** Changes whenever `h` was pressed. */
        readonly signal: number;
        onSnooze(until: string): void;
      }
    | undefined;
  readonly banners: ReactNode;
  readonly thread: ReactNode;
  readonly summary: ReactNode;
  readonly strips: ReactNode;
  readonly stagedChips: ReactNode;
  macroPicker(done: () => void): ReactNode;
  readonly details: DetailsPanelProps;
  readonly cards: DetailCards;
  readonly closeFields: readonly CustomFieldDef[];
  readonly dialogs: ReactNode;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const more = useHistoryLayer('more');
  const sheet = useHistoryLayer('details');
  const macros = useHistoryLayer('write/macros');
  const threadBox = useRef<HTMLDivElement | null>(null);
  const [snoozeAnchor, setSnoozeAnchor] = useState<HTMLElement | null>(null);
  const [wantsSnooze, setWantsSnooze] = useState(false);
  // An action runs once its sheet has closed and focus is back on the ⋯, so
  // the dialog it opens gives focus back there.
  const pendingAction = useRef<TicketAction | null>(null);
  const [first, ...rest] = viewers;
  const name = ticket.contact?.name.trim() ? ticket.contact.name : null;

  useEffect(() => {
    if (!more.open && pendingAction.current !== null) {
      const action = pendingAction.current;
      pendingAction.current = null;
      action.onSelect();
    }
  }, [more.open]);

  // M14-01: `h` asks for Snooze, which lives in the ⋯ sheet here.
  const signal = snooze?.signal ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signal is the trigger.
  useEffect(() => {
    if (signal > 0) {
      setWantsSnooze(true);
      more.show();
    }
  }, [signal]);

  // M14-01: `a`, `s`, `p` and `t` ask for a choice of the details sheet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the request is the trigger.
  useEffect(() => {
    if (details.request != null) {
      sheet.show();
    }
  }, [details.request]);

  // `m` opens the writing screen, then the picker on it.
  useEffect(() => {
    if (!picking || composer === null) {
      return;
    }
    if (!writing.open) {
      writing.show();
    } else if (!macros.open) {
      macros.show();
      onPickingChange(false);
    }
  }, [picking, composer, writing, macros, onPickingChange]);

  const text =
    draft.body.trim() || draft.attachments[0]?.originalName || draft.staged?.macro.name || '';

  const write = (mode: ComposerMode): void => {
    // A draft keeps its own mode; Note always means a note.
    if (mode === 'note' || text === '') {
      onMode(mode);
    }
    writing.show();
  };

  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: tokens['bg.canvas'],
      }}
    >
      <Box component="h1" sx={visuallyHidden}>
        {viewName}
      </Box>
      <Box
        component="section"
        aria-label={t('tickets:header.label')}
        sx={{ flexShrink: 0, backgroundColor: tokens['bg.surface'] }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            minHeight: 52,
            paddingBlockStart: 'env(safe-area-inset-top)',
            paddingInline: 1,
            borderBlockEnd: `1px solid ${tokens['border.default']}`,
          }}
        >
          <BackButton viewName={viewName} backRef={backRef} returning={returning} onBack={onBack} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" component="h2" noWrap dir="auto" sx={{ fontWeight: 600 }}>
              {ticket.subject}
            </Typography>
            <Typography variant="caption" noWrap component="p" sx={{ color: 'text.secondary' }}>
              <Typography component="bdi" variant="mono" sx={{ fontSize: 12 }}>
                {ticketReference(ticket)}
              </Typography>
              {name === null ? null : (
                <>
                  {' · '}
                  <bdi>{name}</bdi>
                </>
              )}
            </Typography>
          </Box>
          <IconButton
            aria-label={t('tickets:header.more')}
            aria-haspopup="dialog"
            aria-expanded={more.open}
            disabled={actions.length === 0 && snooze === undefined}
            onClick={more.show}
            sx={{ width: 44, height: 44 }}
          >
            <MoreHorizontal size={20} aria-hidden="true" />
          </IconButton>
        </Box>
        <ButtonBase
          aria-haspopup="dialog"
          aria-expanded={sheet.open}
          onClick={sheet.show}
          sx={{
            width: '100%',
            fontFamily: 'inherit',
            minHeight: 44,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-start',
            alignItems: 'center',
            gap: 2,
            paddingInline: 4,
            paddingBlock: 1,
            borderBlockEnd: `1px solid ${tokens['border.default']}`,
            '&.Mui-focusVisible': {
              outline: `2px solid ${tokens['border.focus']}`,
              outlineOffset: -2,
            },
          }}
        >
          <StatusBadge status={ticket.status} />
          <PriorityBadge priority={ticket.priority} />
          <SlaTimer ticket={ticket} now={now} compact />
          <Box
            component="span"
            sx={{
              marginInlineStart: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 1,
              fontSize: 14,
              color: tokens['action.primary'],
            }}
          >
            {t('tickets:header.details')}
            <ChevronDown size={16} aria-hidden="true" />
          </Box>
        </ButtonBase>
        {first === undefined ? null : (
          <Typography
            role="status"
            variant="caption"
            component="p"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              paddingBlock: 1,
              paddingInline: 4,
              backgroundColor: tokens['status.warning.tint'],
              color: tokens['status.warning.text'],
            }}
          >
            {first.activity === 'replying' ? (
              <PenLine size={14} aria-hidden="true" />
            ) : (
              <Eye size={14} aria-hidden="true" />
            )}
            {collisionText(t, first, rest.length)}
          </Typography>
        )}
      </Box>

      {banners}

      <Box
        ref={threadBox}
        sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', ...TOUCH_TARGETS }}
      >
        {thread}
      </Box>

      {writing.open ? null : strips}
      {composer === null ? null : (
        <Box
          sx={{
            flexShrink: 0,
            display: 'flex',
            gap: 2,
            paddingBlock: 2,
            paddingInline: 3,
            paddingBlockEnd: 'calc(8px + env(safe-area-inset-bottom))',
            backgroundColor: tokens['bg.surface'],
            borderBlockStart: `1px solid ${tokens['border.default']}`,
          }}
        >
          <ButtonBase
            aria-haspopup="dialog"
            onClick={() => {
              write('reply');
            }}
            sx={{
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              justifyContent: 'flex-start',
              paddingInline: 3,
              border: `1px solid ${tokens['border.strong']}`,
              borderRadius: '6px',
              fontFamily: 'inherit',
              fontSize: 14,
              color: text === '' ? 'text.secondary' : 'text.primary',
              '&.Mui-focusVisible': { outline: `2px solid ${tokens['border.focus']}` },
            }}
          >
            <Box
              component="span"
              sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {text !== ''
                ? t('tickets:phone.draft', { text })
                : name === null
                  ? t('tickets:phone.reply')
                  : t('tickets:phone.replyTo', { name })}
            </Box>
          </ButtonBase>
          <Button
            variant="outlined"
            color="inherit"
            aria-haspopup="dialog"
            startIcon={<Lock size={16} aria-hidden="true" />}
            onClick={() => {
              write('note');
            }}
            sx={{ minHeight: 44, flexShrink: 0 }}
          >
            {t('tickets:phone.note')}
          </Button>
        </Box>
      )}

      <BottomSheet open={more.open} title={t('tickets:phone.more')} onClose={more.hide}>
        {snooze === undefined ? null : (
          <Box
            ref={(node: HTMLDivElement | null) => {
              if (node !== null && wantsSnooze) {
                setWantsSnooze(false);
                setSnoozeAnchor(node);
              }
            }}
          >
            <SheetRow
              icon={Clock}
              label={t('tickets:snooze.button')}
              disabled={snooze.busy}
              onClick={(element) => {
                setSnoozeAnchor(element);
              }}
            />
          </Box>
        )}
        {actions.map((action) => (
          <SheetRow
            key={action.id}
            icon={action.icon}
            label={action.label}
            caption={action.unavailable}
            disabled={action.unavailable !== undefined}
            danger={action.tone === 'danger'}
            onClick={() => {
              pendingAction.current = action;
              more.hide();
            }}
          />
        ))}
      </BottomSheet>
      {snooze === undefined ? null : (
        <SnoozeMenu
          id="phone-snooze"
          brandId={snooze.brandId}
          ticketId={ticket.id}
          anchor={more.open ? snoozeAnchor : null}
          busy={snooze.busy}
          onClose={() => {
            setSnoozeAnchor(null);
          }}
          onSnooze={(until) => {
            more.hide();
            snooze.onSnooze(until);
          }}
        />
      )}

      <PhoneDetails
        open={sheet.open}
        onClose={sheet.hide}
        panel={details}
        cards={cards}
        closeFields={closeFields}
        pinnedField={pinnedField}
        departmentName={departmentName}
        channelHandle={channelHandle}
        channelAccount={channelAccount}
      />

      {composer === null ? null : (
        <WritingScreen
          open={writing.open}
          composer={composer}
          above={
            <>
              {stagedChips}
              {strips}
              {summary}
            </>
          }
          macroPicker={macroPicker}
          onClose={writing.hide}
          onSent={() => {
            writing.hide();
            requestAnimationFrame(() => {
              const region = threadBox.current?.querySelector('[tabindex="0"]');
              region?.scrollTo({ top: region.scrollHeight });
            });
          }}
        />
      )}
      {dialogs}
    </Box>
  );
}
