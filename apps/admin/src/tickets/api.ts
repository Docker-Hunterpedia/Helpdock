import type { CustomerLocale } from '@helpdock/i18n';
import type {
  AssignableAgentList,
  BulkRequest,
  BulkResponse,
  BulkUndoResponse,
  MacroRunRequest,
  MacroRunResponse,
  MarkSpamRequest,
  MentionCandidateList,
  MessageCreateRequest,
  RenderedMacro,
  ReplyTargetRefusal,
  SnoozePresets,
  Ticket,
  TicketActivityList,
  TicketActivityQuery,
  TicketAiCalls,
  TicketAiState,
  TicketCcRequest,
  TicketChannel,
  TicketCreateRequest,
  TicketDetail,
  TicketFieldFilter,
  TicketLifecycleRefusal,
  TicketList,
  TicketMailboxList,
  TicketMergeRequest,
  TicketMergeResult,
  TicketMessage,
  TicketMessagePage,
  TicketParticipantList,
  TicketPortalView,
  TicketPriority,
  TicketRouting,
  TicketSort,
  TicketSortDirection,
  TicketSpamSender,
  TicketSplitRequest,
  TicketStatusList,
  TicketSystemState,
  TicketTagList,
  TicketUpdateRequest,
  TicketView,
  TicketViewCountList,
  TicketViewCreateInput,
  TicketViewList,
  TicketViewUpdateInput,
  TimeEntryCreateRequest,
  TimeEntryList,
} from '@helpdock/schemas';

/**
 * Everything the ticket workspace needs, and nothing else.
 * `MockTicketsApi` is the fixture the unit tests and the mock Playwright
 * projects run against; `HttpTicketsApi` is the real service (M1-02, M1-03).
 *
 * The shape mirrors `ContactsApi`: one interface, two adapters, DTOs that are
 * the very schemas `apps/api` declares its responses with.
 *
 * **"Not found" has no error of its own,** unlike the refusals of staff and
 * contacts, and that is the point rather than an omission. DOMAIN-RULES §1.2
 * requires it to be unreadable: a ticket in another department answers 404 by
 * id, by cursor and by activity alike, and "not found" must not be
 * distinguishable from "not yours". So it crosses as whatever the transport
 * threw and every screen draws the same sentence. The one exception is a rule
 * a person can act on — a merged ticket, a closed unmerge window — which is
 * {@link TicketLifecycleError} below.
 */
export interface TicketsApi {
  /** The brand's statuses: the picker's options and what a badge is drawn from. */
  statuses(brandId: string): Promise<TicketStatusList>;
  /** M14-26: the brand's mailboxes, for the "Mailbox" filter. */
  mailboxes(brandId: string): Promise<TicketMailboxList>;
  list(brandId: string, query?: TicketQuery): Promise<TicketList>;
  ticket(brandId: string, ticketId: string): Promise<TicketDetail>;
  /** The catch-up read of DOMAIN-RULES §7: everything after a `seq`. */
  messages(brandId: string, ticketId: string, after?: number): Promise<TicketMessagePage>;
  activity(
    brandId: string,
    ticketId: string,
    query?: TicketActivityQuery,
  ): Promise<TicketActivityList>;

  create(brandId: string, request: TicketCreateRequest): Promise<TicketDetail>;
  update(brandId: string, ticketId: string, request: TicketUpdateRequest): Promise<Ticket>;
  reply(brandId: string, ticketId: string, request: MessageCreateRequest): Promise<TicketMessage>;

  /**
   * M1-06's replace: `tagIds` is the whole set the ticket carries afterwards,
   * and the answer is that set as the api stored it.
   */
  setTags(brandId: string, ticketId: string, tagIds: readonly string[]): Promise<TicketTagList>;

  // ---------------------------------------------------------------- M1-11

  /** What the "Mark as spam" dialog reads before it opens. */
  spamSender(brandId: string, ticketId: string): Promise<TicketSpamSender>;
  /** Moves the ticket to Spam and, when asked, blocks its sender in the same transaction. */
  markSpam(brandId: string, ticketId: string, request: MarkSpamRequest): Promise<Ticket>;
  /** "Not spam": back to the brand's default open status. */
  unmarkSpam(brandId: string, ticketId: string): Promise<Ticket>;

  /**
   * M1-07: who the assignee picker may offer for a ticket in this department —
   * names, presence and load, and nothing an Agent's permission does not cover.
   */
  assignable(brandId: string, departmentId: string): Promise<AssignableAgentList>;

  /** M1-13: the contact, the CCs and the staff of a ticket (DOMAIN-RULES §2.5). */
  participants(brandId: string, ticketId: string): Promise<TicketParticipantList>;
  addCc(
    brandId: string,
    ticketId: string,
    request: TicketCcRequest,
  ): Promise<TicketParticipantList>;
  removeCc(
    brandId: string,
    ticketId: string,
    participantId: string,
  ): Promise<TicketParticipantList>;

  /** M21-06: the details panel's "Private to the requester" switch; answers with who sees the ticket now. */
  setPortalPrivate(brandId: string, ticketId: string, value: boolean): Promise<TicketPortalView>;

  /** M1-12's Time card. Every write answers with the whole list and its total. */
  timeEntries(brandId: string, ticketId: string): Promise<TimeEntryList>;
  logTime(
    brandId: string,
    ticketId: string,
    request: TimeEntryCreateRequest,
  ): Promise<TimeEntryList>;
  deleteTimeEntry(brandId: string, ticketId: string, entryId: string): Promise<TimeEntryList>;

  /** M14-02: the Snooze menu's four items as instants, against the ticket's department calendar. */
  snoozePresets(brandId: string, ticketId: string, timeZone: string): Promise<SnoozePresets>;

  /** M14-08: "How it got here", composed by the api from the ticket's activity. */
  routing(brandId: string, ticketId: string): Promise<TicketRouting>;

  /**
   * M14-04. One bulk edit (DOMAIN-RULES §2.7): `mode: 'preview'` writes nothing
   * and answers per ticket; `mode: 'apply'` names the ids the preview said
   * would change and is all or nothing. A stale apply is a
   * {@link TicketLifecycleError} `bulk-changed`.
   */
  bulk(brandId: string, request: BulkRequest): Promise<BulkResponse>;
  /** M14-04. Puts a bulk edit back, inside its 60 seconds and by the person who made it. */
  undoBulk(brandId: string, operationId: string): Promise<BulkUndoResponse>;

  /** M1-09. Closes `ticketId` into `request.primaryTicketId` (DOMAIN-RULES §2.4). */
  merge(brandId: string, ticketId: string, request: TicketMergeRequest): Promise<TicketMergeResult>;
  /** M1-09. Undoes the merge of `ticketId`, inside its 24 hours. */
  unmerge(brandId: string, ticketId: string): Promise<TicketMergeResult>;
  /** M1-09. Copies messages of `ticketId` onto a new ticket, and answers with it. */
  split(brandId: string, ticketId: string, request: TicketSplitRequest): Promise<TicketDetail>;

  // ---------------------------------------------------------------- M7-06

  /** The ticket's AI log: every model call, for the AILogDisclosure and the "AI on this ticket" card. */
  aiCalls(brandId: string, ticketId: string): Promise<TicketAiCalls>;
  /** "Return to assistant": ends the pause of DOMAIN-RULES §9, audited. */
  resumeAssistant(brandId: string, ticketId: string): Promise<TicketAiState>;

  // ---------------------------------------------------------------- M1-05

  /** The views the reader may see: shared ones first, then their own. */
  views(brandId: string): Promise<TicketViewList>;
  /** One capped count per view in the sidebar. */
  viewCounts(brandId: string): Promise<TicketViewCountList>;
  createView(brandId: string, request: TicketViewCreateInput): Promise<TicketView>;
  updateView(brandId: string, viewId: string, request: TicketViewUpdateInput): Promise<TicketView>;
  deleteView(brandId: string, viewId: string): Promise<void>;
  /** Some views in a new order: all shared, or all the reader's own. */
  reorderViews(brandId: string, viewIds: readonly string[]): Promise<TicketViewList>;

  // ---------------------------------------------------------------- M3-06

  /** A macro or canned response filled in for this ticket, signed by the reader. */
  renderMacro(
    brandId: string,
    ticketId: string,
    macroId: string,
    locale?: CustomerLocale,
  ): Promise<RenderedMacro>;
  /** The reply and the kept actions, in one request and one activity entry. */
  runMacro(brandId: string, ticketId: string, request: MacroRunRequest): Promise<MacroRunResponse>;

  // ---------------------------------------------------------------- M14-15

  /** Who a note on this ticket can `@`-mention: people who can see its department. */
  mentionCandidates(
    brandId: string,
    ticketId: string,
    query?: string,
  ): Promise<MentionCandidateList>;
}

/**
 * A transition DOMAIN-RULES §2.2 or §2.4 has no row for (M1-08, M1-09): the
 * ticket is merged, the merge window has closed, the primary was itself
 * merged. Unlike "not found", these are rules a person can act on, so the
 * `reason` picks a translated sentence — the same arrangement `TicketingError`
 * has for the settings screens.
 */
/**
 * M14-31. A public reply whose target email the api refused. `gone` is the one
 * the composer words ("That message is no longer available"); nothing was sent.
 */
export class ReplyTargetError extends Error {
  readonly reason: ReplyTargetRefusal;

  constructor(reason: ReplyTargetRefusal) {
    super(`reply-to: ${reason}`);
    this.name = 'ReplyTargetError';
    this.reason = reason;
  }
}

export const isReplyTargetError = (error: unknown): error is ReplyTargetError =>
  error instanceof ReplyTargetError;

export class TicketLifecycleError extends Error {
  readonly reason: TicketLifecycleRefusal;
  /**
   * M14-17. On `fields-required-to-close`, the custom field keys that are
   * still empty; empty for every other refusal.
   */
  readonly fields: readonly string[];

  constructor(reason: TicketLifecycleRefusal, fields?: readonly string[]) {
    super(`ticket: ${reason}`);
    this.name = 'TicketLifecycleError';
    this.reason = reason;
    this.fields = fields ?? [];
  }
}

export const isTicketLifecycleError = (error: unknown): error is TicketLifecycleError =>
  error instanceof TicketLifecycleError;

/**
 * What a list asks for. It is the request side of `ticketListQuerySchema` with
 * every default left off: the api applies `sort`, `direction` and `limit`, and
 * a client that repeated them would be a second place they could disagree.
 *
 * Every repeatable filter is an array, because `status=a&status=b` is what a
 * query string makes of one, and `assigneeId` carries `'unassigned'` as a value
 * rather than a flag of its own so that "mine or nobody's" cannot be asked for
 * twice in one request.
 */
export interface TicketQuery {
  readonly statusId?: readonly string[];
  readonly systemState?: readonly TicketSystemState[];
  readonly priority?: readonly TicketPriority[];
  readonly departmentId?: readonly string[];
  readonly channel?: readonly TicketChannel[];
  /** M14-26. The mailboxes the ticket arrived at (any of). */
  readonly mailboxId?: readonly string[];
  /** M14-26. The address the customer wrote to, exactly. */
  readonly toAddress?: string;
  /** People, `unassigned`, or `me` — the reader, resolved by the api (M1-05). */
  readonly assigneeId?: readonly string[];
  /** All-of: a ticket matches when it carries every tag named (M1-06). */
  readonly tagIds?: readonly string[];
  /** Only tickets whose SLA has run out (M1-05). */
  readonly overdue?: boolean;
  readonly imported?: boolean;
  /** M14-16. Filters on ticket custom fields; all of them have to match. */
  readonly fieldFilter?: readonly TicketFieldFilter[];
  /** M14-02. `exclude` (the api's default), `only` (the Snoozed view) or `include`. */
  readonly snoozed?: 'exclude' | 'only' | 'include';
  /** Free text: every word of the subject and first message, with a fuzzy fallback (ADR 0011). */
  readonly q?: string;
  readonly sort?: TicketSort;
  readonly direction?: TicketSortDirection;
  /** Opaque, from the previous page's `nextCursor`. Keyset, never an offset. */
  readonly cursor?: string;
  readonly limit?: number;
}
