import { searchesByKind } from '@helpdock/connections';
import type { ExternalConnectionRow } from '@helpdock/db';
import { type DbTransaction, ticketMessages, widgetEmailCodes, widgetVisitors } from '@helpdock/db';
import { connectionKindSchema } from '@helpdock/schemas';
import { and, desc, eq, sql } from 'drizzle-orm';
import { CONVERSATION_CODE_LIMIT, CONVERSATION_WRONG_LIMIT } from '../../widget/email-code.js';

/**
 * The step a chat asks its visitor's email in (M24-13, DOMAIN-RULES §22): when
 * the assistant may offer it, and whether it is open now. Both the auto-reply
 * job and the widget's two routes read it here.
 */

/** The messages that open, keep open or close the step. */
const STEP_KINDS = ['email_offer', 'email_no_records', 'email_confirmed'] as const;
export type EmailStepKind = (typeof STEP_KINDS)[number];

export const latestEmailStep = async (
  tx: DbTransaction,
  ticketId: string,
): Promise<EmailStepKind | null> => {
  const [row] = await tx
    .select({ kind: sql<EmailStepKind>`${ticketMessages.aiMeta} ->> 'kind'` })
    .from(ticketMessages)
    .where(
      and(
        eq(ticketMessages.ticketId, ticketId),
        sql`${ticketMessages.aiMeta} ->> 'kind' in (${sql.join(
          STEP_KINDS.map((kind) => sql`${kind}`),
          sql`, `,
        )})`,
      ),
    )
    .orderBy(desc(ticketMessages.seq))
    .limit(1);
  return row?.kind ?? null;
};

/** Whether the ticket holds an answer proven by a code this visitor entered. */
export const hasCodeAnswer = async (
  tx: DbTransaction,
  ticketId: string,
  visitorId: string,
): Promise<boolean> => {
  const [row] = await tx
    .select({ id: ticketMessages.id })
    .from(ticketMessages)
    .where(
      and(
        eq(ticketMessages.ticketId, ticketId),
        sql`${ticketMessages.aiMeta} -> 'recordsFor' ->> 'visitorId' = ${visitorId}`,
      ),
    )
    .limit(1);
  return row !== undefined;
};

/** What one conversation has spent of its codes and wrong entries. */
export const conversationCodeTotals = async (
  tx: DbTransaction,
  ticketId: string,
): Promise<{ readonly codes: number; readonly wrong: number }> => {
  const [row] = await tx
    .select({
      codes: sql<number>`count(*)::int`,
      wrong: sql<number>`coalesce(sum(${widgetEmailCodes.wrongAttempts}), 0)::int`,
    })
    .from(widgetEmailCodes)
    .where(eq(widgetEmailCodes.ticketId, ticketId));
  return { codes: row?.codes ?? 0, wrong: row?.wrong ?? 0 };
};

export const codesSpent = ({ codes, wrong }: { codes: number; wrong: number }): boolean =>
  codes >= CONVERSATION_CODE_LIMIT || wrong >= CONVERSATION_WRONG_LIMIT;

export const searchesByEmail = (connections: readonly ExternalConnectionRow[]): boolean =>
  connections.some((connection) =>
    searchesByKind(connectionKindSchema.parse(connection.kind)).includes('email'),
  );

/** A visitor the site has signed in is never asked for a code. */
export const isSignedIn = async (tx: DbTransaction, visitorId: string): Promise<boolean> => {
  const [row] = await tx
    .select({ verifiedContactId: widgetVisitors.verifiedContactId })
    .from(widgetVisitors)
    .where(eq(widgetVisitors.id, visitorId))
    .limit(1);
  return row === undefined || row.verifiedContactId !== null;
};
