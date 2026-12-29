import {
  type DbTransaction,
  type TicketMessage as TicketMessageRow,
  type Ticket as TicketRow,
  type TicketStatus as TicketStatusRow,
  ticketMessages,
  ticketStatuses,
  tickets,
} from '@helpdock/db';
import { and, desc, eq, gt, inArray, lte, or, sql } from 'drizzle-orm';
import type { StoredAiMeta } from './ai-meta.js';

/** What auto-reply reads and writes about one conversation, each method in the caller's transaction. */

export interface ConversationRow {
  readonly ticket: TicketRow;
  readonly status: TicketStatusRow;
}

/** The `ai_meta` kinds that reply to a message. Asking for an email is not one. */
const ANSWERS = ['answer', 'handoff'] as const;
/** "No records" replies too, except to the run for another proven address. */
const REPLIES = [...ANSWERS, 'email_no_records'] as const;

export class AutoReplyRepository {
  async conversation(tx: DbTransaction, ticketId: string): Promise<ConversationRow | undefined> {
    const [row] = await tx
      .select({ ticket: tickets, status: ticketStatuses })
      .from(tickets)
      .innerJoin(ticketStatuses, eq(ticketStatuses.id, tickets.statusId))
      .where(eq(tickets.id, ticketId))
      .limit(1);
    return row;
  }

  async message(tx: DbTransaction, messageId: string): Promise<TicketMessageRow | undefined> {
    const [row] = await tx
      .select()
      .from(ticketMessages)
      .where(eq(ticketMessages.id, messageId))
      .limit(1);
    return row;
  }

  /** The customer's newest public message, which is the one a new ticket's job answers. */
  async latestCustomerMessage(
    tx: DbTransaction,
    ticketId: string,
  ): Promise<TicketMessageRow | undefined> {
    const [row] = await tx
      .select()
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          eq(ticketMessages.kind, 'public'),
          eq(ticketMessages.authorType, 'contact'),
        ),
      )
      .orderBy(desc(ticketMessages.seq))
      .limit(1);
    return row;
  }

  /**
   * Whether the assistant has replied to this message: an answer or a handoff,
   * and "no records" too unless `afresh`, which is the run for a newly proven
   * address. Asking for an email is not a reply.
   */
  async answered(
    tx: DbTransaction,
    ticketId: string,
    messageId: string,
    { afresh = false }: { readonly afresh?: boolean } = {},
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: ticketMessages.id })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          sql`${ticketMessages.aiMeta} ->> 'answers' = ${messageId}`,
          inArray(sql`${ticketMessages.aiMeta} ->> 'kind'`, afresh ? [...ANSWERS] : [...REPLIES]),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** Whether a person has replied to the customer since `seq`. */
  async staffRepliedAfter(tx: DbTransaction, ticketId: string, seq: number): Promise<boolean> {
    const [row] = await tx
      .select({ id: ticketMessages.id })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          gt(ticketMessages.seq, seq),
          eq(ticketMessages.kind, 'public'),
          eq(ticketMessages.authorType, 'staff'),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** M24-13: the message that drew the latest request for an email. */
  async drewEmailOffer(tx: DbTransaction, ticketId: string): Promise<string | null> {
    const [row] = await tx
      .select({ answers: sql<string | null>`${ticketMessages.aiMeta} ->> 'answers'` })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          sql`${ticketMessages.aiMeta} ->> 'kind' = 'email_offer'`,
        ),
      )
      .orderBy(desc(ticketMessages.seq))
      .limit(1);
    return row?.answers ?? null;
  }

  /**
   * Whether anything after `seq` makes this job's answer stale: a newer
   * customer message (its own job answers it) or a person's public reply.
   * The run for a confirmed code (`proofRun`) may answer an older message, so
   * a newer one that was already answered does not count against it.
   */
  async supersededAfter(
    tx: DbTransaction,
    ticketId: string,
    seq: number,
    { proofRun = false }: { readonly proofRun?: boolean } = {},
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: ticketMessages.id })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          gt(ticketMessages.seq, seq),
          eq(ticketMessages.kind, 'public'),
          inArray(ticketMessages.authorType, ['contact', 'staff']),
          proofRun
            ? or(
                eq(ticketMessages.authorType, 'staff'),
                sql`not exists (
                  select 1 from ${ticketMessages} as reply
                  where reply.ticket_id = ${ticketMessages.ticketId}
                    and reply.ai_meta ->> 'answers' = ${ticketMessages.id}::text
                    and reply.ai_meta ->> 'kind' in (${sql.join(
                      REPLIES.map((kind) => sql`${kind}`),
                      sql`, `,
                    )})
                )`,
              )
            : undefined,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** The customer's and the assistant's messages up to `seq`, oldest first. */
  async turns(
    tx: DbTransaction,
    ticketId: string,
    seq: number,
    limit: number,
  ): Promise<TicketMessageRow[]> {
    const rows = await tx
      .select()
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          lte(ticketMessages.seq, seq),
          or(
            and(eq(ticketMessages.kind, 'public'), eq(ticketMessages.authorType, 'contact')),
            and(eq(ticketMessages.kind, 'ai'), eq(ticketMessages.authorType, 'ai')),
          ),
        ),
      )
      .orderBy(desc(ticketMessages.seq))
      .limit(limit);
    return rows.reverse();
  }

  /** DOMAIN-RULES §15: the first time the assistant answered or handed off here. */
  async markEligible(tx: DbTransaction, ticketId: string, at: Date): Promise<void> {
    await tx
      .update(tickets)
      .set({
        aiEligibleAt: sql`coalesce(${tickets.aiEligibleAt}, ${at.toISOString()}::timestamptz)`,
      })
      .where(eq(tickets.id, ticketId));
  }

  async markAnswered(tx: DbTransaction, ticketId: string, at: Date): Promise<void> {
    await tx
      .update(tickets)
      .set({
        aiAnsweredAt: sql`coalesce(${tickets.aiAnsweredAt}, ${at.toISOString()}::timestamptz)`,
      })
      .where(eq(tickets.id, ticketId));
  }

  /** The customer's "Was this helpful?", kept in the answer's own `ai_meta`. */
  async saveFeedback(tx: DbTransaction, messageId: string, meta: StoredAiMeta): Promise<void> {
    await tx.update(ticketMessages).set({ aiMeta: meta }).where(eq(ticketMessages.id, messageId));
  }
}
