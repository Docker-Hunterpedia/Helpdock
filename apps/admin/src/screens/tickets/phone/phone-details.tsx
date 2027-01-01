import type { CustomFieldDef } from '@helpdock/schemas';
import { ticketPrioritySchema } from '@helpdock/schemas';
import { Box, Link as MuiLink, TextField, Typography } from '@mui/material';
import {
  BadgeCheck,
  Clock,
  History,
  Link2,
  List,
  type LucideIcon,
  Route,
  Shield,
  Smile,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { contactRoute } from '../../../app/route-paths.js';
import { usePriorityLabel } from '../../../ticketing/priority-labels.tsx';
import { fieldLabelOf } from '../../../tickets/custom-values.js';
import { tagLabel, toggleTag } from '../../../tickets/tags.js';
import { BottomSheet } from '../../../ui/bottom-sheet.tsx';
import { PresenceDot } from '../../../ui/presence-dot.tsx';
import { useChoiceLayer } from '../../../ui/use-history-layer.js';
import { TagChip } from '../../admin/ticketing/tag-chip.tsx';
import { AgentLoad, matchesSearch } from '../assignee-picker.tsx';
import { ChannelLabel, PriorityBadge, StatusBadge } from '../badges.tsx';
import { CustomFieldsCard } from '../custom-fields-card.tsx';
import type { DetailsPanelProps } from '../details-panel.tsx';
import { messageTime, statusName } from '../format.js';
import { LinkedTickets } from '../linked-tickets.tsx';
import { ParticipantsCard } from '../participants-card.tsx';
import { PinnedFieldChip, pinnedValueOf } from '../pinned-field-chip.tsx';
import { PreviousTickets } from '../previous-tickets.tsx';
import { SlaCard } from '../sla-card.tsx';
import { ImportedChip } from '../ticket-header.tsx';
import { SheetRow } from './sheet-row.tsx';
import { TOUCH_TARGETS } from './touch.js';

/**
 * The details below 600 px (`Admin/Mobile-Details`, M17-07): everything the
 * DetailsPanel holds, in a BottomSheet. The five things agents change most are
 * rows that open a choice and save at once; the rest are parts that reuse the
 * panel's own cards.
 */

export interface DetailCards {
  readonly routing: ReactNode;
  readonly time: ReactNode;
  readonly fields: ReactNode;
  readonly csat: ReactNode;
  readonly ai: ReactNode;
  readonly portal: ReactNode;
}

type Part =
  | 'contact'
  | 'previous'
  | 'custom'
  | 'routing'
  | 'time'
  | 'linked'
  | 'participants'
  | 'csat'
  | 'portal'
  | 'ai';

export function PhoneDetails({
  open,
  onClose,
  panel,
  cards,
  closeFields,
  pinnedField,
  departmentName,
  channelHandle,
  channelAccount,
}: {
  readonly open: boolean;
  onClose(): void;
  readonly panel: DetailsPanelProps;
  readonly cards: DetailCards;
  /** Every ticket field, as the close gate reads them. */
  readonly closeFields: readonly CustomFieldDef[];
  readonly pinnedField: CustomFieldDef | undefined;
  readonly departmentName: string | undefined;
  readonly channelHandle: string | undefined;
  readonly channelAccount: string | undefined;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const priorityLabel = usePriorityLabel();
  const navigate = useNavigate();
  const { choice, show, hide } = useChoiceLayer('details');
  const [term, setTerm] = useState('');
  const { ticket, contact, statuses, departments, brandTags, assignee, canWrite, busy, request } =
    panel;

  // M14-01: `a`, `s`, `p` and `t` open the sheet, then the choice inside it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` is stable enough for one request.
  useEffect(() => {
    if (request == null || !open) {
      return;
    }
    if (canWrite) {
      show(request.control);
    }
    panel.onRequestHandled?.();
  }, [request, open]);

  const held = (ticket.tags ?? []).map((tag) => tag.id);
  const pinnedValue = pinnedValueOf(ticket, pinnedField);
  const emptyRequired = closeFields.filter((field) => {
    const value = ticket.custom[field.key];
    return (
      field.requiredToClose &&
      (value === undefined || value === null || value === '' || value === false)
    );
  });
  const history = panel.contactHistory;

  /** A link out of the sheet replaces the sheet's own history entry. */
  const followInApp = (event: MouseEvent): void => {
    const link = (event.target as Element).closest('a');
    const href = link?.getAttribute('href');
    if (
      href?.startsWith('/') !== true ||
      link?.target === '_blank' ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    void navigate(href, { replace: true });
  };

  const partRow = (
    part: Part,
    icon: LucideIcon,
    label: string,
    caption?: string | undefined,
  ): ReactNode => (
    <SheetRow
      icon={icon}
      label={label}
      caption={caption}
      opens={part}
      onClick={() => {
        show(part);
      }}
    />
  );

  /** A row that changes something; without `ticket:write` it only says the value. */
  const changeRow = (id: string, label: string, value: ReactNode): ReactNode => (
    <SheetRow
      label={label}
      value={value}
      opens={canWrite ? id : undefined}
      disabled={!canWrite || busy}
      onClick={() => {
        show(id);
      }}
    />
  );

  const pick = (save: () => void) => (): void => {
    save();
    hide();
  };

  const titles: Record<string, string> = {
    status: t('tickets:details.status'),
    priority: t('tickets:details.priority'),
    assignee: t('tickets:details.assignee'),
    department: t('tickets:details.department'),
    tags: t('tickets:details.tags'),
    contact: t('tickets:details.contact'),
    previous: t('tickets:details.previous'),
    custom: t('tickets:details.custom'),
    routing: t('tickets:routing.heading'),
    time: t('tickets:time.heading'),
    linked: t('tickets:details.linked'),
    participants: t('tickets:participants.title'),
    csat: t('tickets:csat.heading'),
    portal: t('tickets:portal.title'),
    ai: t('tickets:autoReply.card'),
  };

  const body = (): ReactNode => {
    switch (choice) {
      case 'status':
        return statuses
          .filter((status) => status.isSnoozed !== true || status.id === ticket.status.id)
          .map((status) => (
            <SheetRow
              key={status.id}
              label={statusName(status, locale)}
              caption={
                status.systemState === 'closed' &&
                status.id !== ticket.status.id &&
                emptyRequired.length > 0
                  ? t('tickets:phone.fillFirst', {
                      fields: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
                        emptyRequired.map((field) => fieldLabelOf(closeFields, field.key, locale)),
                      ),
                    })
                  : undefined
              }
              checked={status.id === ticket.status.id}
              onClick={pick(() => {
                if (status.id !== ticket.status.id) {
                  panel.onChange({ statusId: status.id });
                }
              })}
            />
          ));
      case 'priority':
        return ticketPrioritySchema.options.map((priority) => (
          <SheetRow
            key={priority}
            label={priorityLabel(priority)}
            checked={priority === ticket.priority}
            onClick={pick(() => {
              if (priority !== ticket.priority) {
                panel.onChange({ priority });
              }
            })}
          />
        ));
      case 'department':
        return departments.map((department) => (
          <SheetRow
            key={department.id}
            label={department.name}
            checked={department.id === ticket.departmentId}
            onClick={pick(() => {
              if (department.id !== ticket.departmentId) {
                panel.onChange({ departmentId: department.id });
              }
            })}
          />
        ));
      case 'assignee': {
        const choose = (next: string | null): void => {
          setTerm('');
          hide();
          if (next !== ticket.assigneeId) {
            panel.onChange({ assigneeId: next });
          }
        };
        const shown = assignee.agents.filter((agent) => matchesSearch(agent.name, term));
        return (
          <>
            <Box sx={{ paddingInline: 4, paddingBlockEnd: 2, ...TOUCH_TARGETS }}>
              <TextField
                type="search"
                fullWidth
                size="small"
                value={term}
                placeholder={t('tickets:details.picker.search')}
                onChange={(event) => {
                  setTerm(event.target.value);
                }}
                slotProps={{ htmlInput: { 'aria-label': t('tickets:details.picker.search') } }}
              />
            </Box>
            <SheetRow
              label={t('tickets:details.unassigned')}
              checked={ticket.assigneeId === null}
              onClick={() => {
                choose(null);
              }}
            />
            {shown.map((agent) => (
              <SheetRow
                key={agent.userId}
                label={
                  <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <PresenceDot status={agent.presence} />
                    {agent.name}
                  </Box>
                }
                value={<AgentLoad agent={agent} loadCap={assignee.loadCap} />}
                checked={agent.userId === ticket.assigneeId}
                onClick={() => {
                  choose(agent.userId);
                }}
              />
            ))}
            {shown.length === 0 ? (
              <Typography variant="body2" sx={{ padding: 4, color: 'text.secondary' }}>
                {assignee.unavailable
                  ? t('tickets:details.picker.unavailable')
                  : t('tickets:details.picker.noMatch')}
              </Typography>
            ) : null}
          </>
        );
      }
      case 'tags':
        return brandTags.length === 0 ? (
          <Typography variant="body2" sx={{ padding: 4, color: 'text.secondary' }}>
            {t('tickets:details.tagPicker.none')}
          </Typography>
        ) : (
          brandTags.map((tag) => (
            <SheetRow
              key={tag.id}
              label={tagLabel(tag, locale)}
              checked={held.includes(tag.id)}
              multiple
              onClick={() => {
                panel.onTagsChange(toggleTag(held, tag.id));
              }}
            />
          ))
        );
      default:
        return part(choice as Part);
    }
  };

  const part = (name: Part): ReactNode => {
    const content: Record<Part, ReactNode> = {
      contact:
        contact === null ? (
          <Typography variant="body2">{t('tickets:details.noContact')}</Typography>
        ) : (
          <>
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
                    <BadgeCheck size={12} aria-hidden="true" />
                    {t('tickets:details.verified')}
                  </>
                ) : (
                  t('tickets:details.unverified')
                )}
              </Typography>
            )}
            {panel.channelIdentity}
          </>
        ),
      previous:
        contact === null ? null : (
          <PreviousTickets
            contact={contact}
            history={history}
            statuses={statuses}
            now={panel.now}
          />
        ),
      custom: (
        <CustomFieldsCard
          fields={panel.customFields}
          values={ticket.custom}
          canWrite={canWrite}
          onSave={panel.onCustomSave}
        />
      ),
      routing: cards.routing,
      time: cards.time,
      linked: <LinkedTickets related={panel.related} />,
      participants: <ParticipantsCard ticketId={ticket.id} />,
      csat: cards.csat,
      portal: cards.portal,
      ai: cards.ai,
    };

    return (
      <Box sx={{ padding: 4, display: 'flex', flexDirection: 'column', gap: 4, ...TOUCH_TARGETS }}>
        {content[name]}
      </Box>
    );
  };

  const main = (): ReactNode => (
    <>
      <Box sx={{ paddingInline: 4, paddingBlockEnd: 3, display: 'grid', gap: 2, ...TOUCH_TARGETS }}>
        <Typography variant="body2" dir="auto" sx={{ fontWeight: 600 }}>
          {ticket.subject}
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2 }}>
          {pinnedField === undefined || pinnedValue === null ? null : (
            <PinnedFieldChip def={pinnedField} value={pinnedValue} size="header" />
          )}
          <ImportedChip ticket={ticket} />
          <ChannelLabel
            channel={ticket.channel}
            departmentName={departmentName}
            handle={channelHandle}
            account={channelAccount}
          />
        </Box>
      </Box>
      {changeRow('status', t('tickets:details.status'), <StatusBadge status={ticket.status} />)}
      {changeRow(
        'priority',
        t('tickets:details.priority'),
        <PriorityBadge priority={ticket.priority} />,
      )}
      {changeRow(
        'assignee',
        t('tickets:details.assignee'),
        <bdi>{assignee.name ?? t('tickets:details.unassigned')}</bdi>,
      )}
      {changeRow(
        'department',
        t('tickets:details.department'),
        departments.find((row) => row.id === ticket.departmentId)?.name ?? '—',
      )}
      {changeRow(
        'tags',
        t('tickets:details.tags'),
        (ticket.tags ?? []).length === 0
          ? t('tickets:details.noTags')
          : (ticket.tags ?? []).map((tag) => <TagChip key={tag.id} tag={tag} />),
      )}
      <Box sx={{ padding: 4, display: 'flex', flexDirection: 'column', gap: 4, ...TOUCH_TARGETS }}>
        <SlaCard
          ticket={ticket}
          sla={panel.sla}
          statusLabel={statusName(ticket.status, locale)}
          departmentName={departmentName ?? ''}
          now={panel.now}
          canConfigure={panel.canConfigure ?? false}
        />
        {cards.fields}
        {/* Draws nothing when no connected system applies. */}
        {panel.records}
      </Box>
      {partRow(
        'contact',
        User,
        t('tickets:details.contact'),
        contact === null
          ? t('tickets:details.noContact')
          : t('tickets:phone.contactSummary', {
              name: contact.name,
              state: contact.primaryIdentity?.verified
                ? t('tickets:details.verified')
                : t('tickets:details.unverified'),
            }),
      )}
      {contact === null || history === 'failed'
        ? null
        : partRow(
            'previous',
            History,
            t('tickets:details.previous'),
            history === 'loading'
              ? undefined
              : [
                  t('tickets:phone.previousCount', { count: history.count }),
                  ...(history.hiddenCount > 0
                    ? [t('tickets:details.hiddenTickets', { count: history.hiddenCount })]
                    : []),
                ].join(' · '),
          )}
      {partRow(
        'custom',
        List,
        t('tickets:details.custom'),
        emptyRequired.length > 0
          ? t('tickets:phone.requiredCount', { count: emptyRequired.length })
          : undefined,
      )}
      {partRow('routing', Route, t('tickets:routing.heading'))}
      {cards.time === null ? null : partRow('time', Clock, t('tickets:time.heading'))}
      {partRow(
        'linked',
        Link2,
        t('tickets:details.linked'),
        panel.related.length > 0
          ? t('tickets:phone.linkedCount', { count: panel.related.length })
          : t('tickets:details.noLinked'),
      )}
      {partRow('participants', Users, t('tickets:participants.title'))}
      {cards.csat === null ? null : partRow('csat', Smile, t('tickets:csat.heading'))}
      {cards.portal === null ? null : partRow('portal', Shield, t('tickets:portal.title'))}
      {cards.ai === null ? null : partRow('ai', Sparkles, t('tickets:autoReply.card'))}
      <Typography variant="caption" component="p" sx={{ padding: 4, color: 'text.secondary' }}>
        {`${t('tickets:details.created')} · `}
        <bdi>{messageTime(ticket.createdAt, locale, panel.now)}</bdi>
      </Typography>
    </>
  );

  return (
    <BottomSheet
      open={open}
      title={choice === null ? t('tickets:phone.details') : (titles[choice] ?? '')}
      onClose={onClose}
      onBack={choice === null ? undefined : hide}
    >
      <div onClickCapture={followInApp}>{choice === null ? main() : body()}</div>
    </BottomSheet>
  );
}
