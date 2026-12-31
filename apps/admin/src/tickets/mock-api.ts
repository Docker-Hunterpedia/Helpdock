import type { CustomerLocale } from '@helpdock/i18n';
import type {
  AiCallView,
  AssignableAgentList,
  Attachment,
  BulkChanges,
  BulkRequest,
  BulkResponse,
  BulkTicketResult,
  BulkUndoResponse,
  ContactTimeline,
  Macro,
  MacroRunRequest,
  MacroRunResponse,
  MarkSpamRequest,
  MentionCandidateList,
  MergedTicket,
  MessageCreateRequest,
  RelatedTicket,
  RenderedMacro,
  SnoozePresets,
  Tag,
  Ticket,
  TicketActivityEntry,
  TicketActivityList,
  TicketActivityQuery,
  TicketAiCalls,
  TicketAiState,
  TicketCc,
  TicketCcRequest,
  TicketCreateRequest,
  TicketCsat,
  TicketDetail,
  TicketFieldFilter,
  TicketLink,
  TicketList,
  TicketMailbox,
  TicketMailboxList,
  TicketMergeRequest,
  TicketMergeResult,
  TicketMessage,
  TicketMessagePage,
  TicketParticipantList,
  TicketPortalView,
  TicketPriority,
  TicketRelation,
  TicketRouting,
  TicketSpamSender,
  TicketSplitRequest,
  TicketStatus,
  TicketStatusList,
  TicketTagList,
  TicketUpdateRequest,
  TicketView,
  TicketViewCountList,
  TicketViewCreateInput,
  TicketViewFilters,
  TicketViewList,
  TicketViewUpdateInput,
  TimeEntry,
  TimeEntryCreateRequest,
  TimeEntryList,
} from '@helpdock/schemas';
import {
  BULK_OPERATIONS_PER_MINUTE,
  BULK_UNDO_WINDOW_SECONDS,
  customValuesSchema,
  mergeCustomValues,
  missingRequiredToClose,
  normaliseEmail,
  renderSegments,
  SNOOZE_MAX_MS,
  SNOOZE_MIN_MS,
  splitName,
  TICKET_PAGE_SIZE_DEFAULT,
  ticketActivityQuerySchema,
  UNMERGE_WINDOW_MS,
} from '@helpdock/schemas';
import { AuthError } from '../auth/api.js';
import { ContactError } from '../contacts/api.js';
import {
  MOCK_CONTACT_ACCOUNT,
  MOCK_CONTACT_ARABIC,
  MOCK_CONTACT_GMAIL,
  MOCK_CONTACT_MONA,
  MOCK_CONTACT_VISITOR,
  seedContactName,
} from '../contacts/mock-api.js';
import { MOCK_CSAT_TOKENS } from '../csat/mock-api.js';
import type { MockAttachmentUploader } from '../media/mock-uploader.js';
import { MetaError } from '../meta/api.js';
import {
  MOCK_META_CONVERSATIONS,
  mockAnchorAt,
  mockReplyWindow,
} from '../meta/mock-conversations.js';
import { MOCK_DEPARTMENTS, MOCK_SELF_ID } from '../staff/mock-api.js';
import type { TicketingApi } from '../ticketing/api.js';
import { MockTicketingApi } from '../ticketing/mock-api.js';
import { mockAssignable } from '../ticketing/mock-assignment.js';
import { MockBlockList } from '../ticketing/mock-block-list.js';
import { type MockRenameListener, renamedValue } from '../ticketing/mock-contact-fields.js';
import type { MockMacros } from '../ticketing/mock-macros.js';
import { toTranslatedValue } from '../ui/translated-value.js';
import {
  ReplyTargetError,
  TicketLifecycleError,
  type TicketQuery,
  type TicketsApi,
} from './api.js';
import { type BulkSnapshot, planBulk, snapshotOf, undoPlan, updateOf } from './mock-bulk.js';
import { MOCK_IMPORTED_CSAT, mockImportedCsatEvent } from './mock-imported-csat.js';
import { metaSeed } from './mock-meta-seed.js';
import { mockRouting } from './mock-routing.js';
import { mockSlaOf, mockSlaSummaryOf } from './mock-sla.js';
import { MockViews } from './mock-views.js';
import { canReplyToMessage } from './reply-target.js';

/**
 * The fixture the ticket workspace runs against until an install is in front of
 * it, and the one the browser suite drives.
 *
 * It is the whole of `TicketsApi` rather than a stub of it: the filters, the
 * keyset cursor, the `?after=` catch-up and the `clientId` de-duplication all
 * behave the way M1-02 and M1-03 behave, because the screens are built on
 * exactly those behaviours and a fixture that faked them would let a screen
 * that only works against a fake reach a browser.
 *
 * **Every timestamp is relative to when the fixture was built**, not to a fixed
 * date. A breached SLA has to still read "breached 2h" next month, and a thread
 * dated September 2026 would read as ancient by the time somebody clones this.
 * The screenshot suite fixes the browser clock, so the pictures stay stable.
 *
 * The rows are the ones on the `Admin · ticket view` artboard, so a screenshot
 * of the fixture and the drawing are the same picture.
 */

const [SUPPORT, BILLING] = MOCK_DEPARTMENTS;

/** How a mention search finds a colleague typed in Arabic; the real api matches the name as stored. */
const MOCK_ARABIC_NAMES: Readonly<Record<string, string>> = { 'Omar Nasser': 'عمر ناصر' };
const SUPPORT_ID = SUPPORT?.id ?? '';
const BILLING_ID = BILLING?.id ?? '';

const YARA_ID = '0192c3f0-1a2b-7c3d-8e4f-00000000000c';

/**
 * M14-26: the brand's mailboxes, and the mailbox each fixture email ticket
 * arrived at (the arrival record of M14-08). The rest arrived elsewhere, or
 * before M14, and have none.
 */
export const MOCK_MAILBOXES: readonly TicketMailbox[] = [
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-000000000b01',
    address: 'support@helpdock.test',
    displayName: 'Helpdock Support',
    departmentId: SUPPORT_ID,
  },
  {
    id: '0192c3f0-1a2b-7c3d-8e4f-000000000b02',
    address: 'billing@helpdock.test',
    displayName: 'Helpdock Billing',
    departmentId: BILLING_ID,
  },
];

function msgIdOf(n: number): string {
  return `0192c3f0-1a2b-7c3d-8e4f-0000000${String(700 + n).padStart(5, '0')}`;
}

export const MOCK_TICKET_REFUND = '0192c3f0-1a2b-7c3d-8e4f-000000001042';
export const MOCK_TICKET_SIGN_IN = '0192c3f0-1a2b-7c3d-8e4f-000000001041';
export const MOCK_TICKET_ARABIC = '0192c3f0-1a2b-7c3d-8e4f-000000001039';
export const MOCK_TICKET_VAT = '0192c3f0-1a2b-7c3d-8e4f-000000001035';
export const MOCK_TICKET_CLOSED = '0192c3f0-1a2b-7c3d-8e4f-000000001030';
export const MOCK_TICKET_TRANSCRIPT = '0192c3f0-1a2b-7c3d-8e4f-000000001028';
/**
 * M14-31 (`Admin/Ticket-ListToggle-ReplyTo`): a ticket of three customer emails, a staff
 * reply and a note, reachable by its address only. It is left out of every list, count and
 * contact history, so the fixtures the other screens are tested against do not move.
 */
export const MOCK_TICKET_THREE_EMAILS = '0192c3f0-1a2b-7c3d-8e4f-000000001001';
/**
 * The last of its three customer emails. The mock treats it as erased by the time a reply
 * names it, so the refusal path ("That message is no longer available") can be driven from
 * the screen.
 */
export const MOCK_EMAIL_THIRD = msgIdOf(44);
/** The middle one of its three customer emails, the one the artboard answers. */
export const MOCK_EMAIL_SECOND = msgIdOf(42);
const UNLISTED_TICKETS: ReadonlySet<string> = new Set([MOCK_TICKET_THREE_EMAILS]);
/** M6: the agent replies on the Telegram ticket, one delivered and one the customer's block refused. */
export const MOCK_TELEGRAM_REPLY_SENT = '0192c3f0-1a2b-7c3d-8e4f-000000000715';
export const MOCK_TELEGRAM_REPLY_FAILED = '0192c3f0-1a2b-7c3d-8e4f-000000000716';
/** M6-03: the voice note on the Telegram ticket. */
export const MOCK_TELEGRAM_VOICE = '0192c3f0-1a2b-7c3d-8e4f-0000000000ab';
/** Named by HD-1041 and held by nobody: a linked ticket the viewer cannot open. */
/** The seeded tags of `MockTicketingApi`, as a ticket carries them. */
const MOCK_TAG_REFUND: Tag = {
  id: '0192c3f0-1a2b-7c3d-8e4f-000000000101',
  name: 'Refund',
  nameAr: 'استرداد',
  color: 'info',
};
const MOCK_TAG_VIP: Tag = {
  id: '0192c3f0-1a2b-7c3d-8e4f-000000000102',
  name: 'VIP',
  nameAr: 'كبار العملاء',
  color: 'escalated',
};
/** A tag the catalogue no longer has: what a ticket read just before its deletion carries. */
const MOCK_TAG_DELETED: Tag = {
  id: '0192c3f0-1a2b-7c3d-8e4f-000000000109',
  name: 'Legacy',
  nameAr: 'قديم',
  color: 'stone',
};
const MOCK_TICKET_HIDDEN = '0192c3f0-1a2b-7c3d-8e4f-000000000999';

/**
 * The history a contact has in departments the viewer is not in, which the
 * contact timeline counts and never lists (DOMAIN-RULES §1.2). Mona is the
 * returning customer of `Admin/Ticket-ContactHistory`.
 */
const MOCK_HIDDEN_HISTORY: ReadonlyMap<string, number> = new Map([[MOCK_CONTACT_MONA, 2]]);

export const MOCK_STATUS_OPEN = '0192c3f0-1a2b-7c3d-8e4f-000000000051';
export const MOCK_STATUS_AWAITING = '0192c3f0-1a2b-7c3d-8e4f-000000000052';
export const MOCK_STATUS_ESCALATED = '0192c3f0-1a2b-7c3d-8e4f-000000000053';
export const MOCK_STATUS_CLOSED = '0192c3f0-1a2b-7c3d-8e4f-000000000054';
export const MOCK_STATUS_SPAM = '0192c3f0-1a2b-7c3d-8e4f-000000000055';
export const MOCK_STATUS_MERGED = '0192c3f0-1a2b-7c3d-8e4f-000000000056';
export const MOCK_STATUS_SNOOZED = '0192c3f0-1a2b-7c3d-8e4f-000000000057';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The seven a brand is seeded with (`seedBrandStatuses`, DOMAIN-RULES §2.1). */
const seedStatuses = (): TicketStatus[] => [
  status(MOCK_STATUS_OPEN, 'Open', 'مفتوحة', 'open', 'info', { isDefault: true, sortOrder: 1 }),
  status(MOCK_STATUS_AWAITING, 'Awaiting customer', 'بانتظار العميل', 'on_hold', 'warning', {
    pausesSla: true,
    awaitingCustomer: true,
    sortOrder: 2,
  }),
  status(MOCK_STATUS_ESCALATED, 'Escalated', 'مُصعَّدة', 'escalated', 'escalated', {
    sortOrder: 3,
  }),
  status(MOCK_STATUS_CLOSED, 'Closed', 'مغلقة', 'closed', 'success', { sortOrder: 4 }),
  status(MOCK_STATUS_SPAM, 'Spam', 'مزعجة', 'closed', 'danger', {
    excludedFromReports: true,
    isSpam: true,
    sortOrder: 5,
  }),
  status(MOCK_STATUS_MERGED, 'Merged', 'مدمجة', 'closed', 'info', { sortOrder: 6 }),
  // M14-02: pauses the resolution clock only, which the fixture's SLA does not model.
  status(MOCK_STATUS_SNOOZED, 'Snoozed', 'مؤجَّلة', 'on_hold', 'warning', {
    pausesSla: true,
    isSnoozed: true,
    sortOrder: 7,
  }),
];

function status(
  id: string,
  name: string,
  nameAr: string,
  systemState: TicketStatus['systemState'],
  color: TicketStatus['color'],
  overrides: Partial<TicketStatus> = {},
): TicketStatus {
  return {
    id,
    name,
    nameAr,
    systemState,
    pausesSla: false,
    awaitingCustomer: false,
    isDefault: false,
    isSystem: true,
    // Spam and Merged set it; the seed sets `isSpam` on Spam alone.
    excludedFromReports: false,
    isSpam: false,
    sortOrder: 0,
    color,
    ...overrides,
  };
}

/** What the api keeps on a merged ticket so it can be undone (M1-09). */
interface MergeRecord {
  readonly mergedAt: string;
  readonly mergedById: string;
  readonly previousStatus: TicketStatus;
  readonly systemMessageId: string;
}

interface Seed {
  readonly tickets: Ticket[];
  readonly messages: TicketMessage[];
  readonly activity: TicketActivityEntry[];
}

const seed = (statuses: readonly TicketStatus[], now: number): Seed => {
  const at = (offset: number): string => new Date(now + offset).toISOString();
  const byId = (id: string): TicketStatus => {
    const found = statuses.find((candidate) => candidate.id === id);
    /* c8 ignore next 3 -- the ids above are the ids seeded. */
    if (found === undefined) {
      throw new Error(`no seeded status ${id}`);
    }

    return found;
  };

  const ticket = (overrides: Partial<Ticket> & Pick<Ticket, 'id' | 'number' | 'subject'>): Ticket =>
    ({
      prefix: 'HD',
      status: byId(MOCK_STATUS_OPEN),
      priority: 'medium' as TicketPriority,
      channel: 'email',
      departmentId: SUPPORT_ID,
      teamId: null,
      assigneeId: null,
      contactId: null,
      parentId: null,
      mergedIntoId: null,
      splitFromId: null,
      firstResponseDueAt: null,
      resolutionDueAt: null,
      slaBreached: false,
      closedAt: null,
      custom: {},
      createdAt: at(-2 * DAY),
      updatedAt: at(-2 * DAY),
      ...overrides,
    }) as Ticket;

  const tickets: Ticket[] = [
    ticket({
      id: MOCK_TICKET_REFUND,
      number: 1042,
      subject: 'Refund for order 42 has not arrived',
      priority: 'urgent',
      contactId: MOCK_CONTACT_MONA,
      assigneeId: MOCK_SELF_ID,
      // Breached two hours ago, which is the SlaTimer state of the artboard.
      firstResponseDueAt: at(-2 * HOUR),
      resolutionDueAt: at(6 * HOUR),
      slaBreached: true,
      custom: { tier: 'gold', order_id: 'ORD-4812' },
      tags: [MOCK_TAG_REFUND, MOCK_TAG_VIP],
      createdAt: at(-26 * HOUR),
      updatedAt: at(-12 * MINUTE),
    }),
    ticket({
      id: MOCK_TICKET_THREE_EMAILS,
      number: 1001,
      subject: 'Refund not received after 10 days, order 8841',
      contactId: MOCK_CONTACT_MONA,
      assigneeId: MOCK_SELF_ID,
      createdAt: at(-3 * HOUR),
      updatedAt: at(-30 * MINUTE),
    }),
    ticket({
      id: MOCK_TICKET_SIGN_IN,
      number: 1041,
      subject: 'Cannot sign in to the portal',
      priority: 'high',
      channel: 'chat',
      // Linked tickets (M1-15 part 2): it continues HD-1030, and was split from
      // a ticket the store does not hold, which the fixture reads as one in a
      // department the viewer cannot see.
      parentId: MOCK_TICKET_CLOSED,
      splitFromId: MOCK_TICKET_HIDDEN,
      contactId: MOCK_CONTACT_GMAIL,
      // M7-06: the assistant answered this chat and still holds it, which the
      // list draws as "AI answered".
      ai: { pausedAt: null, pausedUntil: null, reason: null, answeredAt: at(-4 * HOUR) },
      firstResponseDueAt: at(3 * HOUR),
      resolutionDueAt: at(20 * HOUR),
      createdAt: at(-5 * HOUR),
      updatedAt: at(-40 * MINUTE),
    }),
    ticket({
      id: MOCK_TICKET_ARABIC,
      number: 1039,
      subject: 'طلب تغيير عنوان الشحن',
      status: byId(MOCK_STATUS_AWAITING),
      channel: 'telegram',
      contactId: MOCK_CONTACT_ARABIC,
      assigneeId: MOCK_SELF_ID,
      // M7-06: the assistant handed this conversation off, which the list
      // draws as "AI paused" and the ticket as the AIPausedStrip.
      ai: {
        pausedAt: at(-4 * HOUR),
        pausedUntil: null,
        reason: 'low_confidence',
        answeredAt: null,
      },
      resolutionDueAt: at(30 * HOUR),
      createdAt: at(-3 * DAY),
      updatedAt: at(-4 * HOUR),
    }),
    ticket({
      id: MOCK_TICKET_VAT,
      number: 1035,
      subject: 'Invoice 2291 shows the wrong VAT',
      status: byId(MOCK_STATUS_ESCALATED),
      priority: 'high',
      departmentId: BILLING_ID,
      contactId: MOCK_CONTACT_ACCOUNT,
      assigneeId: YARA_ID,
      resolutionDueAt: at(-45 * MINUTE),
      createdAt: at(-4 * DAY),
      updatedAt: at(-9 * HOUR),
    }),
    ticket({
      id: MOCK_TICKET_CLOSED,
      number: 1030,
      subject: 'Duplicate charge on the September invoice',
      status: byId(MOCK_STATUS_CLOSED),
      priority: 'low',
      departmentId: BILLING_ID,
      contactId: MOCK_CONTACT_MONA,
      assigneeId: MOCK_SELF_ID,
      closedAt: at(-6 * DAY),
      createdAt: at(-9 * DAY),
      updatedAt: at(-6 * DAY),
    }),
    ticket({
      id: MOCK_TICKET_TRANSCRIPT,
      number: 1028,
      subject: 'Chat transcript request',
      channel: 'form',
      contactId: MOCK_CONTACT_VISITOR,
      // Read before somebody deleted its tag in Ticketing › Tags, so any change
      // to its chips names an id the brand no longer has and is refused, as
      // the api refuses it (M1-15).
      tags: [MOCK_TAG_DELETED],
      // Overdue on resolution, which is what puts it in the Overdue view.
      resolutionDueAt: at(-3 * HOUR),
      createdAt: at(-11 * DAY),
      updatedAt: at(-2 * DAY),
    }),
  ];

  const message = (
    overrides: Partial<TicketMessage> & Pick<TicketMessage, 'id' | 'ticketId' | 'seq' | 'bodyText'>,
  ): TicketMessage => ({
    clientId: null,
    kind: 'public',
    authorType: 'contact',
    authorId: null,
    bodyHtml: `<p>${overrides.bodyText}</p>`,
    attachments: [],
    channel: 'email',
    createdAt: at(-1 * HOUR),
    ...overrides,
  });

  /** M14-31: a plain customer email: one sender, no copies, nothing blocked. */
  const customerEmail = (n: number, seq: number, text: string, offset: number): TicketMessage =>
    message({
      id: msgId(n),
      ticketId: MOCK_TICKET_THREE_EMAILS,
      seq,
      authorId: MOCK_CONTACT_MONA,
      bodyText: text,
      email: {
        from: { address: 'mona@example.com', name: 'Mona Khalil' },
        to: [{ address: 'billing@helpdock.io', name: 'Helpdock Billing' }],
        cc: [],
        date: at(offset),
        quotedHtml: null,
        remoteImages: { count: 0, hosts: [], policy: 'block' },
        inlineAttachmentIds: [],
        authFailed: false,
        mismatch: null,
      },
      createdAt: at(offset),
    });
  const threeEmails = (): TicketMessage[] => [
    customerEmail(
      41,
      1,
      'Hello, I returned order 8841 on the 2nd and got the confirmation email, but there is still no refund on my card after 10 days. Can you check?',
      -3 * HOUR,
    ),
    message({
      id: msgId(45),
      ticketId: MOCK_TICKET_THREE_EMAILS,
      seq: 2,
      kind: 'note',
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      channel: 'manual',
      bodyText: 'Finance says the refund batch of the 4th is being re-run.',
      createdAt: at(-2 * HOUR - 30 * MINUTE),
    }),
    customerEmail(
      42,
      3,
      'One more thing: can you also send the invoice for order 8790? I need it for my accountant.',
      -2 * HOUR,
    ),
    message({
      id: msgId(43),
      ticketId: MOCK_TICKET_THREE_EMAILS,
      seq: 4,
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      bodyText: 'Hi Mona, your refund was issued on the 4th.',
      createdAt: at(-HOUR - 30 * MINUTE),
    }),
    customerEmail(44, 5, 'Any news on the refund? My bank says nothing is pending.', -HOUR),
  ];

  const messages: TicketMessage[] = [
    message({
      id: msgId(1),
      ticketId: MOCK_TICKET_REFUND,
      seq: 1,
      authorId: MOCK_CONTACT_MONA,
      bodyText:
        'I returned order 42 three weeks ago and the refund has still not reached my account. The return was confirmed by email on the 2nd.',
      attachments: [
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000000a1',
          ticketId: MOCK_TICKET_REFUND,
          messageId: msgId(1),
          uploaderType: 'contact',
          originalName: 'return-confirmation.pdf',
          mime: 'application/pdf',
          kind: 'file',
          size: 83_968,
          status: 'ready',
          rejectReason: null,
          scanStatus: 'clean',
          variants: {},
          createdAt: at(-26 * HOUR),
          processedAt: at(-26 * HOUR),
        },
      ],
      createdAt: at(-26 * HOUR),
    }),
    message({
      id: msgId(2),
      ticketId: MOCK_TICKET_REFUND,
      seq: 2,
      kind: 'ai',
      authorType: 'ai',
      bodyText:
        'Refunds are returned to the original payment method and usually clear within five working days of the return being received.',
      createdAt: at(-25 * HOUR),
    }),
    message({
      id: msgId(3),
      ticketId: MOCK_TICKET_REFUND,
      seq: 3,
      kind: 'note',
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      bodyText:
        '@Omar the warehouse marked this one received but finance has no record of it. Can you check the batch from the 2nd?',
      channel: 'manual',
      createdAt: at(-20 * HOUR),
    }),
    message({
      id: msgId(4),
      ticketId: MOCK_TICKET_REFUND,
      seq: 4,
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      bodyText:
        'Thank you for the reminder — I can see the return was received. I have asked finance to release the refund today and will confirm as soon as it is out.',
      createdAt: at(-12 * MINUTE),
    }),

    ...threeEmails(),
    message({
      id: msgId(5),
      ticketId: MOCK_TICKET_SIGN_IN,
      seq: 1,
      authorId: MOCK_CONTACT_GMAIL,
      channel: 'chat',
      bodyText:
        // M7-08: a phone number and an address, which "Show redacted" masks.
        'The portal keeps telling me my password is wrong, but the reset email never comes. Write to omar.a@gmail.com or call +49 30 1234567.',
      createdAt: at(-5 * HOUR),
    }),
    message({
      id: msgId(6),
      ticketId: MOCK_TICKET_ARABIC,
      seq: 1,
      authorId: MOCK_CONTACT_ARABIC,
      channel: 'telegram',
      bodyText: 'أرجو تغيير عنوان الشحن إلى المكتب قبل الإرسال.',
      createdAt: at(-3 * DAY),
    }),
    // M6: the rest of the `Admin/Ticket-Telegram` thread — a photo, a
    // document, a voice note and a location from the customer, then two
    // replies, the second of which Telegram refused.
    message({
      id: msgId(11),
      ticketId: MOCK_TICKET_ARABIC,
      seq: 2,
      authorId: MOCK_CONTACT_ARABIC,
      channel: 'telegram',
      bodyText: 'هذه صورة الإيصال',
      attachments: [
        telegramFile(msgId(11), '0192c3f0-1a2b-7c3d-8e4f-0000000000a9', {
          originalName: 'photo_2041.jpg',
          mime: 'image/webp',
          kind: 'image',
          size: 182_272,
        }),
        telegramFile(msgId(11), '0192c3f0-1a2b-7c3d-8e4f-0000000000aa', {
          originalName: 'bank-statement-sept.pdf',
          mime: 'application/pdf',
          kind: 'file',
          size: 219_136,
        }),
      ],
      createdAt: at(-3 * DAY + 2 * MINUTE),
    }),
    message({
      id: msgId(12),
      ticketId: MOCK_TICKET_ARABIC,
      seq: 3,
      authorId: MOCK_CONTACT_ARABIC,
      channel: 'telegram',
      bodyText: '',
      bodyHtml: '',
      attachments: [
        telegramFile(msgId(12), MOCK_TELEGRAM_VOICE, {
          originalName: 'voice.ogg',
          mime: 'audio/ogg',
          kind: 'audio',
          size: 23_552,
          variants: { opus: { mime: 'audio/ogg', size: 21_504, durationMs: 14_000 } },
        }),
      ],
      createdAt: at(-3 * DAY + 4 * MINUTE),
    }),
    message({
      id: msgId(13),
      ticketId: MOCK_TICKET_ARABIC,
      seq: 4,
      authorId: MOCK_CONTACT_ARABIC,
      channel: 'telegram',
      bodyText:
        'الموقع: 24.7136, 46.6753\nhttps://www.openstreetmap.org/?mlat=24.7136&mlon=46.6753#map=17/24.7136/46.6753',
      bodyHtml:
        '<p>الموقع: 24.7136, 46.6753<br><a href="https://www.openstreetmap.org/?mlat=24.7136&amp;mlon=46.6753#map=17/24.7136/46.6753" rel="noopener noreferrer nofollow">https://www.openstreetmap.org/?mlat=24.7136&amp;mlon=46.6753#map=17/24.7136/46.6753</a></p>',
      createdAt: at(-3 * DAY + 5 * MINUTE),
    }),
    message({
      id: MOCK_TELEGRAM_REPLY_SENT,
      ticketId: MOCK_TICKET_ARABIC,
      seq: 5,
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      channel: 'telegram',
      bodyText: 'شكرًا سارة، سنغيّر العنوان قبل الشحن.',
      createdAt: at(-3 * HOUR),
    }),
    message({
      id: MOCK_TELEGRAM_REPLY_FAILED,
      ticketId: MOCK_TICKET_ARABIC,
      seq: 6,
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      channel: 'telegram',
      bodyText: 'تم تحديث العنوان. رقم الشحنة RF-22917.',
      createdAt: at(-90 * MINUTE),
    }),
    // M2: the `Admin · ticket email` artboard's card — a header strip, two
    // blocked remote images, an inline screenshot, a file and quoted history.
    message({
      id: msgId(7),
      ticketId: MOCK_TICKET_VAT,
      seq: 1,
      authorId: MOCK_CONTACT_ACCOUNT,
      bodyText: 'Invoice 2291 charges 19% VAT, but our account is registered as exempt.',
      attachments: [
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000000a7',
          ticketId: MOCK_TICKET_VAT,
          messageId: msgId(7),
          uploaderType: 'contact',
          originalName: 'statement-sept.png',
          mime: 'image/webp',
          kind: 'image',
          size: 48_128,
          status: 'ready',
          rejectReason: null,
          scanStatus: 'skipped',
          variants: {},
          createdAt: at(-4 * DAY),
          processedAt: at(-4 * DAY),
        },
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000000a8',
          ticketId: MOCK_TICKET_VAT,
          messageId: msgId(7),
          uploaderType: 'contact',
          originalName: 'bank-statement-sept.pdf',
          mime: 'application/pdf',
          kind: 'file',
          size: 219_136,
          status: 'ready',
          rejectReason: null,
          scanStatus: 'clean',
          variants: {},
          createdAt: at(-4 * DAY),
          processedAt: at(-4 * DAY),
        },
      ],
      email: {
        from: { address: 'k.nasser@acme.de', name: 'Karim Nasser' },
        to: [{ address: 'billing@helpdock.io', name: 'Helpdock Billing' }],
        cc: [{ address: 'mona@example.com', name: null }],
        date: at(-4 * DAY),
        quotedHtml:
          '<p>On Mon, Helpdock Billing wrote:</p><blockquote><p>Your invoice 2291 is attached.</p></blockquote>',
        remoteImages: { count: 2, hosts: ['mail.acme.de'], policy: 'block' },
        inlineAttachmentIds: ['0192c3f0-1a2b-7c3d-8e4f-0000000000a7'],
        authFailed: false,
        mismatch: null,
      },
      createdAt: at(-4 * DAY),
    }),
    message({
      id: msgId(10),
      ticketId: MOCK_TICKET_VAT,
      seq: 2,
      kind: 'system',
      authorType: 'system',
      authorId: 'email:0192c3f0-1a2b-7c3d-8e4f-0000000000e1',
      bodyText: 'Referenced HD-1042 but sender is not a participant',
      email: {
        from: { address: '', name: null },
        to: [],
        cc: [],
        date: null,
        quotedHtml: null,
        remoteImages: { count: 0, hosts: [], policy: 'block' },
        inlineAttachmentIds: [],
        authFailed: false,
        mismatch: { ticketId: MOCK_TICKET_REFUND, reference: 'HD-1042' },
      },
      createdAt: at(-4 * DAY + MINUTE),
    }),
    message({
      id: msgId(8),
      ticketId: MOCK_TICKET_CLOSED,
      seq: 1,
      authorId: MOCK_CONTACT_MONA,
      bodyText: 'The September invoice was charged twice.',
      createdAt: at(-9 * DAY),
    }),
    message({
      id: msgId(9),
      ticketId: MOCK_TICKET_TRANSCRIPT,
      seq: 1,
      authorType: 'contact',
      channel: 'form',
      bodyText: 'Could you send me the transcript of the chat I had this morning?',
      importDetails: {
        status: 'SUCCESS',
        channel: 'EMAIL',
        direction: 'in',
        authorKind: 'customer',
        authorType: 'END_USER',
        mailSubject: 'Original transcript request',
        mailDate: 'Fri, 01 Nov 2013 15:00:00 +0530',
        mailReturnPath: '<bounce@example.test>',
      },
      createdAt: at(-11 * DAY),
    }),
  ];

  const activity: TicketActivityEntry[] = [
    {
      id: actId(1),
      ticketId: MOCK_TICKET_REFUND,
      actorType: 'system',
      actorId: 'system',
      action: 'ticket.created',
      from: null,
      to: null,
      via: 'system',
      createdAt: at(-26 * HOUR),
    },
    {
      id: actId(2),
      ticketId: MOCK_TICKET_REFUND,
      actorType: 'staff',
      actorId: MOCK_SELF_ID,
      action: 'ticket.updated',
      from: { priority: 'medium' },
      to: { priority: 'urgent' },
      via: 'rule',
      createdAt: at(-22 * HOUR),
    },
    {
      id: actId(3),
      ticketId: MOCK_TICKET_REFUND,
      actorType: 'staff',
      actorId: MOCK_SELF_ID,
      action: 'ticket.note_added',
      from: null,
      to: null,
      via: 'ui',
      createdAt: at(-20 * HOUR),
    },
    {
      id: actId(4),
      ticketId: MOCK_TICKET_VAT,
      actorType: 'staff',
      actorId: YARA_ID,
      action: 'ticket.status.changed',
      from: { statusId: MOCK_STATUS_OPEN },
      to: { statusId: MOCK_STATUS_ESCALATED },
      via: 'ui',
      createdAt: at(-9 * HOUR),
    },
  ];

  // M10-08: one ticket per Meta platform, which the Meta fixture reads the
  // window and the deliveries of.
  const meta = metaSeed({ at, ticket, message, open: byId(MOCK_STATUS_OPEN) });

  return {
    tickets: [...tickets, ...meta.tickets],
    messages: [...messages, ...meta.messages],
    activity,
  };
};

/** A ready file the customer sent on Telegram, as the media pipeline leaves it. */
const telegramFile = (
  messageId: string,
  id: string,
  fields: Pick<Attachment, 'originalName' | 'mime' | 'kind' | 'size'> & Partial<Attachment>,
): Attachment => ({
  id,
  ticketId: MOCK_TICKET_ARABIC,
  messageId,
  uploaderType: 'contact',
  status: 'ready',
  rejectReason: null,
  scanStatus: 'clean',
  variants: {},
  createdAt: '2026-10-02T09:00:00.000Z',
  processedAt: '2026-10-02T09:00:05.000Z',
  ...fields,
});

const msgId = (n: number): string => msgIdOf(n);
const actId = (n: number): string =>
  `0192c3f0-1a2b-7c3d-8e4f-0000000${String(800 + n).padStart(5, '0')}`;

/** The cursor is opaque to a caller and an index to the fixture. */
const encodeCursor = (index: number): string => `c:${index}`;
const decodeCursor = (cursor: string | undefined): number => {
  const parsed = Number(cursor?.slice(2));

  return cursor?.startsWith('c:') === true && Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
};

/**
 * Who each fixture contact is to "Block sender" (M1-11): the identifiers
 * `MockContactsApi` gives them, in the order the api prefers them for a
 * channel (`apps/api/src/tickets/spam-sender.ts`).
 */
const MOCK_SENDERS: Readonly<
  Record<string, Partial<Record<'email' | 'phone' | 'telegram', string>>>
> = {
  [MOCK_CONTACT_MONA]: { email: 'mona@example.com', phone: '+49301234567' },
  [MOCK_CONTACT_GMAIL]: { email: 'mona.k@gmail.com' },
  [MOCK_CONTACT_ARABIC]: { phone: '+963931234567', telegram: '884413201' },
  [MOCK_CONTACT_ACCOUNT]: { email: 'jonas@acme.example' },
};

const senderOf = (ticket: Ticket): TicketSpamSender['sender'] => {
  const held = ticket.contactId === null ? undefined : MOCK_SENDERS[ticket.contactId];
  const order =
    ticket.channel === 'telegram'
      ? (['telegram', 'email', 'phone'] as const)
      : (['email', 'phone', 'telegram'] as const);

  for (const kind of order) {
    const value = held?.[kind];
    if (value !== undefined) {
      return { kind, value };
    }
  }

  return null;
};

/**
 * What this fixture reads of the ticketing one: the brand's tags and fields
 * (M1-15), and the macros a composer fills in and applies (M3-06).
 */
type MockCatalog = Pick<TicketingApi, 'tags' | 'customFields'> & {
  readonly macroStore?: MockMacros;
  onOptionsRenamed?(listener: MockRenameListener): void;
};

/** Who the mock session is, for `{{agent.first_name}}`; `staff/mock-api.ts` seeds her. */
const MOCK_SELF_NAME = 'Lina Haddad';

export class MockTicketsApi implements TicketsApi {
  readonly #statuses = seedStatuses();
  #tickets: Ticket[];
  #messages: TicketMessage[];
  #activity: TicketActivityEntry[];
  #sequence = 0;
  readonly #uploads: MockAttachmentUploader | undefined;
  /** M1-11. Shared with `MockTicketingApi`, so a block from a ticket is on the Spam tab. */
  readonly #blockList: MockBlockList;
  /** M1-13: the CCs per ticket. The refund ticket copies in finance, as the artboard does. */
  #ccs = new Map<string, TicketCc[]>([
    [
      MOCK_TICKET_REFUND,
      [
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000cc001',
          contactId: '0192c3f0-1a2b-7c3d-8e4f-0000000cc0c1',
          name: 'finance@acme.de',
          address: 'finance@acme.de',
          source: 'agent',
          addedByName: 'Lina Haddad',
          seesInPortal: false,
        },
      ],
    ],
    [
      // M21-06: a Cc the customer's own mail brought in, and one staff added, so the card draws both chips.
      MOCK_TICKET_SIGN_IN,
      [
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000cc002',
          contactId: '0192c3f0-1a2b-7c3d-8e4f-0000000cc0c2',
          name: 'Sara M.',
          address: 'sara@acme.example',
          source: 'email',
          addedByName: null,
          seesInPortal: false,
        },
        {
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000cc003',
          contactId: '0192c3f0-1a2b-7c3d-8e4f-0000000cc0c3',
          name: 'Omar Saleh',
          address: 'omar@acme.example',
          source: 'agent',
          addedByName: 'Lina Haddad',
          seesInPortal: true,
        },
      ],
    ],
  ]);
  readonly #contactName: (contactId: string) => string | undefined;
  /** M1-12. Newest first, as the api answers. */
  #timeEntries: TimeEntry[] = [];
  /** M1-12: the survey of each ticket's latest close. */
  readonly #csat = new Map<string, TicketCsat>();
  /** Keyed by the secondary's id; present while it is merged. */
  readonly #merges = new Map<string, MergeRecord>();
  /** M14-02: the status each snoozed ticket was in before, which a wake returns it to. */
  readonly #resume = new Map<string, TicketStatus>();
  /** M14-04: the bulk edits Undo can still put back, by operation id. */
  readonly #bulkOperations = new Map<string, MockBulkOperation>();
  /** M14-04: when each apply and undo was made, for the api's twenty a minute. */
  #bulkRuns: number[] = [];
  /** M14-04: whether the one scripted race (a colleague closes HD-1035 mid-edit) has happened. */
  #bulkRaced = false;
  /** M7-06: the AI log of each ticket. */
  readonly #aiCalls = new Map<string, readonly AiCallView[]>();
  /** M1-05. Counted against this fixture's own tickets, as the api counts its own. */
  readonly #views = new MockViews((filters) => this.#matching(queryOfView(filters)).length);
  readonly #now: number;
  /** M1-15: the brand's tags and custom fields, which the Ticketing screens own. */
  readonly #catalog: MockCatalog;

  /**
   * The uploader fixture, when there is one, so that a file attached in the
   * composer is the file the thread then draws — the same arrangement
   * `MockAuthApi` and `MockStaffApi` have, and for the same reason.
   */
  constructor(
    uploads?: MockAttachmentUploader,
    now: number = Date.now(),
    blockList: MockBlockList = new MockBlockList(),
    contactName: (contactId: string) => string | undefined = seedContactName,
    catalog: MockCatalog = new MockTicketingApi(blockList),
  ) {
    this.#catalog = catalog;
    catalog.onOptionsRenamed?.((target, key, renames) => {
      if (target !== 'ticket') {
        return;
      }
      this.#tickets = this.#tickets.map((ticket) =>
        ticket.custom[key] === undefined
          ? ticket
          : {
              ...ticket,
              custom: { ...ticket.custom, [key]: renamedValue(ticket.custom[key], renames) },
            },
      );
    });
    this.#uploads = uploads;
    this.#now = now;
    this.#blockList = blockList;
    this.#contactName = contactName;
    const seeded = seed(this.#statuses, now);
    this.#tickets = seeded.tickets;
    this.#messages = seeded.messages;
    this.#activity = seeded.activity;
    this.#activity.push(mockImportedCsatEvent(MOCK_TICKET_TRANSCRIPT));
    this.#csat.set(MOCK_TICKET_TRANSCRIPT, MOCK_IMPORTED_CSAT);
    // The closed ticket on the artboard was rated; the others have not closed.
    this.#csat.set(MOCK_TICKET_CLOSED, {
      state: 'rated',
      rating: 4,
      comment: 'Sorted quickly, thank you.',
      link: null,
      expiresAt: new Date(now + 24 * DAY).toISOString(),
      ratedAt: new Date(now - 5 * DAY).toISOString(),
    });
  }

  async mailboxes(_brandId: string): Promise<TicketMailboxList> {
    return Promise.resolve({ mailboxes: [...MOCK_MAILBOXES] });
  }

  async statuses(_brandId: string): Promise<TicketStatusList> {
    return Promise.resolve({ statuses: [...this.#statuses] });
  }

  /**
   * A contact's tickets as the api's timeline answers them, newest first, so
   * the contact fixture's timeline names the tickets this fixture holds. Spam
   * is not the contact's history and is left out, as the api does.
   */
  contactHistory(
    contactId: string,
  ): Pick<ContactTimeline, 'items' | 'visibleCount' | 'hiddenCount'> {
    const items = this.#tickets
      .filter(
        (ticket) =>
          ticket.contactId === contactId &&
          !ticket.status.isSpam &&
          !UNLISTED_TICKETS.has(ticket.id),
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((ticket) => ({
        id: ticket.id,
        reference: `${ticket.prefix}-${ticket.number}`,
        subject: ticket.subject,
        status: ticket.status.name,
        statusId: ticket.status.id,
        channel: ticket.channel,
        departmentName:
          MOCK_DEPARTMENTS.find((department) => department.id === ticket.departmentId)?.name ??
          null,
        assigneeName: null,
        createdAt: ticket.createdAt,
      }));

    return {
      items,
      visibleCount: items.length,
      hiddenCount: MOCK_HIDDEN_HISTORY.get(contactId) ?? 0,
    };
  }

  async list(_brandId: string, query: TicketQuery = {}): Promise<TicketList> {
    const term = searchTermOf(query);
    // #221: the tickets the term names come first, whatever the view's filters.
    const named = this.#tickets
      .filter((ticket) => !UNLISTED_TICKETS.has(ticket.id) && namesTicket(ticket, term))
      .sort(comparator(query));
    const matches = [
      ...named,
      ...this.#matching(query)
        .filter((ticket) => !named.includes(ticket))
        .sort(comparator(query)),
    ];

    const limit = query.limit ?? TICKET_PAGE_SIZE_DEFAULT;
    const from = decodeCursor(query.cursor);
    const page = matches.slice(from, from + limit);
    const nextIndex = from + page.length;

    return Promise.resolve({
      tickets: page.map((ticket) => this.#withContact(ticket)),
      nextCursor: nextIndex < matches.length ? encodeCursor(nextIndex) : null,
    });
  }

  // ---------------------------------------------------------------- M1-05

  async views(_brandId: string): Promise<TicketViewList> {
    return Promise.resolve(this.#views.list());
  }

  async viewCounts(_brandId: string): Promise<TicketViewCountList> {
    return Promise.resolve(this.#views.counts());
  }

  async createView(_brandId: string, request: TicketViewCreateInput): Promise<TicketView> {
    return Promise.resolve(this.#views.create(request));
  }

  async updateView(
    _brandId: string,
    viewId: string,
    request: TicketViewUpdateInput,
  ): Promise<TicketView> {
    return Promise.resolve().then(() => this.#views.update(viewId, request));
  }

  async deleteView(_brandId: string, viewId: string): Promise<void> {
    return Promise.resolve().then(() => {
      this.#views.remove(viewId);
    });
  }

  async reorderViews(_brandId: string, viewIds: readonly string[]): Promise<TicketViewList> {
    return Promise.resolve(this.#views.reorder(viewIds));
  }

  /** Every ticket a query matches, as the api's `WHERE` would, before paging. */
  #matching(query: TicketQuery): Ticket[] {
    const term = searchTermOf(query);

    return this.#tickets.filter(
      (ticket) => !UNLISTED_TICKETS.has(ticket.id) && matchesQuery(ticket, query, term, this.#now),
    );
  }

  async ticket(_brandId: string, ticketId: string): Promise<TicketDetail> {
    const ticket = this.#require(ticketId);
    const activity = this.#activityPage(ticketId, { limit: 100 });

    return Promise.resolve({
      ticket: this.#withContact(ticket),
      messages: this.#page(ticketId, 0),
      activity: activity.activity,
      activityNextBefore: activity.nextBefore,
      csat: this.#csat.get(ticketId) ?? null,
      sla: mockSlaOf(ticket, this.#now),
      portal: this.#portalView(ticket),
      ...this.#mergeView(ticket),
    });
  }

  async messages(_brandId: string, ticketId: string, after = 0): Promise<TicketMessagePage> {
    this.#require(ticketId);

    return Promise.resolve(this.#page(ticketId, after));
  }

  async activity(
    _brandId: string,
    ticketId: string,
    query: TicketActivityQuery = { limit: 100 },
  ): Promise<TicketActivityList> {
    this.#require(ticketId);

    return this.#activityPage(ticketId, ticketActivityQuerySchema.parse(query));
  }

  async create(_brandId: string, request: TicketCreateRequest): Promise<TicketDetail> {
    // The api fills these from a template (M1-06); the workspace's dialog always
    // sends all three, so the fixture does not model templates.
    const { subject, bodyHtml, departmentId } = request;
    if (subject === undefined || bodyHtml === undefined || departmentId === undefined) {
      throw new Error('The fixture needs a subject, a body and a department.');
    }
    const now = new Date().toISOString();
    const number = Math.max(...this.#tickets.map((ticket) => ticket.number)) + 1;
    const ticket: Ticket = {
      id: this.#nextId('1'),
      number,
      prefix: 'HD',
      subject,
      status: this.#defaultStatus(),
      priority: request.priority ?? 'medium',
      channel: request.channel ?? 'manual',
      departmentId,
      teamId: null,
      assigneeId: request.assigneeId ?? null,
      contactId: request.contactId ?? null,
      parentId: null,
      mergedIntoId: null,
      splitFromId: null,
      firstResponseDueAt: null,
      resolutionDueAt: null,
      slaBreached: false,
      closedAt: null,
      custom: {},
      createdAt: now,
      updatedAt: now,
    };

    this.#tickets = [ticket, ...this.#tickets];
    this.#messages = [
      ...this.#messages,
      {
        id: this.#nextId('7'),
        ticketId: ticket.id,
        seq: 1,
        clientId: request.clientId ?? null,
        kind: 'public',
        authorType: 'staff',
        authorId: MOCK_SELF_ID,
        bodyHtml,
        bodyText: textOf(bodyHtml),
        attachments: [],
        channel: ticket.channel,
        createdAt: now,
      },
    ];
    this.#activity = [
      ...this.#activity,
      {
        id: this.#nextId('8'),
        ticketId: ticket.id,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action: 'ticket.created',
        from: null,
        to: null,
        via: 'ui',
        createdAt: now,
      },
    ];

    return this.ticket(_brandId, ticket.id);
  }

  async update(brandId: string, ticketId: string, request: TicketUpdateRequest): Promise<Ticket> {
    const ticket = this.#require(ticketId);
    // A merged ticket's state belongs to its primary (DOMAIN-RULES §2.4), and
    // so does its department; the api refuses both with the same reason.
    if (
      ticket.mergedIntoId !== null &&
      (request.statusId !== undefined || request.departmentId !== undefined)
    ) {
      throw new TicketLifecycleError('ticket-merged');
    }
    const requested =
      request.statusId === undefined
        ? undefined
        : this.#statuses.find((candidate) => candidate.id === request.statusId);
    // M14-02: Snoozed is entered with a time, never by picking the status.
    if (requested?.isSnoozed === true && requested.id !== ticket.status.id) {
      throw new TicketLifecycleError('snooze-requires-time');
    }
    const snooze = this.#snoozeChange(ticket, request);
    const status = snooze?.status ?? requested ?? ticket.status;
    const leavesSnooze =
      ticket.snoozedUntil != null && snooze === undefined && status.id !== ticket.status.id;
    const custom =
      request.custom === undefined
        ? ticket.custom
        : mergeCustomValues(ticket.custom, await this.#parseCustom(brandId, request.custom));

    // M14-17: the fixture refuses the close the api refuses, before anything
    // is written, on the values this request would leave behind. The other
    // closes through here are system ones the api never refuses — mark spam
    // goes through its own service, and merges and undos write their rows —
    // so the gate is a person naming a status.
    if (
      request.statusId !== undefined &&
      !status.isSpam &&
      status.systemState === 'closed' &&
      ticket.status.systemState !== 'closed'
    ) {
      const { fields } = await this.#catalog.customFields(brandId, 'ticket');
      const missing = missingRequiredToClose(fields, custom);
      if (missing.length > 0) {
        throw new TicketLifecycleError('fields-required-to-close', missing);
      }
    }

    const updated: Ticket = {
      ...ticket,
      custom,
      ...(request.subject === undefined ? {} : { subject: request.subject }),
      ...(request.priority === undefined ? {} : { priority: request.priority }),
      ...(request.departmentId === undefined ? {} : { departmentId: request.departmentId }),
      ...(request.assigneeId === undefined ? {} : { assigneeId: request.assigneeId }),
      ...(request.teamId === undefined ? {} : { teamId: request.teamId }),
      status,
      ...(snooze === undefined
        ? leavesSnooze
          ? { snoozedUntil: null, snoozedBy: null }
          : {}
        : { snoozedUntil: snooze.until, snoozedBy: snooze.until === null ? null : MOCK_SELF_ID }),
      closedAt: status.systemState === 'closed' ? (ticket.closedAt ?? isoNow()) : null,
      updatedAt: isoNow(),
    };

    this.#tickets = this.#tickets.map((row) => (row.id === ticketId ? updated : row));
    // DOMAIN-RULES §2.2: a close that is not spam or a merge is asked about.
    // The api does it in a job; the fixture does it at once.
    if (ticket.closedAt === null && updated.closedAt !== null && !status.excludedFromReports) {
      this.#csat.set(ticketId, pendingSurvey());
    }
    const statusChanged = request.statusId !== undefined || snooze?.status !== undefined;
    this.#activity = [
      ...this.#activity,
      {
        id: this.#nextId('8'),
        ticketId,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action: statusChanged ? 'ticket.status.changed' : 'ticket.updated',
        from: statusChanged ? { statusId: ticket.status.id } : null,
        to: statusChanged ? { statusId: status.id } : null,
        via: 'ui',
        createdAt: isoNow(),
      },
      ...(snooze === undefined
        ? leavesSnooze
          ? [this.#snoozeEntry(ticketId, 'ticket.woke', { reason: 'status_changed' })]
          : []
        : [
            snooze.until === null
              ? this.#snoozeEntry(ticketId, 'ticket.woke', { reason: 'manual' })
              : this.#snoozeEntry(ticketId, 'ticket.snoozed', { snoozedUntil: snooze.until }),
          ]),
    ];

    return updated;
  }

  /** M14-02. What `snoozedUntil` in a `PATCH` asks for, under the api's rules (5 minutes to 90 days). */
  #snoozeChange(
    ticket: Ticket,
    request: TicketUpdateRequest,
  ): { readonly until: string | null; readonly status?: TicketStatus } | undefined {
    if (request.snoozedUntil === undefined) {
      return undefined;
    }
    if (request.snoozedUntil === null) {
      if (ticket.snoozedUntil == null) {
        return undefined;
      }
      const back = this.#resume.get(ticket.id) ?? this.#statusOf(MOCK_STATUS_OPEN);
      this.#resume.delete(ticket.id);
      return { until: null, status: back };
    }
    if (ticket.status.systemState === 'closed') {
      throw new TicketLifecycleError('ticket-closed');
    }
    const ahead = Date.parse(request.snoozedUntil) - Date.now();
    if (ahead < SNOOZE_MIN_MS || ahead > SNOOZE_MAX_MS) {
      throw new Error('snoozedUntil must be between 5 minutes and 90 days from now');
    }
    if (ticket.snoozedUntil == null) {
      this.#resume.set(ticket.id, ticket.status);
    }
    const snoozed = this.#statusOf(MOCK_STATUS_SNOOZED);

    return {
      until: request.snoozedUntil,
      ...(ticket.status.id === snoozed.id ? {} : { status: snoozed }),
    };
  }

  #snoozeEntry(
    ticketId: string,
    action: 'ticket.snoozed' | 'ticket.woke',
    to: Record<string, unknown>,
  ): TicketActivityEntry {
    return {
      id: this.#nextId('8'),
      ticketId,
      actorType: 'staff',
      actorId: MOCK_SELF_ID,
      action,
      from: null,
      to,
      via: 'ui',
      createdAt: isoNow(),
    };
  }

  async snoozePresets(
    _brandId: string,
    _ticketId: string,
    _timeZone: string,
  ): Promise<SnoozePresets> {
    const now = Date.now();
    const at = (offset: number): string => new Date(now + offset).toISOString();

    // The department works in another zone than any reviewer, so the menu's
    // caption is drawn; the api does the calendar maths (`snooze-presets.ts`).
    return {
      presets: [
        { key: 'in_1_hour', at: at(HOUR) },
        { key: 'in_4_hours', at: at(4 * HOUR) },
        { key: 'next_business_day', at: at(DAY) },
        { key: 'next_week', at: at(7 * DAY) },
      ],
      departmentName: 'Support',
      departmentTimeZone: 'Asia/Tokyo',
    };
  }

  /**
   * M1-06's replace. Refuses an id the brand's list does not hold, as the api
   * does — which is what a ticket read before a tag was deleted runs into.
   */
  async setTags(
    brandId: string,
    ticketId: string,
    tagIds: readonly string[],
  ): Promise<TicketTagList> {
    const ticket = this.#require(ticketId);
    const { tags: known } = await this.#catalog.tags(brandId);
    if (tagIds.some((id) => !known.some((tag) => tag.id === id))) {
      throw new Error('No such tag in this brand');
    }

    const tags = known
      .filter((tag) => tagIds.includes(tag.id))
      .map(({ id, name, nameAr, color }) => ({ id, name, nameAr, color }));
    const before = (ticket.tags ?? []).map((tag) => tag.id);
    this.#put({ ...ticket, tags, updatedAt: isoNow() });
    this.#activity = [
      ...this.#activity,
      {
        id: this.#nextId('8'),
        ticketId,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action: 'ticket.tags.changed',
        from: { tagIds: before },
        to: { tagIds: tags.map((tag) => tag.id) },
        via: 'ui',
        createdAt: isoNow(),
      },
    ];

    return { tags };
  }

  /** A `custom` patch checked against the brand's ticket fields, as the api checks it. */
  async #parseCustom(
    brandId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const { fields } = await this.#catalog.customFields(brandId, 'ticket');
    const parsed = customValuesSchema(fields, { partial: true }).safeParse(patch);
    if (!parsed.success) {
      throw new Error(`custom: ${parsed.error.message}`);
    }

    return parsed.data;
  }

  async reply(
    _brandId: string,
    ticketId: string,
    request: MessageCreateRequest,
  ): Promise<TicketMessage> {
    const ticket = this.#require(ticketId);
    this.#assertCanDeliver(ticket, request);
    if (request.replyToMessageId !== undefined) {
      const target = this.#messages.find((row) => row.id === request.replyToMessageId);
      if (target === undefined || target.id === MOCK_EMAIL_THIRD) {
        throw new ReplyTargetError('gone');
      }
      if (!canReplyToMessage(target) || target.ticketId !== ticketId || request.kind !== 'public') {
        throw new ReplyTargetError('not-a-customer-email');
      }
    }

    // DOMAIN-RULES §7: `(conversation_id, client_id)` is unique, so a retry
    // gets the message the first attempt wrote, with the same id and the same
    // `seq`. A composer that retried would otherwise post twice.
    const existing =
      request.clientId === undefined
        ? undefined
        : this.#messages.find(
            (message) => message.ticketId === ticketId && message.clientId === request.clientId,
          );
    if (existing !== undefined) {
      return Promise.resolve(existing);
    }

    const message: TicketMessage = {
      id: this.#nextId('7'),
      ticketId,
      seq: this.#nextSeq(ticketId),
      clientId: request.clientId ?? null,
      kind: request.kind,
      authorType: 'staff',
      authorId: MOCK_SELF_ID,
      bodyHtml: request.bodyHtml,
      bodyText: textOf(request.bodyHtml),
      attachments: this.#link(ticketId, request.attachmentIds ?? []),
      replyToMessageId: request.replyToMessageId ?? null,
      channel: request.kind === 'note' ? 'manual' : ticket.channel,
      createdAt: isoNow(),
    };

    this.#messages = [...this.#messages, message];
    if (request.timeSpentSeconds !== undefined) {
      this.#addTime(ticketId, request.timeSpentSeconds, null, message.id);
    }
    this.#activity = [
      ...this.#activity,
      {
        id: this.#nextId('8'),
        ticketId,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action: request.kind === 'note' ? 'ticket.note_added' : 'ticket.replied',
        from: null,
        to: null,
        via: 'ui',
        createdAt: message.createdAt,
      },
    ];
    // A reply bumps the ticket, so it rises to the front of its queue even
    // though none of the ticket's own columns moved.
    this.#tickets = this.#tickets.map((row) =>
      row.id === ticketId ? { ...row, updatedAt: message.createdAt } : row,
    );

    return Promise.resolve(message);
  }

  // ---------------------------------------------------------------- M3-06

  async renderMacro(
    _brandId: string,
    ticketId: string,
    macroId: string,
    locale: CustomerLocale = 'en',
  ): Promise<RenderedMacro> {
    const ticket = this.#require(ticketId);
    const macro = this.#macro(macroId);
    const bodies = toTranslatedValue(macro.bodies, macro.bodies.translations);
    const fellBack = locale !== 'en' && (bodies[locale] ?? '').trim() === '';
    const used: CustomerLocale = fellBack ? 'en' : locale;
    const contact = ticket.contactId === null ? undefined : this.#contactName(ticket.contactId);
    const values = new Map<string, string>([
      ['brand.name', 'Helpdock'],
      ['ticket.number', `${ticket.prefix}-${String(ticket.number)}`],
      ['agent.first_name', splitName(MOCK_SELF_NAME).first],
    ]);
    if (contact !== undefined) {
      const { first, last } = splitName(contact);
      values.set('contact.name', contact);
      values.set('contact.first_name', first);
      values.set('contact.last_name', last);
      values.set('contact.email', '');
    }
    const { segments, unknown } = renderSegments(bodies[used] ?? '', values);

    return {
      locale: used,
      fellBack,
      text: segments.map((segment) => segment.text).join(''),
      segments: [...segments],
      unknownPlaceholders: [...unknown],
    };
  }

  async runMacro(
    brandId: string,
    ticketId: string,
    request: MacroRunRequest,
  ): Promise<MacroRunResponse> {
    const macro = this.#macro(request.macroId);
    const message =
      request.reply === undefined ? null : await this.reply(brandId, ticketId, request.reply);
    this.#catalog.macroStore?.touch(macro.id);
    if (request.actions.length === 0) {
      return { message };
    }

    const before = this.#require(ticketId);
    let tags = (before.tags ?? []).map((tag) => tag.id);
    let next: Ticket = before;
    for (const action of request.actions) {
      if (action.type === 'set_status') {
        next = { ...next, status: this.#statusOf(action.statusId) };
      } else if (action.type === 'set_priority') {
        next = { ...next, priority: action.priority };
      } else if (action.type === 'add_tag') {
        tags = tags.includes(action.tagId) ? tags : [...tags, action.tagId];
      } else if (action.type === 'remove_tag') {
        tags = tags.filter((id) => id !== action.tagId);
      } else if (action.type === 'snooze') {
        // The fixture holds no business hours, so the preset resolves to an
        // hour ahead; the row and its strip behave as a snoozed ticket's.
        next = {
          ...next,
          status: this.#statuses.find((status) => status.isSnoozed) ?? next.status,
          snoozedUntil: new Date(Date.now() + 3_600_000).toISOString(),
        };
      } else {
        const { assignee } = action;
        next = {
          ...next,
          assigneeId:
            assignee.kind === 'self'
              ? MOCK_SELF_ID
              : assignee.kind === 'user'
                ? assignee.userId
                : null,
          ...(assignee.kind === 'team' ? { teamId: assignee.teamId } : {}),
        };
      }
    }
    const { tags: known } = await this.#catalog.tags(brandId);
    this.#put({
      ...next,
      tags: known
        .filter((tag) => tags.includes(tag.id))
        .map(({ id, name, nameAr, color }) => ({ id, name, nameAr, color })),
      updatedAt: isoNow(),
    });
    this.#log(
      ticketId,
      'ticket.macro_applied',
      { status: before.status.name },
      { status: next.status.name, macroId: macro.id, macroName: macro.name },
    );

    return { message };
  }

  #macro(macroId: string): Macro {
    const macro = this.#catalog.macroStore?.find(macroId);
    if (macro === undefined) {
      throw new Error('No such macro or canned response');
    }

    return macro;
  }

  // ---------------------------------------------------------------- M1-12

  async routing(_brandId: string, ticketId: string): Promise<TicketRouting> {
    return Promise.resolve(mockRouting(this.#require(ticketId)));
  }

  async timeEntries(_brandId: string, ticketId: string): Promise<TimeEntryList> {
    this.#require(ticketId);

    return Promise.resolve(this.#timeOf(ticketId));
  }

  async logTime(
    _brandId: string,
    ticketId: string,
    request: TimeEntryCreateRequest,
  ): Promise<TimeEntryList> {
    this.#require(ticketId);
    this.#addTime(ticketId, request.seconds, request.note || null, null);

    return Promise.resolve(this.#timeOf(ticketId));
  }

  async deleteTimeEntry(
    _brandId: string,
    ticketId: string,
    entryId: string,
  ): Promise<TimeEntryList> {
    this.#timeEntries = this.#timeEntries.filter((entry) => entry.id !== entryId);

    return Promise.resolve(this.#timeOf(ticketId));
  }

  #addTime(ticketId: string, seconds: number, note: string | null, messageId: string | null): void {
    this.#timeEntries = [
      {
        id: this.#nextId('9'),
        ticketId,
        userId: MOCK_SELF_ID,
        userName: 'Lina Haddad',
        seconds,
        note,
        messageId,
        createdAt: isoNow(),
      },
      ...this.#timeEntries,
    ];
  }

  #timeOf(ticketId: string): TimeEntryList {
    const entries = this.#timeEntries.filter((entry) => entry.ticketId === ticketId);

    return {
      entries,
      totalSeconds: entries.reduce((sum, entry) => sum + entry.seconds, 0),
    };
  }

  // ------------------------------------------------------- M1-09 merge, split

  /** The rules of `apps/api/src/tickets/merge/merge-rules.ts`, on the fixture's rows. */
  async merge(
    _brandId: string,
    ticketId: string,
    { primaryTicketId }: TicketMergeRequest,
  ): Promise<TicketMergeResult> {
    const secondary = this.#require(ticketId);
    const primary = this.#require(primaryTicketId);

    if (secondary.id === primary.id) {
      throw new TicketLifecycleError('merge-into-self');
    }
    if (secondary.mergedIntoId !== null) {
      throw new TicketLifecycleError('ticket-merged');
    }
    if (primary.mergedIntoId !== null) {
      throw new TicketLifecycleError('merge-into-merged');
    }

    const now = isoNow();
    const announcement = this.#system(
      primary,
      `${reference(secondary)} was merged into this ticket`,
    );
    this.#merges.set(secondary.id, {
      mergedAt: now,
      mergedById: MOCK_SELF_ID,
      previousStatus: secondary.status,
      systemMessageId: announcement.id,
    });

    const merged = this.#put({
      ...secondary,
      status: this.#statusOf(MOCK_STATUS_MERGED),
      mergedIntoId: primary.id,
      departmentId: primary.departmentId,
      closedAt: secondary.closedAt ?? now,
      updatedAt: now,
    });
    const tags = [...(primary.tags ?? [])];
    for (const tag of secondary.tags ?? []) {
      if (!tags.some((held) => held.id === tag.id)) {
        tags.push(tag);
      }
    }
    const receiving = this.#put({ ...primary, tags, updatedAt: now });
    this.#log(secondary.id, 'ticket.merged', { ticketId: secondary.id }, { ticketId: primary.id });
    this.#log(primary.id, 'ticket.merged', { ticketId: secondary.id }, { ticketId: primary.id });

    return Promise.resolve({ primary: receiving, secondary: merged });
  }

  async unmerge(_brandId: string, ticketId: string): Promise<TicketMergeResult> {
    const secondary = this.#require(ticketId);
    const record = this.#merges.get(ticketId);
    if (secondary.mergedIntoId === null || record === undefined) {
      throw new TicketLifecycleError('ticket-not-merged');
    }
    if (Date.now() - Date.parse(record.mergedAt) >= UNMERGE_WINDOW_MS) {
      throw new TicketLifecycleError('merge-window-closed');
    }

    const primary = this.#require(secondary.mergedIntoId);
    this.#merges.delete(ticketId);
    this.#system(primary, `${reference(secondary)} was unmerged from this ticket`);

    const restored = this.#put({
      ...secondary,
      status: record.previousStatus,
      mergedIntoId: null,
      closedAt: record.previousStatus.systemState === 'closed' ? secondary.closedAt : null,
      updatedAt: isoNow(),
    });
    this.#log(ticketId, 'ticket.unmerged', { ticketId }, { ticketId: primary.id });
    this.#log(primary.id, 'ticket.unmerged', { ticketId }, { ticketId: primary.id });

    return Promise.resolve({ primary: this.#require(primary.id), secondary: restored });
  }

  /** M7-06. The fixture's model calls; none until a test seeds them with {@link seedAiCalls}. */
  async bulk(brandId: string, request: BulkRequest): Promise<BulkResponse> {
    if (request.mode === 'apply') {
      this.#spendBulkBudget();
    }
    const { changes } = request;
    const plan = () => this.#bulkResults(request.ticketIds, changes);
    let results = plan();

    if (request.mode === 'preview') {
      return bulkResponse('preview', results, null, null);
    }

    // The fixture's one scripted race, so the browser suite can draw `bulk-changed`:
    // while the first close that names HD-1035 is in flight a colleague closes it,
    // which is what turns the previewed set stale in the api.
    if (!this.#bulkRaced && changes.close === true && request.ticketIds.includes(MOCK_TICKET_VAT)) {
      this.#bulkRaced = true;
      await this.update(brandId, MOCK_TICKET_VAT, { statusId: MOCK_STATUS_CLOSED });
      results = plan();
    }

    const changing = results
      .filter((result) => result.outcome === 'will_change')
      .map((r) => r.ticketId);
    const expected = request.expect ?? [];
    if (changing.length !== expected.length || changing.some((id) => !expected.includes(id))) {
      throw new TicketLifecycleError('bulk-changed');
    }

    const { tags: known } = await this.#catalog.tags(brandId);
    const operation: MockBulkOperation = {
      id: this.#nextId('b'),
      actorId: MOCK_SELF_ID,
      until: Date.now() + BULK_UNDO_WINDOW_SECONDS * 1000,
      undone: false,
      items: [],
      changes,
    };
    for (const ticketId of changing) {
      const ticket = this.#require(ticketId);
      const planned = planBulk(ticket, changes, this.#bulkContext());
      if (planned.outcome !== 'will_change') {
        continue;
      }
      const update = updateOf(planned, changes);
      if (Object.keys(update).length > 0) {
        await this.update(brandId, ticketId, update);
      }
      if (planned.fields.includes('tags')) {
        await this.setTags(
          brandId,
          ticketId,
          planned.after.tagIds.filter((id) => known.some((tag) => tag.id === id)),
        );
      }
      operation.items.push({
        ticketId,
        fields: planned.fields,
        before: planned.before,
        after: planned.after,
      });
    }
    if (operation.items.length === 0) {
      return bulkResponse('apply', results, null, null);
    }
    this.#bulkOperations.set(operation.id, operation);

    return bulkResponse('apply', results, operation.id, new Date(operation.until).toISOString());
  }

  async undoBulk(brandId: string, operationId: string): Promise<BulkUndoResponse> {
    const operation = this.#bulkOperations.get(operationId);
    if (operation?.actorId !== MOCK_SELF_ID) {
      throw new Error(`no such bulk operation: ${operationId}`);
    }
    if (operation.undone) {
      throw new TicketLifecycleError('bulk-already-undone');
    }
    if (Date.now() > operation.until) {
      throw new TicketLifecycleError('bulk-undo-expired');
    }
    this.#spendBulkBudget();
    operation.undone = true;

    const results: BulkUndoResponse['results'] = [];
    for (const item of operation.items) {
      const ticket = this.#tickets.find((candidate) => candidate.id === item.ticketId);
      if (ticket === undefined) {
        continue;
      }
      const planned = undoPlan(
        snapshotOf(ticket, operation.changes.customField?.key),
        item.before,
        item.after,
        item.fields,
      );
      if (Object.keys(planned.update).length > 0) {
        await this.update(brandId, item.ticketId, planned.update);
      }
      if (planned.tagIds !== null) {
        await this.setTags(brandId, item.ticketId, planned.tagIds);
      }
      results.push({
        ticketId: item.ticketId,
        outcome:
          planned.kept.length === 0
            ? 'reverted'
            : planned.reverted.length === 0
              ? 'kept'
              : 'partly_reverted',
        reverted: planned.reverted,
        kept: planned.kept,
        code: null,
      });
    }

    return { operationId, results, notFound: 0 };
  }

  #bulkContext() {
    return {
      statuses: this.#statuses,
      meId: MOCK_SELF_ID,
      snoozedStatusId: MOCK_STATUS_SNOOZED,
    };
  }

  #bulkResults(ticketIds: readonly string[], changes: BulkChanges): BulkTicketResult[] {
    return ticketIds.map((ticketId): BulkTicketResult => {
      const ticket = this.#tickets.find((candidate) => candidate.id === ticketId);
      if (ticket === undefined) {
        return { ticketId, outcome: 'not_found', fields: [], code: null };
      }
      const planned = planBulk(ticket, changes, this.#bulkContext());
      if (planned.outcome === 'will_change') {
        return { ticketId, outcome: 'will_change', fields: planned.fields, code: null };
      }
      if (planned.outcome === 'refused') {
        return { ticketId, outcome: 'refused', fields: [], code: planned.code };
      }

      return { ticketId, outcome: 'unchanged', fields: [], code: null };
    });
  }

  /** The api's twenty applies and undos a minute per person, answered 429. */
  #spendBulkBudget(): void {
    const now = Date.now();
    this.#bulkRuns = this.#bulkRuns.filter((at) => now - at < MINUTE);
    if (this.#bulkRuns.length >= BULK_OPERATIONS_PER_MINUTE) {
      throw new AuthError('rate-limited', { retryAfter: 30, status: 429 });
    }
    this.#bulkRuns.push(now);
  }

  async aiCalls(_brandId: string, ticketId: string): Promise<TicketAiCalls> {
    this.#require(ticketId);
    return Promise.resolve({ items: [...(this.#aiCalls.get(ticketId) ?? [])] });
  }

  async resumeAssistant(_brandId: string, ticketId: string): Promise<TicketAiState> {
    const ticket = this.#require(ticketId);
    const ai: TicketAiState = {
      pausedAt: null,
      pausedUntil: null,
      reason: null,
      answeredAt: ticket.ai?.answeredAt ?? null,
    };
    this.#tickets = this.#tickets.map((row) => (row.id === ticketId ? { ...ticket, ai } : row));
    return Promise.resolve(ai);
  }

  seedAiCalls(ticketId: string, calls: readonly AiCallView[]): void {
    this.#aiCalls.set(ticketId, calls);
  }

  async split(
    brandId: string,
    ticketId: string,
    request: TicketSplitRequest,
  ): Promise<TicketDetail> {
    const original = this.#require(ticketId);
    const chosen = this.#messages
      .filter((message) => message.ticketId === ticketId && request.messageIds.includes(message.id))
      .sort((left, right) => left.seq - right.seq);
    if (chosen.length !== new Set(request.messageIds).size) {
      throw new Error('no such message on this ticket');
    }

    const now = isoNow();
    const created = this.#put({
      ...original,
      id: this.#nextId('1'),
      number: Math.max(...this.#tickets.map((ticket) => ticket.number)) + 1,
      subject: request.subject,
      departmentId: request.departmentId,
      priority: request.priority ?? original.priority,
      status: this.#defaultStatus(),
      assigneeId: null,
      mergedIntoId: null,
      splitFromId: original.id,
      closedAt: null,
      tags: [],
      custom: {},
      createdAt: now,
      updatedAt: now,
    });

    this.#messages = [
      ...this.#messages,
      ...chosen.map((message, index) => ({
        ...message,
        id: this.#nextId('7'),
        ticketId: created.id,
        seq: index + 1,
        clientId: null,
        attachments: message.attachments
          .filter((attachment) => attachment.status === 'ready')
          .map((attachment) => ({ ...attachment, id: this.#nextId('9'), ticketId: created.id })),
      })),
    ];
    this.#system(created, `Split from ${reference(original)}`);
    this.#system(original, `Messages split to ${reference(created)}`);
    this.#log(original.id, 'ticket.split', { ticketId: original.id }, { ticketId: created.id });
    this.#log(created.id, 'ticket.split', { ticketId: original.id }, { ticketId: created.id });

    return this.ticket(brandId, created.id);
  }

  /** The merge half of a ticket read, as `apps/api/src/tickets/merge/merge-view.ts` builds it. */
  #mergeView(ticket: Ticket): Pick<TicketDetail, 'merged' | 'mergedInto' | 'related'> {
    const merged: MergedTicket[] = [];
    let frontier = [ticket.id];
    while (frontier.length > 0) {
      const level = this.#tickets.filter(
        (row) => row.mergedIntoId !== null && frontier.includes(row.mergedIntoId),
      );
      for (const row of level) {
        const record = this.#merges.get(row.id);
        /* c8 ignore next 3 -- every merged row was merged through `merge`. */
        if (record === undefined) {
          continue;
        }
        merged.push({
          ...linkOf(row),
          ...this.#facts(record),
          mergedIntoId: row.mergedIntoId ?? ticket.id,
          systemMessageId: row.mergedIntoId === ticket.id ? record.systemMessageId : null,
          messages: this.#page(row.id, 0).messages,
          hasMoreMessages: false,
        });
      }
      frontier = level.map((row) => row.id);
    }

    const record = this.#merges.get(ticket.id);
    const primary =
      ticket.mergedIntoId === null
        ? undefined
        : this.#tickets.find((row) => row.id === ticket.mergedIntoId);

    return {
      merged,
      mergedInto:
        primary === undefined || record === undefined
          ? null
          : { ...linkOf(primary), ...this.#facts(record) },
      related: this.#related(ticket),
    };
  }

  /**
   * `apps/api/src/tickets/merge/related.ts` over the fixture: a link the ticket
   * names but the store does not hold stands for one in a department the
   * viewer cannot see, and comes back as its relation alone.
   */
  #related(ticket: Ticket): RelatedTicket[] {
    const named = (relation: TicketRelation, id: string | null): RelatedTicket[] => {
      if (id === null) {
        return [];
      }
      const row = this.#tickets.find((candidate) => candidate.id === id);

      return [row === undefined ? { visible: false, relation } : shownAs(relation, row)];
    };
    const naming = (relation: TicketRelation, matches: (row: Ticket) => boolean) =>
      this.#tickets.filter(matches).map((row) => shownAs(relation, row));

    return [
      ...named('parent', ticket.parentId),
      ...named('mergedInto', ticket.mergedIntoId),
      ...naming('mergedFrom', (row) => row.mergedIntoId === ticket.id),
      ...named('splitFrom', ticket.splitFromId),
      ...naming('splitTo', (row) => row.splitFromId === ticket.id),
    ];
  }

  #facts(record: MergeRecord) {
    const until = Date.parse(record.mergedAt) + UNMERGE_WINDOW_MS;

    return {
      mergedAt: record.mergedAt,
      mergedById: record.mergedById,
      unmergeableUntil: until > Date.now() ? new Date(until).toISOString() : null,
    };
  }

  /** A system row in a thread, the way the api writes "Continued in" and its kin. */
  #system(ticket: Ticket, text: string): TicketMessage {
    const message: TicketMessage = {
      id: this.#nextId('7'),
      ticketId: ticket.id,
      seq: this.#nextSeq(ticket.id),
      clientId: null,
      kind: 'system',
      authorType: 'system',
      authorId: MOCK_SELF_ID,
      bodyHtml: `<p>${text}</p>`,
      bodyText: text,
      attachments: [],
      channel: ticket.channel,
      createdAt: isoNow(),
    };
    this.#messages = [...this.#messages, message];

    return message;
  }

  #log(
    ticketId: string,
    action: string,
    from: Record<string, unknown>,
    to: Record<string, unknown>,
  ): void {
    this.#activity = [
      ...this.#activity,
      {
        id: this.#nextId('8'),
        ticketId,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action,
        from,
        to,
        via: 'ui',
        createdAt: isoNow(),
      },
    ];
  }

  /** Writes a row over the one with its id, or adds it. */
  #put(ticket: Ticket): Ticket {
    this.#tickets = this.#tickets.some((row) => row.id === ticket.id)
      ? this.#tickets.map((row) => (row.id === ticket.id ? ticket : row))
      : [ticket, ...this.#tickets];

    return ticket;
  }

  #statusOf(statusId: string): TicketStatus {
    const found = this.#statuses.find((candidate) => candidate.id === statusId);
    /* c8 ignore next 3 -- the ids are the ones seeded. */
    if (found === undefined) {
      throw new Error(`no seeded status ${statusId}`);
    }

    return found;
  }

  // ------------------------------------------------------------------

  // ---------------------------------------------------------------- M1-11

  async spamSender(_brandId: string, ticketId: string): Promise<TicketSpamSender> {
    const sender = senderOf(this.#require(ticketId));

    return {
      sender,
      offered: this.#blockList.offerBlockSender,
      blockable: sender !== null && !this.#blockList.isOwn(sender),
      blocked: sender !== null && this.#blockList.isListed(sender),
    };
  }

  async markSpam(brandId: string, ticketId: string, request: MarkSpamRequest): Promise<Ticket> {
    const ticket = this.#require(ticketId);
    const sender = senderOf(ticket);

    // Before the status moves, so a refused block leaves the ticket as it was —
    // the api's one transaction, in fixture form.
    if (request.blockSender) {
      if (sender === null || !this.#blockList.offerBlockSender) {
        throw new Error('this ticket offers no sender to block');
      }
      this.#blockList.block(sender, { idempotent: true, sourceTicketId: ticketId });
    }

    return this.update(brandId, ticketId, { statusId: MOCK_STATUS_SPAM });
  }

  async unmarkSpam(brandId: string, ticketId: string): Promise<Ticket> {
    // The api's `ticket-not-spam`, which the workspace draws as any failure.
    if (!this.#require(ticketId).status.isSpam) {
      throw new Error(`not marked as spam: ${ticketId}`);
    }

    return this.update(brandId, ticketId, { statusId: this.#defaultStatus().id });
  }

  async mentionCandidates(
    _brandId: string,
    ticketId: string,
    query = '',
  ): Promise<MentionCandidateList> {
    const ticket = this.#require(ticketId);
    const needle = query.trim().replace(/^@/, '').toLowerCase();

    return {
      candidates: mockAssignable(ticket.departmentId)
        .agents.filter((agent) => agent.userId !== MOCK_SELF_ID)
        .map((agent) => ({
          userId: agent.userId,
          name: agent.name,
          handle: agent.name.trim().toLowerCase().replace(/\s+/g, '.'),
          presence: agent.presence,
        }))
        .filter(
          (row) =>
            needle === '' ||
            `${row.name} ${row.handle} ${MOCK_ARABIC_NAMES[row.name] ?? ''}`
              .toLowerCase()
              .includes(needle),
        ),
    };
  }

  async assignable(_brandId: string, departmentId: string): Promise<AssignableAgentList> {
    return Promise.resolve(mockAssignable(departmentId));
  }

  #page(ticketId: string, after: number): TicketMessagePage {
    const all = this.#messages
      .filter((message) => message.ticketId === ticketId && message.seq > after)
      .sort((left, right) => left.seq - right.seq);
    const page = all.slice(0, TICKET_PAGE_SIZE_DEFAULT);
    const last = page.at(-1);

    return {
      messages: page,
      nextAfter: page.length < all.length && last !== undefined ? last.seq : null,
    };
  }

  /**
   * The rows for the ids a send named. An id this fixture cannot resolve is
   * dropped rather than invented: the api refuses the whole send in that case,
   * and a fixture that made one up would hide the refusal from every test.
   */
  #link(ticketId: string, attachmentIds: readonly string[]): Attachment[] {
    return attachmentIds
      .map((id) => this.#uploads?.row(id))
      .filter((row): row is Attachment => row !== undefined)
      .map((row) => ({ ...row, ticketId }));
  }

  #activityOf(ticketId: string): TicketActivityEntry[] {
    return this.#activity
      .filter((entry) => entry.ticketId === ticketId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  #activityPage(ticketId: string, query: TicketActivityQuery): TicketActivityList {
    const rows = this.#activityOf(ticketId).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id),
    );
    const cursor = query.before ? rows.findIndex((entry) => entry.id === query.before) : -1;
    if (query.before && cursor === -1) throw new Error('ticket.activity-cursor-invalid');
    const page = rows.slice(cursor + 1, cursor + query.limit + 2);
    const visible = page.slice(0, query.limit);
    return {
      activity: visible.reverse(),
      nextBefore: page.length > query.limit ? (page[query.limit - 1]?.id ?? null) : null,
    };
  }

  #nextSeq(ticketId: string): number {
    return (
      this.#messages
        .filter((message) => message.ticketId === ticketId)
        .reduce((highest, message) => Math.max(highest, message.seq), 0) + 1
    );
  }

  async participants(_brandId: string, ticketId: string): Promise<TicketParticipantList> {
    const ticket = this.#require(ticketId);
    const name = ticket.contactId === null ? undefined : MOCK_CONTACT_NAMES[ticket.contactId];

    return {
      contact: ticket.contactId === null ? null : { id: ticket.contactId, name: name ?? 'Contact' },
      ccs: [...(this.#ccs.get(ticketId) ?? [])],
      staff: [],
    };
  }

  /** Normalised and refused exactly as the api does, so the card's error path is real. */
  async addCc(
    brandId: string,
    ticketId: string,
    request: TicketCcRequest,
  ): Promise<TicketParticipantList> {
    this.#require(ticketId);
    const result = normaliseEmail(request.email);
    if (!result.ok) {
      throw new ContactError('identity-invalid', result.problem);
    }

    const ccs = this.#ccs.get(ticketId) ?? [];
    if (!ccs.some((cc) => cc.address === result.value)) {
      this.#ccs.set(ticketId, [
        ...ccs,
        {
          id: this.#nextId('c'),
          contactId: this.#nextId('d'),
          name: result.value,
          address: result.value,
          source: 'agent',
          addedByName: 'Lina Haddad',
          seesInPortal: false,
        },
      ]);
    }

    return this.participants(brandId, ticketId);
  }

  async removeCc(
    brandId: string,
    ticketId: string,
    participantId: string,
  ): Promise<TicketParticipantList> {
    this.#require(ticketId);
    this.#ccs.set(
      ticketId,
      (this.#ccs.get(ticketId) ?? []).filter((cc) => cc.id !== participantId),
    );

    return this.participants(brandId, ticketId);
  }

  /** M21-06: the tickets marked private to their requester. */
  readonly #portalPrivate = new Set<string>();

  #portalView(ticket: Ticket): TicketPortalView {
    const requester =
      ticket.contactId === null ? null : (MOCK_CONTACT_NAMES[ticket.contactId] ?? null);
    const inCompany =
      ticket.contactId === MOCK_CONTACT_MONA || ticket.contactId === MOCK_CONTACT_ACCOUNT;
    const isPrivate = this.#portalPrivate.has(ticket.id);

    return {
      private: isPrivate,
      requester,
      company: !isPrivate && inCompany ? { name: 'Acme GmbH', audience: 'all' } : null,
    };
  }

  async setPortalPrivate(
    _brandId: string,
    ticketId: string,
    value: boolean,
  ): Promise<TicketPortalView> {
    const ticket = this.#require(ticketId);
    if (this.#portalPrivate.has(ticketId) !== value) {
      if (value) {
        this.#portalPrivate.add(ticketId);
      } else {
        this.#portalPrivate.delete(ticketId);
      }
      this.#activity.push({
        id: this.#nextId('8'),
        ticketId,
        actorType: 'staff',
        actorId: MOCK_SELF_ID,
        action: 'ticket.portal_private.changed',
        from: { private: !value },
        to: { private: value },
        via: 'ui',
        createdAt: isoNow(),
      });
    }

    return this.#portalView(ticket);
  }

  #defaultStatus(): TicketStatus {
    const fallback = this.#statuses[0];
    /* c8 ignore next 3 -- the seed always has six. */
    if (fallback === undefined) {
      throw new Error('a brand always has statuses');
    }

    return this.#statuses.find((candidate) => candidate.isDefault) ?? fallback;
  }

  /**
   * The contact's name, embedded the way the list and the read embed it
   * (M1-15): null for a ticket that names nobody, or one the contact fixture
   * does not know, which is what row-level security makes of a stranger.
   */
  #withContact(ticket: Ticket): Ticket {
    const name = ticket.contactId === null ? undefined : this.#contactName(ticket.contactId);

    const assigneeName =
      ticket.assigneeId === MOCK_SELF_ID
        ? 'Lina Haddad'
        : ticket.assigneeId === YARA_ID
          ? 'Yara Salem'
          : undefined;

    return {
      ...ticket,
      assignee:
        ticket.assigneeId === null || assigneeName === undefined
          ? null
          : { id: ticket.assigneeId, name: assigneeName },
      contact:
        ticket.contactId === null || name === undefined ? null : { id: ticket.contactId, name },
      // M3-02: the SlaTimer the api judges, drawn from the fixture's due dates.
      sla: mockSlaSummaryOf(ticket, this.#now),
    };
  }

  /**
   * M10-06's compose-time refusal (DOMAIN-RULES §2.6): a public reply on a Meta
   * ticket whose window has closed is a 409 with `reply-window-closed` and
   * writes nothing. The window is read at the moment of the send, from the
   * browser's clock, so a test that moves the clock past the closing time gets
   * the refusal an agent would get in the minute before the strip noticed.
   */
  #assertCanDeliver(ticket: Ticket, request: MessageCreateRequest): void {
    const conversation = MOCK_META_CONVERSATIONS[ticket.id];
    if (conversation === undefined || request.kind !== 'public') {
      return;
    }
    const window = mockReplyWindow(conversation, this.#now, Date.now());
    if (window.state === 'closed') {
      throw new MetaError('reply-window-closed', {
        platform: conversation.platform,
        anchorAt: mockAnchorAt(conversation, this.#now),
        closedAt: window.closedAt,
      });
    }
  }

  #require(ticketId: string): Ticket {
    const ticket = this.#tickets.find((candidate) => candidate.id === ticketId);
    // What the policies answer for a ticket in another department, and what
    // they answer for one that does not exist. One sentence, deliberately.
    if (ticket === undefined) {
      throw new Error(`no such ticket: ${ticketId}`);
    }

    return ticket;
  }

  #nextId(group: string): string {
    this.#sequence += 1;

    return `0192c3f0-1a2b-7c3d-8e4f-0000000${group}${String(this.#sequence).padStart(4, '0')}`;
  }
}

const isoNow = (): string => new Date().toISOString();

/** One applied bulk edit the fixture can still undo. */
interface MockBulkOperation {
  readonly id: string;
  readonly actorId: string;
  readonly until: number;
  undone: boolean;
  readonly changes: BulkChanges;
  readonly items: {
    readonly ticketId: string;
    readonly fields: BulkTicketResult['fields'];
    readonly before: BulkSnapshot;
    readonly after: BulkSnapshot;
  }[];
}

const bulkResponse = (
  mode: BulkResponse['mode'],
  results: BulkTicketResult[],
  operationId: string | null,
  undoUntil: string | null,
): BulkResponse => ({
  mode,
  results,
  counts: {
    willChange: results.filter((result) => result.outcome === 'will_change').length,
    unchanged: results.filter((result) => result.outcome === 'unchanged').length,
    refused: results.filter((result) => result.outcome === 'refused').length,
    notFound: results.filter((result) => result.outcome === 'not_found').length,
  },
  operationId,
  undoUntil,
});

/** The contacts fixture's names, so a participants card reads like the contact screen. */
const MOCK_CONTACT_NAMES: Readonly<Record<string, string>> = {
  [MOCK_CONTACT_MONA]: 'Mona Khalil',
  [MOCK_CONTACT_GMAIL]: 'M. Khalil',
  [MOCK_CONTACT_ARABIC]: 'سارة الحسن',
  [MOCK_CONTACT_ACCOUNT]: 'Jonas Weber',
  [MOCK_CONTACT_VISITOR]: 'Visitor 7f3a…c2',
};

/**
 * A survey as the api creates it on close: pending, with the link the agent
 * shares. It points at the rating page's own fixture, so following it in the
 * mock app lands on a survey that works.
 */
const pendingSurvey = (): TicketCsat => ({
  state: 'pending',
  rating: null,
  comment: null,
  link: new URL(`/csat/${MOCK_CSAT_TOKENS.open}`, window.location.origin).toString(),
  expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  ratedAt: null,
});

const reference = (ticket: Ticket): string => `${ticket.prefix}-${ticket.number}`;

const linkOf = (ticket: Ticket): TicketLink => ({
  id: ticket.id,
  number: ticket.number,
  prefix: ticket.prefix,
  subject: ticket.subject,
});

const shownAs = (relation: TicketRelation, ticket: Ticket): RelatedTicket => ({
  ...linkOf(ticket),
  visible: true,
  relation,
  status: ticket.status,
});

/**
 * The text of a body, the way `body_text` is the text of `body_html`.
 *
 * The parser, not a regular expression over the markup: stripping `<...>` with
 * a pattern is the mistake that leaves `<scr<script>ipt>` behind, and a fixture
 * that taught that habit would be read as the way to do it. The api extracts
 * its own text with the sanitiser that produced the html (ADR 0007); this is
 * the fixture standing in for that, and it is not a sanitiser either.
 */
const textOf = (html: string): string =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? '';

const PRIORITY_ORDER: Record<TicketPriority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

/**
 * Overdue as the api decides it (M1-05): a clock that has run out on a ticket
 * nobody has closed, and never while a status pauses the clock.
 */
const isOverdue = (ticket: Ticket, now: number): boolean =>
  ticket.status.systemState !== 'closed' &&
  !ticket.status.pausesSla &&
  (ticket.slaBreached ||
    [ticket.firstResponseDueAt, ticket.resolutionDueAt].some(
      (value) => value !== null && Date.parse(value) < now,
    ));

const matchesQuery = (ticket: Ticket, query: TicketQuery, term: string, now: number): boolean => {
  const inList = <T>(values: readonly T[] | undefined, value: T): boolean =>
    values === undefined || values.length === 0 || values.includes(value);

  // `me` is the signed-in fixture, as the api reads it from the principal.
  const assignee =
    query.assigneeId === undefined ||
    query.assigneeId.length === 0 ||
    query.assigneeId.some((wanted) =>
      wanted === 'unassigned'
        ? ticket.assigneeId === null
        : ticket.assigneeId === (wanted === 'me' ? MOCK_SELF_ID : wanted),
    );
  const tagIds = new Set((ticket.tags ?? []).map((tag) => tag.id));

  return (
    inList(query.statusId, ticket.status.id) &&
    inList(query.systemState, ticket.status.systemState) &&
    inList(query.priority, ticket.priority) &&
    inList(query.departmentId, ticket.departmentId) &&
    inList(query.channel, ticket.channel) &&
    arrivedAt(ticket, query) &&
    assignee &&
    (query.tagIds ?? []).every((tagId) => tagIds.has(tagId)) &&
    (query.overdue !== true || isOverdue(ticket, now)) &&
    (query.imported === undefined || Boolean(ticket.imported) === query.imported) &&
    (query.fieldFilter ?? []).every((filter) => matchesFieldFilter(ticket.custom, filter)) &&
    snoozeMatches(ticket, query.snoozed) &&
    (term === '' || ticket.subject.toLowerCase().includes(term))
  );
};

/**
 * M14-26: the arrival filters. Only the two email fixtures below arrived at a
 * mailbox; every other ticket has no record and matches neither filter, as a
 * ticket filed before M14 does not in the api.
 */
const MOCK_ARRIVALS: ReadonlyMap<string, { mailboxId: string; address: string }> = new Map([
  [
    MOCK_TICKET_REFUND,
    { mailboxId: MOCK_MAILBOXES[1]?.id ?? '', address: 'refunds@helpdock.test' },
  ],
  [
    MOCK_TICKET_SIGN_IN,
    { mailboxId: MOCK_MAILBOXES[0]?.id ?? '', address: 'support@helpdock.test' },
  ],
]);

const arrivedAt = (ticket: Ticket, query: TicketQuery): boolean => {
  const wantsMailbox = (query.mailboxId?.length ?? 0) > 0;
  const wantsAddress = query.toAddress !== undefined && query.toAddress !== '';
  if (!wantsMailbox && !wantsAddress) {
    return true;
  }
  const arrival = MOCK_ARRIVALS.get(ticket.id);

  return (
    arrival !== undefined &&
    (!wantsMailbox || query.mailboxId?.includes(arrival.mailboxId) === true) &&
    (!wantsAddress || arrival.address === query.toAddress?.toLowerCase())
  );
};

/**
 * M14-16: one custom-field filter, as the api's `fieldFilterClause` reads the
 * stored values. The fixture decides by the value's shape where the api
 * decides by the definition's type, which the same stored objects agree with.
 */
const matchesFieldFilter = (
  custom: Record<string, unknown>,
  filter: TicketFieldFilter,
): boolean => {
  const stored = custom[filter.key];

  switch (filter.op) {
    case 'any_of':
      return Array.isArray(stored)
        ? stored.some((member) => filter.values.includes(String(member)))
        : typeof stored === 'string' && filter.values.includes(stored);
    case 'not_set':
      return stored === undefined || stored === null;
    case 'is':
      return filter.value ? stored === true : stored !== true;
    case 'before':
      return typeof stored === typeof filter.value && (stored as number | string) < filter.value;
    case 'after':
      return typeof stored === typeof filter.value && (stored as number | string) > filter.value;
    case 'between':
      return (
        typeof stored === typeof filter.from &&
        (stored as number | string) >= filter.from &&
        (stored as number | string) <= filter.to
      );
    case 'contains':
      return (
        typeof stored === 'string' && stored.toLowerCase().includes(filter.value.toLowerCase())
      );
  }
};

/** M14-02: snoozed tickets are left out of a list unless it asks for them. */
const snoozeMatches = (ticket: Ticket, wanted: TicketQuery['snoozed']): boolean =>
  wanted === 'include' ||
  (wanted === 'only' ? ticket.snoozedUntil != null : ticket.snoozedUntil == null);

const searchTermOf = (query: TicketQuery): string => query.q?.trim().toLowerCase() ?? '';

/** `hd-1042`, `#1042` or `1042`, as the api's `referenceNumber` reads a lower-cased term. */
// A string rather than a literal: `pnpm check:routes` scans this file with the
// compiler's scanner, which reads a bare `/` as division and stalls.
// biome-ignore lint/complexity/useRegexLiterals: a literal stalls that scanner.
const REFERENCE = new RegExp('^(?:[a-z][a-z0-9]{0,9}-|#)?(\\d{1,15})$');

/**
 * Whether a search term names the ticket (#221), as the api's
 * `namedTicketIds` reads it: its reference or bare number, or an imported
 * ticket's original number. The list puts a named ticket ahead of the view's
 * matches and does not apply the view's filters to it.
 */
const namesTicket = (ticket: Ticket, term: string): boolean => {
  if (term === '') {
    return false;
  }
  const reference = REFERENCE.exec(term)?.[1];

  return (
    (reference !== undefined && Number(reference) === ticket.number) ||
    ticket.imported?.number?.toLowerCase() === (term.startsWith('#') ? term.slice(1) : term)
  );
};

/** A saved view's filters as the list query the fixture filters by. */
const queryOfView = ({ tagId, tagIds, ...rest }: TicketViewFilters): TicketQuery =>
  Object.fromEntries(
    Object.entries({ ...rest, tagIds: [...(tagId ?? []), ...(tagIds ?? [])] }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as TicketQuery;

const comparator =
  (query: TicketQuery) =>
  (left: Ticket, right: Ticket): number => {
    const descending = (query.direction ?? 'desc') === 'desc' ? -1 : 1;

    switch (query.sort ?? 'updatedAt') {
      case 'slaDue': {
        // Fixtures derive urgency here; the server reads the engine's stored due columns.
        const due = (ticket: Ticket): string | null =>
          ticket.status.pausesSla || ticket.status.systemState === 'closed'
            ? null
            : ([ticket.firstResponseDueAt, ticket.resolutionDueAt]
                .filter((at): at is string => at !== null)
                .sort()[0] ?? null);
        const a = due(left);
        const b = due(right);
        return (
          (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b)) ||
          left.id.localeCompare(right.id)
        );
      }
      case 'number':
        return (left.number - right.number) * descending;
      case 'priority':
        return (PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority]) * descending;
      case 'createdAt':
        return left.createdAt.localeCompare(right.createdAt) * descending;
      default:
        return left.updatedAt.localeCompare(right.updatedAt) * descending;
    }
  };
