import type { RetentionSettingsRow } from '@helpdock/db';
import { RETENTION_DAYS, retentionCutoff } from '@helpdock/jobs';
import {
  defaultRetentionSettings,
  type RetentionCounts,
  type RetentionLastRun,
  type RetentionSettings,
  retentionCountsSchema,
  retentionTotal,
} from '@helpdock/schemas';
import { IDEMPOTENCY_WINDOW_HOURS } from '../api-v1/idempotency.repository.js';

/**
 * The arithmetic of DOMAIN-RULES §11, as pure functions of values the caller
 * has already read: the row ↔ settings mapping, and "older than what?" for each
 * category. Apart from the repository and the job so the rules can be read
 * next to §11 and tested without a database.
 */

/** A brand with no row is kept under the defaults; see `retention_settings`. */
export const settingsFromRow = (row: RetentionSettingsRow | undefined): RetentionSettings => {
  if (row === undefined) {
    return defaultRetentionSettings();
  }

  return {
    closedTickets:
      row.closedTicketDays === null
        ? { kind: 'never' }
        : { kind: 'days', days: row.closedTicketDays },
    spamTicketDays: row.spamTicketDays,
    aiCallDays: row.aiCallDays,
    searchLogDays: row.searchLogDays,
    auditLogDays: row.auditLogDays,
    visitorSessionDays: row.visitorSessionDays,
  };
};

/** The columns the form writes. */
export type RetentionWindowColumns = Pick<
  RetentionSettingsRow,
  | 'closedTicketDays'
  | 'spamTicketDays'
  | 'aiCallDays'
  | 'searchLogDays'
  | 'auditLogDays'
  | 'visitorSessionDays'
>;

export const rowValuesFrom = (settings: RetentionSettings): RetentionWindowColumns => ({
  closedTicketDays: settings.closedTickets.kind === 'never' ? null : settings.closedTickets.days,
  spamTicketDays: settings.spamTicketDays,
  aiCallDays: settings.aiCallDays,
  searchLogDays: settings.searchLogDays,
  auditLogDays: settings.auditLogDays,
  visitorSessionDays: settings.visitorSessionDays,
});

/**
 * The instant before which each category is purged. `closedTickets` is null
 * for "never", which is §11's default and means the category is skipped
 * entirely rather than purged with an infinitely old cutoff.
 *
 * AI calls (M7) lose their bodies at theirs and keep their counts. The search
 * log's (M5-05) covers the help center's article views too (M5-08), which are
 * kept exactly as long.
 */
export interface RetentionCutoffs {
  readonly closedTickets: Date | null;
  readonly spamTickets: Date;
  readonly aiCalls: Date;
  readonly searchLog: Date;
  readonly auditLog: Date;
  readonly visitorSessions: Date;
  readonly notifications: Date;
  readonly deliveryLogs: Date;
  readonly idempotencyKeys: Date;
  readonly outbox: Date;
  /** M14-03. Bulk operations and their items, with the Undo they allow long gone. */
  readonly bulkOperations: Date;
  /** M21-08. A portal session is gone at its expiry, a sign-in link a day after its own. */
  readonly portalSessions: Date;
  readonly signInLinks: Date;
  /** M24-13. A chat's codes: long enough that its totals hold for a month. */
  readonly emailCodes: Date;
}

/** The bell shows thirty days, and notifications are not a per-brand setting. */
export const NOTIFICATION_RETENTION_DAYS = 30;

/**
 * How long the webhook and Telegram delivery logs are kept. Both hold copies of
 * ticket and contact data (a webhook's payload, a Telegram chat id) that outlive
 * their use as a log, and the Developers page shows the last day. Fixed like the
 * notifications' window, so the form needs no new row.
 */
export const DELIVERY_LOG_RETENTION_DAYS = 30;

/** An expired or spent link is kept one more day, so its page can still say what happened. */
const SIGN_IN_LINK_GRACE_HOURS = 24;

const EMAIL_CODE_DAYS = 30;

export const retentionCutoffs = (settings: RetentionSettings, now: Date): RetentionCutoffs => ({
  closedTickets:
    settings.closedTickets.kind === 'never'
      ? null
      : retentionCutoff(settings.closedTickets.days, now),
  spamTickets: retentionCutoff(settings.spamTicketDays, now),
  aiCalls: retentionCutoff(settings.aiCallDays, now),
  searchLog: retentionCutoff(settings.searchLogDays, now),
  auditLog: retentionCutoff(settings.auditLogDays, now),
  visitorSessions: retentionCutoff(settings.visitorSessionDays, now),
  notifications: retentionCutoff(NOTIFICATION_RETENTION_DAYS, now),
  deliveryLogs: retentionCutoff(DELIVERY_LOG_RETENTION_DAYS, now),
  idempotencyKeys: new Date(now.getTime() - IDEMPOTENCY_WINDOW_HOURS * 3_600_000),
  // Fixed by DOMAIN-RULES §6, not by the brand.
  outbox: retentionCutoff(RETENTION_DAYS, now),
  // Fixed by DOMAIN-RULES §11, like the outbox's.
  bulkOperations: retentionCutoff(RETENTION_DAYS, now),
  portalSessions: now,
  emailCodes: retentionCutoff(EMAIL_CODE_DAYS, now),
  signInLinks: new Date(now.getTime() - SIGN_IN_LINK_GRACE_HOURS * 3_600_000),
});

/**
 * What the form's footer reads. A column an operator edited into something
 * else is treated as "no counts" rather than a 500: the footer is a courtesy.
 */
export const lastRunFrom = (row: RetentionSettingsRow | undefined): RetentionLastRun | null => {
  if (row?.lastRunAt === null || row?.lastRunAt === undefined) {
    return null;
  }

  const parsed = retentionCountsSchema.safeParse(row.lastRunCounts);
  const counts: RetentionCounts = parsed.success ? parsed.data : {};

  return { at: row.lastRunAt.toISOString(), counts, total: retentionTotal(counts) };
};

/** The night a run belongs to: the UTC calendar date of `now`. */
export const runDateOf = (now: Date): string => now.toISOString().slice(0, 10);
