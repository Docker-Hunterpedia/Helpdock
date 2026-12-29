import type { Keyring } from '@helpdock/config';
import { type DbTransaction, widgetEmailCodes } from '@helpdock/db';
import type { WidgetConversation } from '@helpdock/schemas';
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { openAddress } from '../ai/auto-reply/record-code-proof.js';
import { CODE_ATTEMPTS } from './email-code.js';

/** `widget_email_codes`, each in the caller's transaction. An ended row keeps no address. */

const ended = (at: Date) => ({ endedAt: at, addressEncrypted: null });

/** Ends this visitor's codes and proofs in one conversation, all but `keep`. */
export const endCodes = async (
  tx: DbTransaction,
  ticketId: string,
  visitorId: string,
  at: Date,
  keep?: string,
): Promise<void> => {
  await tx
    .update(widgetEmailCodes)
    .set(ended(at))
    .where(
      and(
        eq(widgetEmailCodes.ticketId, ticketId),
        eq(widgetEmailCodes.visitorId, visitorId),
        isNull(widgetEmailCodes.endedAt),
        keep === undefined ? undefined : ne(widgetEmailCodes.id, keep),
      ),
    );
};

export const endCode = async (tx: DbTransaction, id: string, at: Date): Promise<void> => {
  await tx.update(widgetEmailCodes).set(ended(at)).where(eq(widgetEmailCodes.id, id));
};

const open = (visitorId: string) =>
  and(
    eq(widgetEmailCodes.visitorId, visitorId),
    isNull(widgetEmailCodes.endedAt),
    isNull(widgetEmailCodes.confirmedAt),
  );

/** The code this visitor has yet to enter here: only ever their newest. */
export const pendingCode = async (tx: DbTransaction, ticketId: string, visitorId: string) => {
  const [row] = await tx
    .select()
    .from(widgetEmailCodes)
    .where(and(eq(widgetEmailCodes.ticketId, ticketId), open(visitorId)))
    .orderBy(desc(widgetEmailCodes.createdAt))
    .limit(1);
  return row;
};

/** Takes one of the code's attempts; undefined when none is left. */
export const reserveAttempt = async (
  tx: DbTransaction,
  id: string,
): Promise<number | undefined> => {
  const [row] = await tx
    .update(widgetEmailCodes)
    .set({ wrongAttempts: sql`${widgetEmailCodes.wrongAttempts} + 1` })
    .where(
      and(
        eq(widgetEmailCodes.id, id),
        lt(widgetEmailCodes.wrongAttempts, CODE_ATTEMPTS),
        isNull(widgetEmailCodes.confirmedAt),
        isNull(widgetEmailCodes.endedAt),
      ),
    )
    .returning({ wrongAttempts: widgetEmailCodes.wrongAttempts });
  return row?.wrongAttempts;
};

/** What each conversation shows of the code this visitor is being asked for. */
export const pendingCodeViews = async (
  tx: DbTransaction,
  {
    ticketIds,
    visitorId,
    keyring,
    now,
  }: {
    readonly ticketIds: readonly string[];
    readonly visitorId: string;
    readonly keyring: Keyring;
    readonly now: Date;
  },
): Promise<ReadonlyMap<string, NonNullable<WidgetConversation['emailCode']>>> => {
  const rows =
    ticketIds.length === 0
      ? []
      : await tx
          .select()
          .from(widgetEmailCodes)
          .where(
            and(
              inArray(widgetEmailCodes.ticketId, [...ticketIds]),
              open(visitorId),
              gt(widgetEmailCodes.expiresAt, now),
              lt(widgetEmailCodes.wrongAttempts, CODE_ATTEMPTS),
            ),
          );
  const views = new Map<string, NonNullable<WidgetConversation['emailCode']>>();
  for (const row of rows) {
    const email = row.addressEncrypted === null ? null : openAddress(row.addressEncrypted, keyring);
    if (email !== null) {
      views.set(row.ticketId, {
        email,
        expiresIn: Math.max(0, Math.ceil((row.expiresAt.getTime() - now.getTime()) / 1000)),
        triesLeft: CODE_ATTEMPTS - row.wrongAttempts,
      });
    }
  }
  return views;
};
