import type {
  StatusColor,
  Ticket,
  TicketChannel,
  TicketPriority,
  TicketStatus,
} from '@helpdock/schemas';
import { Box, Typography } from '@mui/material';
import {
  Camera,
  Check,
  Clock,
  FileText,
  Globe,
  Mail,
  MessageCircle,
  MessagesSquare,
  PauseCircle,
  Phone,
  Plug,
  Send,
  SquarePen,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Trans } from 'react-i18next';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { useSemanticTokens } from '../../app/tokens.js';
import { usePriorityLabel } from '../../ticketing/priority-labels.tsx';
import { visuallyHidden } from '../../ui/visually-hidden.js';
import { PRIORITY_TONE, slaState, statusName } from './format.js';

/**
 * The indicators of DESIGN §6.2, as the ticket screens use them: a status pill,
 * a priority pill, the SLA timer and the channel label.
 *
 * They live here rather than in `packages/ui` because that package has no React
 * components yet (DESIGN §11 has the map; M0 shipped the tokens and the theme).
 * The anatomy is §6.2's, so moving them later is a move and not a rewrite.
 *
 * Nothing here says anything with colour alone (DESIGN §10): every badge
 * carries its own word, and the priority dot on a row has the priority in the
 * row's accessible name.
 */

type Tone = StatusColor | 'neutral';

/** A tinted pill: tint background, text in the hue's readable pair. */
export function Pill({
  tone,
  children,
  solid = false,
  dot = false,
  wrap = false,
  icon,
}: {
  readonly tone: Tone;
  readonly children: ReactNode;
  /** Urgent is the one badge drawn solid (DESIGN §6.2). */
  readonly solid?: boolean;
  readonly dot?: boolean;
  /** For a word somebody else wrote, such as a shop's status, which may be long. */
  readonly wrap?: boolean;
  readonly icon?: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();

  const background =
    tone === 'neutral'
      ? tokens['bg.muted']
      : solid
        ? tokens[`status.${tone}`]
        : tokens[`status.${tone}.tint`];
  const color =
    tone === 'neutral'
      ? tokens['text.secondary']
      : solid
        ? tokens['text.inverse']
        : tokens[`status.${tone}.text`];

  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1,
        ...(wrap ? { minHeight: 22, overflowWrap: 'anywhere' } : { height: 22 }),
        paddingInline: 2,
        borderRadius: '999px',
        backgroundColor: background,
        color,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: wrap ? 'normal' : 'nowrap',
        ...(tone === 'neutral' ? { border: `1px solid ${tokens['border.default']}` } : {}),
      }}
    >
      {dot ? (
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            backgroundColor:
              tone === 'neutral' ? tokens['border.strong'] : tokens[`status.${tone}`],
            flexShrink: 0,
          }}
        />
      ) : null}
      {icon}
      {children}
    </Box>
  );
}

export function StatusBadge({ status }: { readonly status: TicketStatus }): ReactNode {
  const { locale } = usePreferences();

  return (
    <Pill tone={status.color} dot>
      {statusName(status, locale)}
    </Pill>
  );
}

/** DESIGN §6.2: Urgent is solid danger; everything else is an outline. */
export function PriorityBadge({ priority }: { readonly priority: TicketPriority }): ReactNode {
  const priorityLabel = usePriorityLabel();

  return (
    <Pill tone={PRIORITY_TONE[priority]} solid={priority === 'urgent'}>
      {priorityLabel(priority)}
    </Pill>
  );
}

/**
 * The 8 px dot at the start of a `TicketRow`. The dot is colour alone, so the
 * priority is also there in words for a screen reader, and so in the row
 * link's accessible name (DESIGN §10).
 */
export function PriorityDot({ priority }: { readonly priority: TicketPriority }): ReactNode {
  const t = useT();
  const priorityLabel = usePriorityLabel();
  const tokens = useSemanticTokens();
  const tone = PRIORITY_TONE[priority];

  return (
    <>
      <Box
        component="span"
        aria-hidden="true"
        sx={{
          width: 8,
          height: 8,
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: tone === 'neutral' ? tokens['border.strong'] : tokens[`status.${tone}`],
        }}
      />
      <Box component="span" sx={visuallyHidden}>
        {t('tickets:list.priority', { priority: priorityLabel(priority) })}
      </Box>
    </>
  );
}

/**
 * DESIGN §6.2 SlaTimer. Four states: running, at risk, breached and paused —
 * and a fifth that draws nothing at all, because a ticket no policy covers has
 * no clock and an empty timer would read as zero.
 */
export function SlaTimer({
  ticket,
  now,
  compact = false,
}: {
  readonly ticket: Ticket;
  readonly now: number;
  /** The list prints the time alone; the header prints the whole sentence. */
  readonly compact?: boolean;
}): ReactNode {
  const t = useT();
  const state = slaState(ticket, now);

  if (state.kind === 'none') {
    return null;
  }

  if (state.kind === 'met') {
    return (
      <Pill tone="success" icon={<Check size={12} aria-hidden="true" />}>
        {t('tickets:sla.met')}
      </Pill>
    );
  }

  if (state.kind === 'paused') {
    return (
      <Pill tone="neutral" icon={<PauseCircle size={12} aria-hidden="true" />}>
        {t('tickets:sla.paused')}
      </Pill>
    );
  }

  if (state.kind === 'breached') {
    const resolution =
      ticket.sla == null ? ticket.firstResponseDueAt === null : ticket.sla.clock === 'resolution';
    const key = resolution ? 'tickets:sla.breachedResolution' : 'tickets:sla.breachedFirstResponse';

    return (
      <Pill tone="danger" icon={<Clock size={12} aria-hidden="true" />}>
        {compact ? t('tickets:sla.breached', { over: state.over }) : t(key, { over: state.over })}
      </Pill>
    );
  }

  return (
    <Pill
      tone={state.kind === 'atRisk' ? 'warning' : 'success'}
      icon={<Clock size={12} aria-hidden="true" />}
    >
      {state.reopened ? (
        t('tickets:sla.next', { remaining: state.remaining })
      ) : compact ? (
        // The list prints `4h` alone; a screen reader hears what it is.
        <>
          <span aria-hidden="true">{state.remaining}</span>
          <Box component="span" sx={visuallyHidden}>
            {t('tickets:sla.running', { remaining: state.remaining })}
          </Box>
        </>
      ) : (
        t('tickets:sla.running', { remaining: state.remaining })
      )}
    </Pill>
  );
}

/** DESIGN §5's channel icons; M14-08's routing trail draws its arrival with them too. */
export const CHANNEL_ICONS = {
  email: Mail,
  chat: MessageCircle,
  telegram: Send,
  form: FileText,
  api: Plug,
  manual: SquarePen,
  whatsapp: Phone,
  messenger: MessagesSquare,
  instagram: Camera,
  portal: Globe,
} as const;

/** DESIGN §6.2 ChannelIcon: a 14 px icon and the channel's name beside it. */
export function ChannelLabel({
  channel,
  departmentName,
  handle,
  account,
}: {
  readonly channel: TicketChannel;
  readonly departmentName?: string | undefined;
  /** Who on the channel, when it is not an address: Telegram's "@mona_k" (M6-02). */
  readonly handle?: string | undefined;
  /**
   * The brand's own number, Page or `@handle` a WhatsApp, Messenger or Instagram
   * ticket is with: "WhatsApp · +1 555 0142 · Support" (M10-08). The customer is
   * named in the details panel, not here.
   */
  readonly account?: string | undefined;
}): ReactNode {
  const t = useT();
  const Icon = CHANNEL_ICONS[channel];
  const channelName = t(`tickets:channel.${channel}`);
  // The brand's number or handle is an isolate of its own (DESIGN §7): inside
  // the Arabic label a bare "+1 555 0142" reads back to front.
  const name: ReactNode =
    account !== undefined ? (
      <Trans
        ns="tickets"
        i18nKey="meta.chip"
        values={{ channel: channelName, account }}
        components={{ bdi: <bdi /> }}
      />
    ) : handle === undefined ? (
      channelName
    ) : (
      t('tickets:telegram.chip', { channel: channelName, username: handle })
    );

  return (
    <Typography
      variant="caption"
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}
    >
      <Icon size={14} aria-hidden="true" />
      <bdi>
        {name}
        {departmentName === undefined ? null : ` · ${departmentName}`}
      </bdi>
    </Typography>
  );
}

/**
 * The platform icon alone, for a row that has no room for its name (the ticket
 * list, M10-08): DESIGN §6.2 ChannelIcon, with a visually hidden platform name
 * after it so the icon is not the only thing that says which platform.
 */
export function ChannelMark({ channel }: { readonly channel: TicketChannel }): ReactNode {
  const t = useT();
  const Icon = CHANNEL_ICONS[channel];

  return (
    <>
      <Icon size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
      <Box component="span" sx={visuallyHidden}>
        {t(`tickets:channel.${channel}`)}
      </Box>
    </>
  );
}
