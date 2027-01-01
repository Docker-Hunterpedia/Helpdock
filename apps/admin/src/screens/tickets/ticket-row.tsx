import type { CustomFieldDef, Ticket } from '@helpdock/schemas';
import { Box, Checkbox, Typography } from '@mui/material';
import { Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { ticketRoute } from '../../app/route-paths.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { visuallyHidden } from '../../ui/visually-hidden.js';
import { initialsOf } from '../contacts/format.js';
import { TicketAiMark } from './ai/ticket-ai-mark.tsx';
import { ChannelMark, PriorityDot, SlaTimer } from './badges.tsx';
import { elapsed, statusName, ticketReference, wakeTime } from './format.js';
import { PinnedFieldChip, pinnedValueOf } from './pinned-field-chip.tsx';

/** WhatsApp, Messenger and Instagram rows say which platform they are with an icon (M10-08). */
const isMetaChannel = (channel: Ticket['channel']): boolean =>
  channel === 'whatsapp' || channel === 'messenger' || channel === 'instagram';

/**
 * DESIGN §6.3 TicketRow, in its 64 px side-list form: the priority dot, the
 * subject, one meta line (reference, contact, status, SLA, pinned chip) and, at
 * the end, the time over the assignee's Avatar 24 or the dashed unassigned ring
 * (M14-20, `Admin/TicketRow-360`). The status word is left out when the view
 * already filters to that one status.
 *
 * It is a link, not a row with a click handler. The whole workspace is
 * addressable — `/tickets/:ticketId` is the ticket — so a row has to be
 * something a person can open in a new tab, and `j`/`k` navigate rather than
 * select a row that only this screen knows about.
 *
 * The caption is `<bdi>`-wrapped around the reference and the contact, because
 * `HD-1042` and an email address are Latin runs inside an Arabic line and
 * without it the punctuation between them jumps to the wrong end (DESIGN §7).
 *
 * The contact's name is the one the list response embeds (M1-15). A row
 * without it — a ticket that names nobody, or a caller the api does not give
 * contact names to — prints the reference alone rather than an id.
 *
 * After them the caption says what the assistant did on the conversation:
 * "AI paused" or "AI answered" (M7-06), from the ticket's `ai` state.
 *
 * The link is named by its content, not by an `aria-label`: a label would
 * replace the priority, status, SLA and contact with the subject alone, which
 * is all a screen reader used to hear of a row.
 *
 * **The checkbox (M14-04) is the row's, not the link's**: a control inside an
 * anchor is two interactive elements in one, so the row is a flex `li` holding
 * the checkbox and then the link. A ticked row is tinted; the open one also
 * carries the 3 px edge, so "open" and "ticked" stay two different things.
 * Without `selection` (a Viewer) there is no checkbox and the row is as before.
 */
export interface RowSelection {
  readonly checked: boolean;
  /** `range` is true for a Shift-click: the rows between the last one ticked and this. */
  onSelect(range: boolean): void;
}

export function TicketRow({
  ticket,
  selected,
  now,
  search,
  selection,
  pinnedField,
  assigneeName = null,
  hideStatus = false,
  phone = false,
}: {
  readonly ticket: Ticket;
  readonly selected: boolean;
  readonly now: number;
  /** Carried onto the link so the list a person came back to is the same list. */
  readonly search: string;
  /** M14-04: the checkbox, for somebody who may change tickets. */
  readonly selection?: RowSelection | undefined;
  /** M14-16: the brand's pinned field, whose value this row shows as a chip. */
  readonly pinnedField?: CustomFieldDef | undefined;
  /** M14-20: the assignee's name, from the staff list; `null` when unknown. */
  readonly assigneeName?: string | null | undefined;
  /** M14-20: the view is filtered to one status, so the row does not repeat it. */
  readonly hideStatus?: boolean | undefined;
  /** M17-07: the clock on a line of its own, and a row as tall as that needs. */
  readonly phone?: boolean | undefined;
}): ReactNode {
  const tokens = useSemanticTokens();
  const t = useT();
  const { locale } = usePreferences();
  const reference = ticketReference(ticket);
  const contactName = ticket.contact?.name.trim() ? ticket.contact.name : null;
  const pinnedValue = pinnedValueOf(ticket, pinnedField);
  const assigned = ticket.assigneeId !== null;

  const ticked = selection?.checked === true;
  const tinted = selected || ticked;

  return (
    <Box
      component="li"
      data-ticket-id={ticket.id}
      sx={{
        listStyle: 'none',
        display: 'flex',
        alignItems: 'center',
        ...(phone ? { minHeight: 64 } : { height: 64 }),
        borderBlockEnd: `1px solid ${tokens['border.default']}`,
        // DESIGN §6.3: the selected row is tinted and carries a 3 px edge at
        // the inline start, which is the right edge in Arabic.
        borderInlineStart: `3px solid ${selected ? tokens['action.primary'] : 'transparent'}`,
        backgroundColor: tinted ? tokens['action.primary.tint'] : 'transparent',
        '&:hover': {
          backgroundColor: tinted ? tokens['action.primary.tint'] : tokens['bg.muted'],
        },
      }}
    >
      {selection === undefined ? null : (
        <Checkbox
          size="small"
          checked={selection.checked}
          // The click, not the change, because only the click knows about Shift.
          onClick={(event) => {
            selection.onSelect(event.shiftKey);
          }}
          onChange={() => {}}
          slotProps={{
            input: {
              'aria-label': t('tickets:bulk.selectRow', { reference }),
            },
          }}
          sx={{
            padding: phone ? 3 : 1,
            marginInlineStart: phone ? 0 : 2,
            flexShrink: 0,
          }}
        />
      )}
      <Box
        component={Link}
        to={{ pathname: ticketRoute(ticket.id), search }}
        aria-current={selected ? 'true' : undefined}
        sx={{
          flex: 1,
          minWidth: 0,
          ...(phone ? { paddingBlock: 2 } : { height: '100%' }),
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          paddingInline: selection === undefined ? 4 : 2,
          paddingInlineEnd: 4,
          textDecoration: 'none',
          color: 'inherit',
        }}
      >
        <PriorityDot priority={ticket.priority} />

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" noWrap dir="auto" sx={{ fontWeight: 500 }}>
            {ticket.subject}
          </Typography>
          <Typography
            variant="caption"
            noWrap
            component="p"
            sx={{ color: 'text.secondary', display: 'flex', gap: 1, alignItems: 'center' }}
          >
            <Typography component="bdi" variant="mono" sx={{ fontSize: 12 }}>
              {reference}
            </Typography>
            {isMetaChannel(ticket.channel) ? <ChannelMark channel={ticket.channel} /> : null}
            {contactName === null ? null : (
              <>
                <span aria-hidden="true">·</span>
                <Box component="bdi" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {contactName}
                </Box>
              </>
            )}
            {hideStatus || ticket.snoozedUntil != null ? null : (
              <>
                <span aria-hidden="true">·</span>
                <Box component="span" sx={{ flexShrink: 0 }}>
                  {statusName(ticket.status, locale)}
                </Box>
              </>
            )}
            {ticket.snoozedUntil == null ? (
              phone ? null : (
                <Box component="span" sx={{ display: 'inline-flex', flexShrink: 0 }}>
                  <SlaTimer ticket={ticket} now={now} compact />
                </Box>
              )
            ) : (
              <Box
                component="span"
                aria-label={t('tickets:snooze.rowLabel', {
                  time: wakeTime(ticket.snoozedUntil, locale, now),
                })}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 1,
                  color: 'text.primary',
                  fontSize: 12,
                  flexShrink: 0,
                }}
              >
                <Clock size={12} aria-hidden="true" />
                <bdi>{wakeTime(ticket.snoozedUntil, locale, now)}</bdi>
              </Box>
            )}
            <TicketAiMark state={ticket.ai} />
            {pinnedField === undefined || pinnedValue === null ? null : (
              <PinnedFieldChip def={pinnedField} value={pinnedValue} size="row" />
            )}
          </Typography>
          {phone && ticket.snoozedUntil == null ? (
            <Box sx={{ display: 'flex', '&:not(:empty)': { marginBlockStart: 1 } }}>
              <SlaTimer ticket={ticket} now={now} />
            </Box>
          ) : null}
        </Box>

        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 1,
            flexShrink: 0,
          }}
        >
          <Typography variant="mono" sx={{ color: 'text.secondary', fontSize: 12 }}>
            {elapsed(ticket.updatedAt, now)}
          </Typography>
          <AssigneeMark assigned={assigned} name={assigneeName} />
        </Box>
      </Box>
    </Box>
  );
}

/**
 * DESIGN §6.1 Avatar 24 for the person the ticket is with, solid teal with
 * white initials, or the dashed `border.strong` ring when nobody is. The circle
 * is a drawing; who it is, or that nobody is, is said in words for the link's
 * name (DESIGN §10).
 */
function AssigneeMark({
  assigned,
  name,
}: {
  readonly assigned: boolean;
  readonly name: string | null | undefined;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();

  return (
    <>
      <Box
        component="span"
        aria-hidden="true"
        sx={{
          width: 24,
          height: 24,
          flexShrink: 0,
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxSizing: 'border-box',
          fontSize: 12,
          fontWeight: 600,
          ...(assigned
            ? {
                backgroundColor: tokens['action.primary'],
                color: tokens['action.primary.text'],
              }
            : { border: `1px dashed ${tokens['border.strong']}` }),
        }}
      >
        {assigned && name != null ? initialsOf(name) : null}
      </Box>
      <Box component="span" sx={visuallyHidden}>
        {!assigned
          ? t('tickets:list.unassigned')
          : name == null
            ? t('tickets:list.assigned')
            : t('tickets:list.assignedTo', { name })}
      </Box>
    </>
  );
}
