import type {
  AssignableAgent,
  ContactDetail,
  CustomFieldDef,
  Department,
  RelatedTicket,
  TagSummary,
  Ticket,
  TicketPriority,
  TicketSla,
  TicketStatus,
} from '@helpdock/schemas';
import { ticketPrioritySchema } from '@helpdock/schemas';
import { Box, MenuItem, Link as MuiLink, Typography } from '@mui/material';
import { BadgeCheck } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { contactRoute } from '../../app/route-paths.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { useAriaKeyShortcuts } from '../../keyboard/keyboard-provider.tsx';
import { usePriorityLabel } from '../../ticketing/priority-labels.tsx';
import { initialsOf } from '../contacts/format.js';
import { AssigneePicker } from './assignee-picker.tsx';
import { ChannelLabel } from './badges.tsx';
import { CustomFieldsCard } from './custom-fields-card.tsx';
import { DetailsSelect } from './details-select.tsx';
import { messageTime, statusName } from './format.js';
import { LinkedTickets } from './linked-tickets.tsx';
import { ParticipantsCard } from './participants-card.tsx';
import { type ContactHistoryState, PreviousTickets } from './previous-tickets.tsx';
import { SlaCard } from './sla-card.tsx';
import type { DetailsRequest } from './ticket-shortcuts.js';
import { TicketTags } from './ticket-tags.tsx';

/**
 * DESIGN §6.3 DetailsPanel: 300 px on `bg.surface`, a contact card, labelled
 * fields, the SLA card on `bg.canvas` with its 4 px bar, custom fields and
 * linked tickets.
 *
 * Most of the fields are **controls rather than labels**, because they are what
 * an agent changes while reading — assignee, department, status, priority and
 * the custom fields all go through the one `PATCH` M1-02 gave us. The assignee
 * is M1-07's picker (`assignee-picker.tsx`) rather than a select, because
 * choosing somebody means seeing who is around and how loaded they are. Tags
 * go through M1-06's replace ({@link TicketTags}). Linked tickets are the
 * read's `related` list and stay read-only ({@link LinkedTickets}).
 *
 * Without `ticket:write` (a Viewer) the tags are chips and the custom fields
 * are disabled: the same panel, with nothing to press.
 *
 * **The contact's other tickets come from the contact timeline**
 * ({@link PreviousTickets}), which is the one place the api says how much
 * history a viewer's departments exclude (DOMAIN-RULES §1.2): it lists what the
 * viewer may open and says a number for the rest.
 */

export const DETAILS_WIDTH = 300;

export interface DetailsPanelProps {
  readonly ticket: Ticket;
  readonly contact: ContactDetail | null;
  /** The contact's timeline, which the Previous tickets section reads. */
  readonly contactHistory: ContactHistoryState;
  readonly statuses: readonly TicketStatus[];
  readonly departments: readonly Department[];
  /** The read's `related` list: every linked ticket, hidden ones as their relation alone. */
  readonly related: readonly RelatedTicket[];
  /** M1-07: who can work the ticket's department, and the name the button shows. */
  readonly assignee: {
    readonly name: string | null;
    readonly agents: readonly AssignableAgent[];
    readonly loadCap: number | null;
    readonly unavailable: boolean;
  };
  readonly now: number;
  readonly busy: boolean;
  /** M3-02: the read's SLA card, or `null` when no policy applies. */
  readonly sla?: TicketSla | null | undefined;
  /** Whether the reader may open Ticketing › SLAs, which the empty card links to. */
  readonly canConfigure?: boolean;
  /**
   * The cards later deliverables add under the SLA card — M1-12's Time and
   * Satisfaction — composed by the ticket view so this panel does not have to
   * know what they read.
   */
  readonly cards?: ReactNode;
  /**
   * M6-02: the ChannelIdentityCard under the contact, for a channel whose
   * identity is not an address. Composed by the ticket view, as `cards` is.
   */
  readonly channelIdentity?: ReactNode;
  /**
   * M24-08: the CustomerRecordsCard under the contact, which reads on its own
   * and draws nothing when no connected system applies.
   */
  readonly records?: ReactNode;
  /** M1-15: the brand's tags, which the tag picker offers. */
  readonly brandTags: readonly TagSummary[];
  /** M1-15: the ticket's custom fields this reader may see, in the brand's order. */
  readonly customFields: readonly CustomFieldDef[];
  /** Whether the reader holds `ticket:write`, which the tags and the custom fields need. */
  readonly canWrite: boolean;
  /**
   * M14-01: a shortcut (`a`, `s`, `p`, `t`) asking for one of the controls to
   * open. Acted on once, then `onRequestHandled` is called.
   */
  readonly request?: DetailsRequest | null | undefined;
  onRequestHandled?(): void;
  onTagsChange(tagIds: string[]): void;
  /** Resolves once saved; rejects with the api's refusal, which the field then shows. */
  onCustomSave(key: string, value: unknown): Promise<void>;
  onChange(patch: {
    statusId?: string;
    priority?: TicketPriority;
    departmentId?: string;
    assigneeId?: string | null;
  }): void;
}

export function DetailsPanel({
  ticket,
  contact,
  contactHistory,
  statuses,
  departments,
  related,
  assignee,
  now,
  busy,
  sla,
  canConfigure = false,
  cards,
  channelIdentity,
  records,
  brandTags,
  customFields,
  canWrite,
  request = null,
  onRequestHandled,
  onTagsChange,
  onCustomSave,
  onChange,
}: DetailsPanelProps): ReactNode {
  const t = useT();
  const priorityLabel = usePriorityLabel();
  const tokens = useSemanticTokens();
  const { locale } = usePreferences();
  const assigneeId = useId();
  const departmentId = useId();
  const statusId = useId();
  const priorityId = useId();
  const assigneeButton = useRef<HTMLButtonElement | null>(null);
  const tagsButton = useRef<HTMLButtonElement | null>(null);
  const [openSelect, setOpenSelect] = useState<'status' | 'priority' | null>(null);
  const statusKeys = useAriaKeyShortcuts('ticket.status');
  const priorityKeys = useAriaKeyShortcuts('ticket.priority');

  // In the drawer below 1440 px the panel mounts with the request already
  // set, so the buttons exist by the time this runs either way.
  useEffect(() => {
    if (request === null) {
      return;
    }
    if (request.control === 'assignee') {
      assigneeButton.current?.click();
    } else if (request.control === 'tags') {
      tagsButton.current?.click();
    } else if (!busy) {
      setOpenSelect(request.control);
    }
    onRequestHandled?.();
  }, [request, busy, onRequestHandled]);

  /** A select opened by its shortcut, or by the person, and closed either way. */
  const selectProps = (name: 'status' | 'priority', keys: string | undefined) => ({
    select: {
      open: openSelect === name,
      onOpen: () => {
        setOpenSelect(name);
      },
      onClose: () => {
        setOpenSelect(null);
      },
      SelectDisplayProps: { 'aria-keyshortcuts': keys } as const,
    },
  });

  return (
    <Box
      component="aside"
      aria-label={t('tickets:details.label')}
      sx={{
        width: { xs: '100%', md: DETAILS_WIDTH },
        flexShrink: 0,
        padding: 5,
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
        overflowY: 'auto',
        backgroundColor: tokens['bg.surface'],
        borderInlineStart: `1px solid ${tokens['border.default']}`,
      }}
    >
      <Box component="section">
        <Typography variant="caption" component="h2" sx={{ color: 'text.secondary' }}>
          {t('tickets:details.contact')}
        </Typography>

        {contact === null ? (
          <Typography variant="body2" sx={{ marginBlockStart: 2 }}>
            {t('tickets:details.noContact')}
          </Typography>
        ) : (
          <>
            <Box sx={{ display: 'flex', gap: 3, alignItems: 'flex-start', marginBlockStart: 2 }}>
              <Box
                aria-hidden="true"
                sx={{
                  width: 28,
                  height: 28,
                  flexShrink: 0,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 12,
                  fontWeight: 600,
                  backgroundColor: tokens['bg.muted'],
                  color: tokens['text.secondary'],
                }}
              >
                {initialsOf(contact.name)}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <MuiLink component={Link} to={contactRoute(contact.id)} variant="bodyStrong">
                  {contact.name}
                </MuiLink>
                {contact.primaryIdentity === null ? null : (
                  <Typography
                    variant="caption"
                    component="p"
                    sx={{ color: 'text.secondary', display: 'flex', alignItems: 'center', gap: 1 }}
                  >
                    <bdi>{contact.primaryIdentity.value}</bdi>
                    {contact.primaryIdentity.verified ? (
                      <>
                        <BadgeCheck size={12} aria-hidden="true" color={tokens['status.success']} />
                        {t('tickets:details.verified')}
                      </>
                    ) : (
                      t('tickets:details.unverified')
                    )}
                  </Typography>
                )}
              </Box>
            </Box>
            <PreviousTickets
              contact={contact}
              history={contactHistory}
              statuses={statuses}
              now={now}
            />
          </>
        )}
      </Box>

      {channelIdentity}

      {records}

      <AssigneePicker
        id={assigneeId}
        buttonRef={assigneeButton}
        label={t('tickets:details.assignee')}
        assigneeId={ticket.assigneeId}
        assigneeName={assignee.name}
        agents={assignee.agents}
        loadCap={assignee.loadCap}
        departmentName={
          departments.find((department) => department.id === ticket.departmentId)?.name ?? ''
        }
        unavailable={assignee.unavailable}
        busy={busy}
        onChange={(next) => {
          onChange({ assigneeId: next });
        }}
      />

      <DetailsSelect
        id={statusId}
        disabled={busy}
        label={t('tickets:details.status')}
        value={ticket.status.id}
        slotProps={selectProps('status', statusKeys)}
        onChange={(event) => {
          onChange({ statusId: event.target.value });
        }}
      >
        {/* M14-02: Snoozed is entered through the Snooze menu, which asks for a time. */}
        {statuses
          .filter((status) => status.isSnoozed !== true || status.id === ticket.status.id)
          .map((status) => (
            <MenuItem key={status.id} value={status.id}>
              {statusName(status, locale)}
            </MenuItem>
          ))}
      </DetailsSelect>

      <DetailsSelect
        id={priorityId}
        disabled={busy}
        label={t('tickets:details.priority')}
        value={ticket.priority}
        slotProps={selectProps('priority', priorityKeys)}
        onChange={(event) => {
          onChange({ priority: event.target.value as TicketPriority });
        }}
      >
        {ticketPrioritySchema.options.map((priority) => (
          <MenuItem key={priority} value={priority}>
            {priorityLabel(priority)}
          </MenuItem>
        ))}
      </DetailsSelect>

      <DetailsSelect
        id={departmentId}
        disabled={busy || departments.length === 0}
        label={t('tickets:details.department')}
        value={departments.some((d) => d.id === ticket.departmentId) ? ticket.departmentId : ''}
        onChange={(event) => {
          onChange({ departmentId: event.target.value });
        }}
      >
        {departments.map((department) => (
          <MenuItem key={department.id} value={department.id}>
            {department.name}
          </MenuItem>
        ))}
      </DetailsSelect>

      <SlaCard
        ticket={ticket}
        sla={sla}
        statusLabel={statusName(ticket.status, locale)}
        departmentName={
          departments.find((department) => department.id === ticket.departmentId)?.name ?? ''
        }
        now={now}
        canConfigure={canConfigure}
      />

      {cards}

      <TicketTags
        tags={ticket.tags ?? []}
        brandTags={brandTags}
        canWrite={canWrite}
        buttonRef={tagsButton}
        onChange={onTagsChange}
      />

      <Box component="section">
        <Typography variant="caption" component="h2" sx={{ color: 'text.secondary' }}>
          {t('tickets:details.channel')}
        </Typography>
        <Box sx={{ marginBlockStart: 2 }}>
          <ChannelLabel channel={ticket.channel} />
        </Box>
      </Box>

      <CustomFieldsCard
        fields={customFields}
        values={ticket.custom}
        canWrite={canWrite}
        onSave={onCustomSave}
      />

      <LinkedTickets related={related} />

      <ParticipantsCard ticketId={ticket.id} />

      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {`${t('tickets:details.created')} · `}
        <bdi>{messageTime(ticket.createdAt, locale, now)}</bdi>
      </Typography>
    </Box>
  );
}
