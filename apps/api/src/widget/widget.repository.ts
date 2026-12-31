import {
  type Attachment as AttachmentRow,
  attachments,
  brands,
  contactIdentities,
  contacts,
  type DbTransaction,
  departments,
  type TicketMessage as TicketMessageRow,
  type Ticket as TicketRow,
  type TicketStatus as TicketStatusRow,
  ticketMessages,
  ticketStatuses,
  tickets,
  users,
  type WidgetVisitor,
  widgetVisitors,
} from '@helpdock/db';
import { type BrandLocales, type CustomerLocale, customerLocaleFor } from '@helpdock/i18n';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  max,
  or,
  sql,
} from 'drizzle-orm';

/**
 * The widget's own reads and writes: visitors, and a visitor's view of the
 * tickets that are their conversations. Tickets and messages themselves are
 * written through `TicketRepository` and the lifecycle, as every channel
 * writes them.
 *
 * Every method runs in the brand-scoped system transaction a widget request
 * opens, so the brand policy applies; which *conversations* a visitor may
 * reach is decided by `conversation-access.ts` from what these return.
 */

export interface TicketWithStatus {
  readonly ticket: TicketRow;
  readonly status: TicketStatusRow;
}

/** What a visitor may see of a thread: public replies and AI answers, never notes or system rows. */
const VISITOR_KINDS = ['public', 'ai'] as const;

/**
 * When a conversation joined the live queue (M4-04). A widget conversation
 * queues from when it was opened. An imported one (M11) is history, so it
 * queues only once its customer writes in it live, and from that message:
 * its historical creation date would put it ahead of every visitor waiting
 * now. Null for imported history nobody continued. `CASE` keeps the
 * per-ticket message lookup, an index probe on `(ticket_id, seq)`, to
 * imported rows.
 *
 * Column names are spelled out because Drizzle drops table qualifiers in a
 * single-table select list, where a bare `id` would bind to the message.
 */
const queuedSince = sql<string | null>`CASE
  WHEN tickets.imported_at IS NULL THEN tickets.created_at
  ELSE (
    SELECT min(m.created_at) FROM ${ticketMessages} m
    WHERE m.ticket_id = tickets.id
      AND m.kind = 'public'
      AND m.author_type = 'contact'
      AND m.import_source_account_key IS NULL
  )
END`;

/** The columns a customer-facing agent card is made from. */
export interface StaffIdentityRow {
  readonly id: string;
  readonly fullName: string;
  readonly publicName: string | null;
  readonly jobTitleEn: string | null;
  readonly jobTitleAr: string | null;
  readonly jobTitleTranslations?: Readonly<Partial<Record<string, string>>> | null;
  readonly photoKey: string | null;
}

/** Whom a visitor is signed in as: the contact, and the identity they signed in with. */
export type VerifiedLink = Pick<WidgetVisitor, 'verifiedContactId' | 'verifiedIdentityId'>;

/** A conversation with the holder of its signed mark, which access turns on (M24-14). */
export type WidgetTicket = TicketWithStatus & { readonly signedContactId: string | null };

const selectConversations = (tx: DbTransaction) =>
  tx
    .select({
      ticket: getTableColumns(tickets),
      status: getTableColumns(ticketStatuses),
      signedContactId: contactIdentities.contactId,
    })
    .from(tickets)
    .innerJoin(ticketStatuses, eq(ticketStatuses.id, tickets.statusId))
    .leftJoin(contactIdentities, eq(contactIdentities.id, tickets.signedIdentityId))
    .$dynamic();

export class WidgetRepository {
  // ------------------------------------------------------------- visitors

  async visitorByHash(tx: DbTransaction, secretHash: string): Promise<WidgetVisitor | undefined> {
    const [row] = await tx
      .select()
      .from(widgetVisitors)
      .where(eq(widgetVisitors.secretHash, secretHash))
      .limit(1);
    return row;
  }

  async visitorById(tx: DbTransaction, visitorId: string): Promise<WidgetVisitor | undefined> {
    const [row] = await tx
      .select()
      .from(widgetVisitors)
      .where(eq(widgetVisitors.id, visitorId))
      .limit(1);
    return row;
  }

  async insertVisitor(
    tx: DbTransaction,
    values: { readonly brandId: string; readonly secretHash: string },
  ): Promise<WidgetVisitor> {
    const [row] = await tx.insert(widgetVisitors).values(values).returning();
    /* c8 ignore next 3 -- an insert that returns nothing has failed and thrown. */
    if (row === undefined) {
      throw new Error('The visitor insert returned no row');
    }
    return row;
  }

  async updateVisitor(
    tx: DbTransaction,
    visitorId: string,
    values: Partial<
      Pick<WidgetVisitor, 'contactId' | 'verifiedContactId' | 'verifiedIdentityId' | 'lastSeenAt'>
    >,
  ): Promise<WidgetVisitor> {
    const [row] = await tx
      .update(widgetVisitors)
      .set(values)
      .where(eq(widgetVisitors.id, visitorId))
      .returning();
    /* c8 ignore next 3 -- the visitor was read in this transaction. */
    if (row === undefined) {
      throw new Error('The visitor vanished inside its own transaction');
    }
    return row;
  }

  // -------------------------------------------------------- conversations

  /**
   * The tickets a visitor may be shown, newest first: their own, and — while
   * a signed identity vouches for them — the verified contact's widget
   * conversations, or every channel's when the brand allows it (§4.2).
   * `conversation-access.ts` re-checks each one; this only narrows the scan.
   */
  async conversationsOf(
    tx: DbTransaction,
    visitor: Pick<WidgetVisitor, 'id' | 'verifiedContactId'>,
    allChannels: boolean,
  ): Promise<WidgetTicket[]> {
    const verified = visitor.verifiedContactId;
    const byContact =
      verified === null
        ? undefined
        : allChannels
          ? eq(tickets.contactId, verified)
          : and(eq(tickets.contactId, verified), eq(tickets.channel, 'chat'));
    // M24-14: here and not only in `conversation-access.ts`, so hidden chats do
    // not use up the rows below.
    const unsigned = isNull(tickets.signedIdentityId);

    const rows = await selectConversations(tx)
      .where(
        and(
          isNull(tickets.deletedAt),
          byContact === undefined
            ? eq(tickets.visitorId, visitor.id)
            : or(eq(tickets.visitorId, visitor.id), byContact),
          verified === null ? unsigned : or(unsigned, eq(contactIdentities.contactId, verified)),
        ),
      )
      .orderBy(desc(tickets.updatedAt))
      .limit(50);

    return rows;
  }

  async conversation(tx: DbTransaction, ticketId: string): Promise<WidgetTicket | undefined> {
    const [row] = await selectConversations(tx)
      .where(and(eq(tickets.id, ticketId), isNull(tickets.deletedAt)))
      .limit(1);
    return row;
  }

  /** The conversation this visitor opened with `clientId` (M4-04), if they did. */
  async conversationStartedWith(
    tx: DbTransaction,
    visitorId: string,
    clientId: string,
  ): Promise<WidgetTicket | undefined> {
    const [row] = await selectConversations(tx)
      .where(
        and(
          eq(tickets.visitorId, visitorId),
          eq(tickets.visitorClientId, clientId),
          isNull(tickets.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * The signed link as it stands now (M24-14): a contact merge moves the
   * identity it was made with, and staff may remove it, without touching the
   * visitor. Answers what to write, or undefined while the link still holds.
   * A visitor linked before the link recorded an identity gets the oldest a
   * signed identity left on their contact.
   */
  async changedLink(tx: DbTransaction, visitor: VerifiedLink): Promise<VerifiedLink | undefined> {
    const { verifiedContactId, verifiedIdentityId } = visitor;
    if (verifiedContactId === null) {
      return undefined;
    }
    const [identity] = await tx
      .select({ id: contactIdentities.id, contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(
        verifiedIdentityId === null
          ? and(
              eq(contactIdentities.contactId, verifiedContactId),
              eq(contactIdentities.kind, 'external'),
              eq(contactIdentities.verified, true),
            )
          : eq(contactIdentities.id, verifiedIdentityId),
      )
      .orderBy(asc(contactIdentities.createdAt), asc(contactIdentities.id))
      .limit(1);
    if (identity?.contactId === verifiedContactId && identity.id === verifiedIdentityId) {
      return undefined;
    }
    return {
      verifiedContactId: identity?.contactId ?? null,
      verifiedIdentityId: identity?.id ?? null,
    };
  }

  /** The contact that a signed `user_id` names now, without writing anything. */
  async signedContact(tx: DbTransaction, userId: string): Promise<string | null> {
    const [row] = await tx
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(
        and(
          eq(contactIdentities.kind, 'external'),
          eq(contactIdentities.value, userId),
          eq(contactIdentities.verified, true),
        ),
      )
      .limit(1);
    return row?.contactId ?? null;
  }

  /** Marks a chat once; false when it was marked already (M24-14). */
  async markSigned(tx: DbTransaction, ticketId: string, identityId: string): Promise<boolean> {
    const rows = await tx
      .update(tickets)
      .set({ signedIdentityId: identityId })
      .where(and(eq(tickets.id, ticketId), isNull(tickets.signedIdentityId)))
      .returning({ id: tickets.id });
    return rows.length > 0;
  }

  /** The newest ticket continuing each of these (§2.3), if any. */
  async continuations(
    tx: DbTransaction,
    ticketIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (ticketIds.length === 0) {
      return new Map();
    }
    const rows = await tx
      .select({ id: tickets.id, parentId: tickets.parentId })
      .from(tickets)
      .where(and(inArray(tickets.parentId, [...ticketIds]), isNull(tickets.deletedAt)))
      .orderBy(asc(tickets.createdAt));

    const byParent = new Map<string, string>();
    for (const row of rows) {
      if (row.parentId !== null) {
        byParent.set(row.parentId, row.id);
      }
    }
    return byParent;
  }

  /** The highest `seq` of each ticket, notes included: the catch-up cursor (§7). */
  async lastSeqs(tx: DbTransaction, ticketIds: readonly string[]): Promise<Map<string, number>> {
    if (ticketIds.length === 0) {
      return new Map();
    }
    const rows = await tx
      .select({ ticketId: ticketMessages.ticketId, seq: max(ticketMessages.seq) })
      .from(ticketMessages)
      .where(inArray(ticketMessages.ticketId, [...ticketIds]))
      .groupBy(ticketMessages.ticketId);

    return new Map(rows.map((row) => [row.ticketId, row.seq ?? 0]));
  }

  /**
   * Serialises two attempts at the same first message, so a double-submitted
   * start opens one conversation rather than two: the unique index is per
   * ticket, and there is no ticket yet to hang it on.
   */
  async lockClientId(tx: DbTransaction, visitorId: string, clientId: string): Promise<void> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${visitorId}:${clientId}`}, 0))`,
    );
  }

  /** The visitor-visible thread from a cursor, oldest first, `limit + 1` rows. */
  async visibleMessagesAfter(
    tx: DbTransaction,
    ticketId: string,
    after: number,
    limit: number,
  ): Promise<TicketMessageRow[]> {
    return tx
      .select()
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          gt(ticketMessages.seq, after),
          or(
            inArray(ticketMessages.kind, [...VISITOR_KINDS]),
            // M24-13: the one system line a visitor reads, "Email confirmed".
            and(
              eq(ticketMessages.kind, 'system'),
              sql`${ticketMessages.aiMeta} ->> 'kind' = 'email_confirmed'`,
            ),
          ),
        ),
      )
      .orderBy(asc(ticketMessages.seq))
      .limit(limit + 1);
  }

  async message(tx: DbTransaction, messageId: string): Promise<TicketMessageRow | undefined> {
    const [row] = await tx
      .select()
      .from(ticketMessages)
      .where(eq(ticketMessages.id, messageId))
      .limit(1);
    return row;
  }

  async attachmentsOf(
    tx: DbTransaction,
    messageIds: readonly string[],
  ): Promise<Map<string, AttachmentRow[]>> {
    const grouped = new Map<string, AttachmentRow[]>();
    if (messageIds.length === 0) {
      return grouped;
    }
    const rows = await tx
      .select()
      .from(attachments)
      .where(inArray(attachments.messageId, [...messageIds]))
      .orderBy(asc(attachments.createdAt));
    for (const row of rows) {
      if (row.messageId !== null) {
        grouped.set(row.messageId, [...(grouped.get(row.messageId) ?? []), row]);
      }
    }
    return grouped;
  }

  /**
   * What a customer may be told about the staff who wrote to them (M4-08,
   * M14-12): the columns that make a public name, a title and a photo, and none
   * of the email, the role or the sign-in state beside them.
   */
  async staffIdentities(
    tx: DbTransaction,
    userIds: readonly string[],
  ): Promise<Map<string, StaffIdentityRow>> {
    const ids = userIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (ids.length === 0) {
      return new Map();
    }
    const rows = await tx
      .select({
        id: users.id,
        fullName: users.name,
        publicName: users.publicName,
        jobTitleEn: users.jobTitleEn,
        jobTitleAr: users.jobTitleAr,
        jobTitleTranslations: users.jobTitleTranslations,
        photoKey: users.photoKey,
      })
      .from(users)
      .where(inArray(users.id, ids));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * Which of an agent's job titles goes under their name on a ticket: the
   * contact's language, as the ticket's brand offers it.
   */
  async ticketReader(
    tx: DbTransaction,
    ticketId: string,
  ): Promise<BrandLocales & { readonly locale: CustomerLocale }> {
    const [row] = await tx
      .select({
        contact: contacts.locale,
        defaultLocale: brands.defaultLocale,
        enabledLocales: brands.enabledLocales,
      })
      .from(tickets)
      .innerJoin(brands, eq(brands.id, tickets.brandId))
      .leftJoin(contacts, eq(contacts.id, tickets.contactId))
      .where(eq(tickets.id, ticketId))
      .limit(1);

    return row === undefined
      ? { locale: 'en', defaultLocale: 'en', enabledLocales: ['en'] }
      : { ...row, locale: customerLocaleFor(row.contact, row) };
  }

  /** The department a new widget conversation is filed in: the brand's first. */
  async firstDepartment(tx: DbTransaction): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: departments.id })
      .from(departments)
      .orderBy(asc(departments.sortOrder), asc(departments.createdAt))
      .limit(1);
    return row?.id;
  }

  /**
   * M4-04's queue position: the unassigned, still-open widget conversations
   * of the same department that joined the queue before this one, plus one.
   * Null once somebody holds it or it is closed, and for imported history
   * nobody has continued.
   */
  async queuePosition(tx: DbTransaction, entry: TicketWithStatus): Promise<number | null> {
    const { ticket, status } = entry;
    if (ticket.assigneeId !== null || status.systemState === 'closed') {
      return null;
    }
    const [mine] = await tx
      .select({ since: queuedSince })
      .from(tickets)
      .where(eq(tickets.id, ticket.id));
    if (!mine?.since) {
      return null;
    }
    const [row] = await tx
      .select({ ahead: sql<number>`count(*)::int` })
      .from(tickets)
      .innerJoin(ticketStatuses, eq(ticketStatuses.id, tickets.statusId))
      .where(
        and(
          eq(tickets.departmentId, ticket.departmentId),
          eq(tickets.channel, 'chat'),
          isNull(tickets.assigneeId),
          isNull(tickets.deletedAt),
          isNull(tickets.mergedIntoId),
          sql`${ticketStatuses.systemState} <> 'closed'`,
          sql`${queuedSince} < ${mine.since}::timestamptz`,
        ),
      );
    return (row?.ahead ?? 0) + 1;
  }
}
