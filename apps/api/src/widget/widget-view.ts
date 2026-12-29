import type { Attachment as AttachmentRow, TicketMessage as TicketMessageRow } from '@helpdock/db';
import type {
  WidgetAttachment,
  WidgetConversation,
  WidgetConversationHours,
  WidgetMessage,
} from '@helpdock/schemas';
import { readAiMeta, toWidgetMessageAi } from '../ai/auto-reply/ai-meta.js';
import { confirmableByCode, mayShowMessage } from '../ai/auto-reply/record-visibility.js';
import type { AgentCard } from './agent-cards.js';
import type { TicketWithStatus } from './widget.repository.js';

/**
 * Rows as a visitor sees them (DOMAIN-RULES §1.3, layer 4). The shapes have
 * no field for a note, an internal author id, an object key or an agent's
 * full name, so none of them can leak through a response or a socket frame.
 */

const AUTHOR = {
  contact: 'visitor',
  staff: 'agent',
  ai: 'ai',
  system: 'system',
} as const;

export const toWidgetAttachment = (row: AttachmentRow): WidgetAttachment => ({
  id: row.id,
  kind: row.kind,
  name: row.originalName,
  mime: row.mime,
  size: row.size,
  status: row.status,
});

export interface MessageViewOptions {
  /** What a visitor may see of each staff author, by user id. */
  readonly agents: ReadonlyMap<string, AgentCard>;
  /** The brand's "Show the agent's name and photo" (M4-08). */
  readonly showAgentIdentity: boolean;
  /** M24-09: `visibleRecordAnswers` for this viewer. Left out, none of them is shown. */
  readonly visibleRecordAnswers?: ReadonlySet<string>;
  /** M24-13: who is reading, to offer a new code for an answer it would show. */
  readonly visitorId?: string;
}

export const toWidgetMessage = (
  row: TicketMessageRow,
  files: readonly AttachmentRow[],
  { agents, showAgentIdentity, visibleRecordAnswers = new Set(), visitorId }: MessageViewOptions,
): WidgetMessage => {
  const author = AUTHOR[row.authorType];
  const card =
    showAgentIdentity && author === 'agent' && row.authorId !== null
      ? agents.get(row.authorId)
      : undefined;

  const view: WidgetMessage = {
    id: row.id,
    conversationId: row.ticketId,
    seq: row.seq,
    clientId: author === 'visitor' ? row.clientId : null,
    author,
    agent:
      card === undefined ? null : { name: card.name, title: card.title, avatarUrl: card.avatarUrl },
    text: answerOf(row) ?? row.bodyText,
    html: author === 'visitor' || answerOf(row) !== undefined ? null : row.bodyHtml,
    attachments: files.map(toWidgetAttachment),
    ...aiOf(row),
    ...(isEmailConfirmed(row) ? { event: 'email_confirmed' as const, html: null } : {}),
    createdAt: row.createdAt.toISOString(),
  };
  if (mayShowMessage(row, visibleRecordAnswers)) {
    return view;
  }
  const owner = readAiMeta(row.aiMeta)?.recordsFor;
  return withheld(view, visitorId !== undefined && confirmableByCode(row, owner, visitorId));
};

const isEmailConfirmed = (row: TicketMessageRow): boolean =>
  row.authorType === 'system' && readAiMeta(row.aiMeta)?.kind === 'email_confirmed';

/** M24-09: somebody else's record answer, as this viewer gets it: that there is one. */
const withheld = (view: WidgetMessage, confirmEmail: boolean): WidgetMessage => ({
  ...view,
  text: '',
  html: null,
  attachments: [],
  ai: {
    kind: view.ai?.kind ?? 'answer',
    citations: [],
    feedback: null,
    hidden: true,
    ...(confirmEmail ? { confirmEmail: true } : {}),
  },
});

/** M7-06: an assistant answer's text without the sources list, which the widget draws itself. */
const answerOf = (row: TicketMessageRow): string | undefined =>
  row.authorType === 'ai' ? (readAiMeta(row.aiMeta)?.answer ?? undefined) : undefined;

/** M7-06: an assistant message's sources and the visitor's feedback on it. */
const aiOf = (row: TicketMessageRow): Pick<WidgetMessage, 'ai'> => {
  const ai = row.authorType === 'ai' ? toWidgetMessageAi(row.aiMeta) : undefined;
  return ai === undefined ? {} : { ai };
};

export const toWidgetConversation = (
  { ticket, status }: TicketWithStatus,
  lastSeq: number,
  continuedById: string | null,
  hours: WidgetConversationHours,
  emailCode?: WidgetConversation['emailCode'],
): WidgetConversation => ({
  id: ticket.id,
  reference: `${ticket.prefix}-${String(ticket.number)}`,
  subject: ticket.subject,
  state: status.systemState === 'closed' || ticket.mergedIntoId !== null ? 'closed' : 'open',
  channel: ticket.channel,
  lastSeq,
  continuedById,
  aiHandedOff: ticket.aiEligibleAt !== null && ticket.aiPausedAt !== null,
  hours,
  ...(emailCode === undefined ? {} : { emailCode }),
  createdAt: ticket.createdAt.toISOString(),
  updatedAt: ticket.updatedAt.toISOString(),
});
