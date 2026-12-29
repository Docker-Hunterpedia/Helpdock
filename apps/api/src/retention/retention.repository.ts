import {
  aiCalls,
  apiIdempotencyKeys,
  attachments,
  auditLog,
  customerSessions,
  customerSignInTokens,
  type DbTransaction,
  hcSearchLog,
  metaDeliveries,
  notificationEmailBatches,
  notifications,
  type RetentionSettingsRow,
  retentionSettings,
  telegramDeliveries,
  ticketBulkOperations,
  ticketStatuses,
  tickets,
  webhookDeliveries,
  widgetEmailCodes,
  widgetVisitors,
} from '@helpdock/db';
import type { RetentionCounts } from '@helpdock/schemas';
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import { purgeImportStagingBatch } from '../imports/retention.js';
import type { PurgeableAttachment } from '../media/object-purge.js';
import type { RetentionWindowColumns } from './retention-rules.js';

/**
 * Every statement M1-14 makes. Nothing here opens a transaction: the request's
 * or the job's is passed in, so row-level security has already narrowed every
 * read to one brand. The brand is still named in each `WHERE` — a staff
 * principal's transaction may carry several brands, and "which brand's
 * windows?" must not depend on how many the caller belongs to.
 */

/** The seeded Spam statuses of the brand (`ticket_statuses.is_spam`). */
const spamStatusIds = (tx: DbTransaction, brandId: string) =>
  tx
    .select({ id: ticketStatuses.id })
    .from(ticketStatuses)
    .where(and(eq(ticketStatuses.brandId, brandId), eq(ticketStatuses.isSpam, true)));

/**
 * Closed more than N days ago, and not spam: spam runs on a clock of its own
 * (§11), so a spam ticket is never purged early because the closed-ticket
 * window happens to be shorter, and never counted in both rows of the form.
 */
const closedTicketCondition = (tx: DbTransaction, brandId: string, cutoff: Date): SQL =>
  and(
    eq(tickets.brandId, brandId),
    isNotNull(tickets.closedAt),
    lt(tickets.closedAt, cutoff),
    notInArray(tickets.statusId, spamStatusIds(tx, brandId)),
  ) as SQL;

/**
 * In the Spam status for more than N days. `closed_at` is when it entered a
 * closed state, which marking it spam is; `updated_at` stands in only for a row
 * that somehow has none.
 */
const spamTicketCondition = (tx: DbTransaction, brandId: string, cutoff: Date): SQL =>
  and(
    eq(tickets.brandId, brandId),
    inArray(tickets.statusId, spamStatusIds(tx, brandId)),
    // A raw fragment has no column to encode a Date through, so it is bound as text.
    sql`coalesce(${tickets.closedAt}, ${tickets.updatedAt}) < ${cutoff.toISOString()}::timestamptz`,
  ) as SQL;

export type TicketPurgeKind = 'closed' | 'spam';

export class RetentionRepository {
  async purgeImportStagingBatch(tx: DbTransaction, brandId: string, now: Date, limit: number) {
    return purgeImportStagingBatch(tx, { brandId, now, limit });
  }
  // ----------------------------------------------------------------- settings

  async find(tx: DbTransaction, brandId: string): Promise<RetentionSettingsRow | undefined> {
    const rows = await tx
      .select()
      .from(retentionSettings)
      .where(eq(retentionSettings.brandId, brandId))
      .limit(1);

    return rows[0];
  }

  async save(
    tx: DbTransaction,
    brandId: string,
    values: RetentionWindowColumns,
    actorId: string,
  ): Promise<void> {
    const changes = { ...values, updatedBy: actorId, updatedAt: new Date() };
    await tx
      .insert(retentionSettings)
      .values({ brandId, ...changes })
      .onConflictDoUpdate({ target: retentionSettings.brandId, set: changes });
  }

  /** Stamps the run on the brand's row, creating one under the defaults if it had none. */
  async recordRun(
    tx: DbTransaction,
    brandId: string,
    at: Date,
    counts: RetentionCounts,
  ): Promise<void> {
    const run = { lastRunAt: at, lastRunCounts: counts as Record<string, number> };
    await tx
      .insert(retentionSettings)
      .values({ brandId, ...run })
      .onConflictDoUpdate({ target: retentionSettings.brandId, set: run });
  }

  // ------------------------------------------------------------------ preview

  async countTickets(
    tx: DbTransaction,
    brandId: string,
    kind: TicketPurgeKind,
    cutoff: Date,
  ): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(tickets)
      .where(this.#ticketCondition(tx, brandId, kind, cutoff));

    return row?.total ?? 0;
  }

  async countAuditLog(tx: DbTransaction, brandId: string, cutoff: Date): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(auditLog)
      .where(and(eq(auditLog.brandId, brandId), lt(auditLog.createdAt, cutoff)));

    return row?.total ?? 0;
  }

  /** A visitor with a ticket still owns its conversation, however long they were away. */
  async countVisitorSessions(tx: DbTransaction, brandId: string, cutoff: Date): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(widgetVisitors)
      .where(this.#expiredVisitor(tx, brandId, cutoff));

    return row?.total ?? 0;
  }

  // ------------------------------------------------------------------- purges

  async purgeVisitorSessionsBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = await tx
      .select({ id: widgetVisitors.id })
      .from(widgetVisitors)
      .where(this.#expiredVisitor(tx, brandId, cutoff))
      .orderBy(asc(widgetVisitors.lastSeenAt), asc(widgetVisitors.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    if (batch.length === 0) {
      return 0;
    }
    const deleted = await tx
      .delete(widgetVisitors)
      .where(
        inArray(
          widgetVisitors.id,
          batch.map((row) => row.id),
        ),
      )
      .returning({ id: widgetVisitors.id });
    return deleted.length;
  }

  async purgeNotificationsBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.brandId, brandId), lt(notifications.createdAt, cutoff)))
      .orderBy(asc(notifications.createdAt), asc(notifications.id))
      .limit(limit);
    if (batch.length === 0) {
      return 0;
    }
    const deleted = await tx
      .delete(notifications)
      .where(
        inArray(
          notifications.id,
          batch.map((row) => row.id),
        ),
      )
      .returning({ id: notifications.id });
    return deleted.length;
  }

  /** M21-08's sessions past their expiry. Only the system principal may delete them. */
  async purgeCustomerSessionsBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: customerSessions.id })
      .from(customerSessions)
      .where(and(eq(customerSessions.brandId, brandId), lt(customerSessions.expiresAt, cutoff)))
      .limit(limit);
    const deleted = await tx
      .delete(customerSessions)
      .where(inArray(customerSessions.id, batch))
      .returning({ id: customerSessions.id });

    return deleted.length;
  }

  /**
   * M24-13: a chat's codes. An address is emptied from a row once its code and
   * proof have run out, and the row itself goes with the sign-in links.
   */
  async purgeEmailCodesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    now: Date,
    limit: number,
  ): Promise<number> {
    await tx
      .update(widgetEmailCodes)
      .set({ addressEncrypted: null })
      .where(
        and(
          eq(widgetEmailCodes.brandId, brandId),
          isNotNull(widgetEmailCodes.addressEncrypted),
          sql`coalesce(${widgetEmailCodes.proofExpiresAt}, ${widgetEmailCodes.expiresAt}) < ${now.toISOString()}::timestamptz`,
        ),
      );
    const batch = tx
      .select({ id: widgetEmailCodes.id })
      .from(widgetEmailCodes)
      .where(and(eq(widgetEmailCodes.brandId, brandId), lt(widgetEmailCodes.createdAt, cutoff)))
      .limit(limit);
    const deleted = await tx
      .delete(widgetEmailCodes)
      .where(inArray(widgetEmailCodes.id, batch))
      .returning({ id: widgetEmailCodes.id });

    return deleted.length;
  }

  /** M21-08's sign-in links, spent or not: each row keeps an address in clear. */
  async purgeSignInLinksBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: customerSignInTokens.id })
      .from(customerSignInTokens)
      .where(
        and(eq(customerSignInTokens.brandId, brandId), lt(customerSignInTokens.expiresAt, cutoff)),
      )
      .limit(limit);
    const deleted = await tx
      .delete(customerSignInTokens)
      .where(inArray(customerSignInTokens.id, batch))
      .returning({ id: customerSignInTokens.id });

    return deleted.length;
  }

  /**
   * M14-03's operations; their items go with them (the foreign key cascades).
   * Seven days, fixed: the Undo they serve lasts a minute.
   */
  async purgeBulkOperationsBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = await tx
      .select({ id: ticketBulkOperations.id })
      .from(ticketBulkOperations)
      .where(
        and(eq(ticketBulkOperations.brandId, brandId), lt(ticketBulkOperations.createdAt, cutoff)),
      )
      .orderBy(asc(ticketBulkOperations.createdAt), asc(ticketBulkOperations.id))
      .limit(limit);
    if (batch.length === 0) {
      return 0;
    }
    const deleted = await tx
      .delete(ticketBulkOperations)
      .where(
        inArray(
          ticketBulkOperations.id,
          batch.map((row) => row.id),
        ),
      )
      .returning({ id: ticketBulkOperations.id });
    return deleted.length;
  }

  /**
   * M14-10's email batches, kept as long as the notifications they carried
   * (DOMAIN-RULES §11). A pending one is still to be sent and is left alone.
   */
  async purgeNotificationEmailBatchesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = await tx
      .select({ id: notificationEmailBatches.id })
      .from(notificationEmailBatches)
      .where(
        and(
          eq(notificationEmailBatches.brandId, brandId),
          lt(notificationEmailBatches.createdAt, cutoff),
          notInArray(notificationEmailBatches.status, ['pending']),
        ),
      )
      .orderBy(asc(notificationEmailBatches.createdAt), asc(notificationEmailBatches.id))
      .limit(limit);
    if (batch.length === 0) {
      return 0;
    }
    const deleted = await tx
      .delete(notificationEmailBatches)
      .where(
        inArray(
          notificationEmailBatches.id,
          batch.map((row) => row.id),
        ),
      )
      .returning({ id: notificationEmailBatches.id });
    return deleted.length;
  }

  /**
   * Deliveries that finished (or were skipped) before the cutoff. A pending one
   * is still being retried and is left alone, however old.
   */
  async purgeWebhookDeliveriesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.brandId, brandId),
          inArray(webhookDeliveries.status, ['succeeded', 'failed', 'skipped']),
          lt(webhookDeliveries.createdAt, cutoff),
        ),
      )
      .limit(limit);
    const deleted = await tx
      .delete(webhookDeliveries)
      .where(inArray(webhookDeliveries.id, batch))
      .returning({ id: webhookDeliveries.id });
    return deleted.length;
  }

  /** Replies Telegram accepted or refused before the cutoff; a queued one is still to be sent. */
  async purgeTelegramDeliveriesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: telegramDeliveries.id })
      .from(telegramDeliveries)
      .where(
        and(
          eq(telegramDeliveries.brandId, brandId),
          inArray(telegramDeliveries.status, ['sent', 'failed']),
          lt(telegramDeliveries.createdAt, cutoff),
        ),
      )
      .limit(limit);
    const deleted = await tx
      .delete(telegramDeliveries)
      .where(inArray(telegramDeliveries.id, batch))
      .returning({ id: telegramDeliveries.id });
    return deleted.length;
  }

  /**
   * Replies WhatsApp, Messenger or Instagram took an outcome on before the
   * cutoff: accepted and reported on (`sent`, `delivered`, `read`), or ended
   * (`failed`, `refused`). A `queued` one is still to be sent (M10-03).
   */
  async purgeMetaDeliveriesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: metaDeliveries.id })
      .from(metaDeliveries)
      .where(
        and(
          eq(metaDeliveries.brandId, brandId),
          inArray(metaDeliveries.status, ['sent', 'delivered', 'read', 'failed', 'refused']),
          lt(metaDeliveries.createdAt, cutoff),
        ),
      )
      .limit(limit);
    const deleted = await tx
      .delete(metaDeliveries)
      .where(inArray(metaDeliveries.id, batch))
      .returning({ id: metaDeliveries.id });
    return deleted.length;
  }

  /**
   * The stored answers of `Idempotency-Key` requests past their window. A key is
   * otherwise forgotten only when the same API key sends a POST again, which
   * leaves the answer (a ticket, a contact) sitting in the table.
   */
  async purgeIdempotencyKeysBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: apiIdempotencyKeys.id })
      .from(apiIdempotencyKeys)
      .where(and(eq(apiIdempotencyKeys.brandId, brandId), lt(apiIdempotencyKeys.createdAt, cutoff)))
      .limit(limit);
    const deleted = await tx
      .delete(apiIdempotencyKeys)
      .where(inArray(apiIdempotencyKeys.id, batch))
      .returning({ id: apiIdempotencyKeys.id });
    return deleted.length;
  }

  /** The next batch of tickets to purge, oldest first. */
  async ticketBatch(
    tx: DbTransaction,
    brandId: string,
    { kind, cutoff, limit }: { kind: TicketPurgeKind; cutoff: Date; limit: number },
  ): Promise<string[]> {
    const rows = await tx
      .select({ id: tickets.id })
      .from(tickets)
      .where(this.#ticketCondition(tx, brandId, kind, cutoff))
      .orderBy(asc(tickets.closedAt), asc(tickets.id))
      .limit(limit);

    return rows.map((row) => row.id);
  }

  /** Every attachment of these tickets, including ones no message claimed. */
  async attachmentsOfTickets(
    tx: DbTransaction,
    ticketIds: readonly string[],
  ): Promise<PurgeableAttachment[]> {
    if (ticketIds.length === 0) {
      return [];
    }

    return tx
      .select({
        id: attachments.id,
        brandId: attachments.brandId,
        ticketId: attachments.ticketId,
        s3Key: attachments.s3Key,
      })
      .from(attachments)
      .where(inArray(attachments.ticketId, [...ticketIds]));
  }

  /**
   * Hard-deletes the tickets. Their messages, activity, tags and attachment
   * rows go by `ON DELETE CASCADE`, and so does whatever a later table hangs off
   * a ticket — CSAT (M1-12), AI calls (M7) — as long as it declares the same
   * cascade; `retention.integration.test.ts` fails if a foreign key into
   * `tickets` does not.
   */
  async deleteTickets(tx: DbTransaction, ticketIds: readonly string[]): Promise<number> {
    if (ticketIds.length === 0) {
      return 0;
    }

    const rows = await tx
      .delete(tickets)
      .where(inArray(tickets.id, [...ticketIds]))
      .returning({ id: tickets.id });

    return rows.length;
  }

  /**
   * M7: AI calls older than the cutoff whose bodies are still there.
   * DOMAIN-RULES §11: "bodies nulled, counts kept" — the row stays, with its
   * tokens, cost and prompt hash, for reports and for the budget meter.
   */
  async countAiCallBodies(tx: DbTransaction, brandId: string, cutoff: Date): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(aiCalls)
      .where(this.#aiCallBodies(brandId, cutoff));

    return row?.total ?? 0;
  }

  async purgeAiCallBodiesBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: aiCalls.id })
      .from(aiCalls)
      .where(this.#aiCallBodies(brandId, cutoff))
      .limit(limit);
    const rows = await tx
      .update(aiCalls)
      .set({
        prompt: null,
        response: null,
        redactions: null,
        sources: null,
        bodiesPurgedAt: new Date(),
      })
      .where(inArray(aiCalls.id, batch))
      .returning({ id: aiCalls.id });

    return rows.length;
  }

  /** M5-05: the help center search log, older than the cutoff. */
  async countSearchLog(tx: DbTransaction, brandId: string, cutoff: Date): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(hcSearchLog)
      .where(and(eq(hcSearchLog.brandId, brandId), lt(hcSearchLog.createdAt, cutoff)));

    return row?.total ?? 0;
  }

  async purgeSearchLogBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: hcSearchLog.id })
      .from(hcSearchLog)
      .where(and(eq(hcSearchLog.brandId, brandId), lt(hcSearchLog.createdAt, cutoff)))
      .limit(limit);
    const rows = await tx
      .delete(hcSearchLog)
      .where(inArray(hcSearchLog.id, batch))
      .returning({ id: hcSearchLog.id });

    return rows.length;
  }

  /**
   * M5-08: article view rows of days before the cutoff's, under the search
   * log's window. One statement a batch: a day's rows for a brand are few.
   */
  async purgeArticleViewsBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const rows = await tx.execute<{ article_id: string }>(sql`
      delete from hc_article_views
      where ctid in (
        select ctid from hc_article_views
        where brand_id = ${brandId} and day < ${cutoff.toISOString().slice(0, 10)}::date
        limit ${limit})
      returning article_id`);

    return rows.length;
  }

  async purgeAuditBatch(
    tx: DbTransaction,
    brandId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const batch = tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.brandId, brandId), lt(auditLog.createdAt, cutoff)))
      .limit(limit);

    const rows = await tx
      .delete(auditLog)
      .where(inArray(auditLog.id, batch))
      .returning({ id: auditLog.id });

    return rows.length;
  }

  #aiCallBodies(brandId: string, cutoff: Date): SQL {
    return and(
      eq(aiCalls.brandId, brandId),
      lt(aiCalls.createdAt, cutoff),
      isNull(aiCalls.bodiesPurgedAt),
    ) as SQL;
  }

  #ticketCondition(tx: DbTransaction, brandId: string, kind: TicketPurgeKind, cutoff: Date): SQL {
    return kind === 'closed'
      ? closedTicketCondition(tx, brandId, cutoff)
      : spamTicketCondition(tx, brandId, cutoff);
  }

  #expiredVisitor(tx: DbTransaction, brandId: string, cutoff: Date): SQL {
    return and(
      eq(widgetVisitors.brandId, brandId),
      lt(widgetVisitors.lastSeenAt, cutoff),
      notExists(
        tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.visitorId, widgetVisitors.id)),
      ),
    ) as SQL;
  }
}
