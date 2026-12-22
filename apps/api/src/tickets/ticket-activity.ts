import { type DbTransaction, ticketActivity } from '@helpdock/db';
import type { ActivityVia } from '@helpdock/schemas';
import type { Principal } from '../auth/principal.js';
import { enqueueWebhookEvent } from '../webhooks/enqueue-webhook-event.js';

/**
 * "Activity log: every state change with who/when/via what (UI, rule, API, AI)"
 * — REQUIREMENTS §4.1.
 *
 * The row is written through the caller's transaction, so a handler that throws
 * after it rolls the entry back with the change it described. An activity log
 * that records things that did not happen is worse than none, which is the same
 * reason `staff/audit.ts` gives for `audit_log`.
 *
 * `departmentId` is passed by the caller and then overwritten by the
 * `ticket_activity_department` trigger with the parent ticket's own. The caller
 * passes what it read; the trigger makes it true.
 */

/**
 * The verbs M1-02 and M1-03 write, and the five M1-08 adds for the transitions
 * of DOMAIN-RULES §2.2. M1-07, M1-09 and M1-11 add their own beside them.
 *
 * A transition writes `ticket.status.changed` *and*, where §2.2 names the
 * event, one of the five: closing a ticket is a status change and a close, and
 * a reader of the thread wants the second word. A continuation writes
 * `ticket.continued` on both tickets, because each is half of the answer to
 * "where did this conversation go?".
 */
/** The verbs M1-02, M1-03, M1-06 and M1-08 write. M1-07 to M1-11 add their own beside them. */
export type TicketActivityAction =
  | 'ticket.created'
  | 'ticket.updated'
  | 'ticket.status.changed'
  | 'ticket.replied'
  | 'ticket.note_added'
  | 'ticket.closed'
  | 'ticket.reopened'
  | 'ticket.continued'
  | 'ticket.deleted'
  | 'ticket.escalated'
  /** M1-06. Its own verb rather than `ticket.updated`, because the thread draws chips. */
  | 'ticket.tags.changed'
  /** M14-26. A rule chose the mailbox replies leave from; `from`/`to` carry `replyMailboxId`. The thread does not draw it. */
  | 'ticket.reply_mailbox.changed'
  /** M1-11. Beside `ticket.status.changed`, as `ticket.closed` is, so the log says why. */
  | 'ticket.marked_spam'
  | 'ticket.unmarked_spam'
  /** M1-13. A CC copied in or taken off; `from`/`to` name the contact id, never an address. */
  | 'ticket.participants.changed'
  /**
   * M1-09 (§2.4). Each is written on both tickets, as `ticket.continued` is:
   * `from.ticketId` is the secondary or the original, `to.ticketId` the
   * primary or the new ticket.
   */
  | 'ticket.merged'
  | 'ticket.unmerged'
  | 'ticket.split'
  /**
   * M3-02. A clock breached — `to.cause` is `timer` or `change` (§3.3) — and an
   * escalation step ran (`to.percent`). Both name the clock in `to.clock`.
   */
  | 'ticket.sla.breached'
  | 'ticket.sla.step'
  /**
   * M3-06. One entry for everything a macro changed, with `to.macroId` and
   * `to.macroName` saying which, and `to.messageId` the reply it ran with.
   */
  | 'ticket.macro_applied'
  /**
   * M5-08. The help center article a widget conversation or a web form ticket
   * was opened from ("Still need help?"): `to.articleId`, `to.title`,
   * `to.locale`. Written once, when the ticket is created.
   */
  | 'ticket.source_article'
  /** M7-05. An agent sent an article drafted from this ticket for approval: `to.proposalId`, `to.title`. */
  | 'ticket.article_proposed'
  /**
   * M14-02. A snooze was set or moved (`to.snoozedUntil`, `to.resumeStatusId`),
   * and it ended (`to.reason`: time, customer_reply, sla, status_changed,
   * manual; `from.snoozedUntil` is when it was due).
   */
  | 'ticket.snoozed'
  /** M21-06. Marked private to the requester in the customer portal, or shared with their company again: `from.private`, `to.private`. */
  | 'ticket.portal_private.changed'
  | 'ticket.woke';

/**
 * The actor behind a change, in the three words the activity log records.
 *
 * `via` is *how* the change was made, not who made it: the same person is `ui`
 * through the admin and `api` through a key. M3-03's rules pass `rule` with an
 * actor id of `rule:<id>`, and M7's AI passes `ai`; deriving the rest from the
 * principal keeps the two from drifting, because nothing else in a request
 * knows the difference.
 */
export interface ActivityActor {
  readonly actorType: 'staff' | 'visitor' | 'apikey' | 'system' | 'customer';
  readonly actorId: string;
  readonly via: ActivityVia;
}

export const activityActorFor = (
  principal: Principal,
  via?: Extract<ActivityVia, 'bulk' | 'bulk_undo'>,
): ActivityActor => {
  switch (principal.type) {
    case 'staff':
      return { actorType: 'staff', actorId: principal.id, via: via ?? 'ui' };
    case 'apikey':
      return { actorType: 'apikey', actorId: principal.id, via: 'api' };
    case 'visitor':
      return { actorType: 'visitor', actorId: principal.id, via: 'ui' };
    case 'system':
      return { actorType: 'system', actorId: principal.jobId, via: 'system' };
    case 'customer':
      // A customer acts only through the portal (M21-04): the actor is the contact,
      // and the row says it was the portal, so an agent reads "from the portal".
      return { actorType: 'customer', actorId: principal.id, via: 'portal' };
  }
};

export interface TicketActivityInput {
  readonly brandId: string;
  readonly ticketId: string;
  /** The ticket's department, as the caller read it. The trigger confirms it. */
  readonly departmentId: string;
  readonly actor: ActivityActor;
  readonly action: TicketActivityAction;
  /** What moved, as `{ field: value }` on each side. Absent for a creation. */
  readonly from?: Record<string, unknown>;
  readonly to?: Record<string, unknown>;
}

export const writeTicketActivity = async (
  tx: DbTransaction,
  { brandId, ticketId, departmentId, actor, action, from, to }: TicketActivityInput,
): Promise<void> => {
  await tx.insert(ticketActivity).values({
    brandId,
    ticketId,
    departmentId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action,
    from: from ?? null,
    to: to ?? null,
    via: actor.via,
  });
  if (
    action === 'ticket.status.changed' &&
    typeof from?.statusId === 'string' &&
    typeof to?.statusId === 'string' &&
    from.statusId !== to.statusId
  ) {
    await enqueueWebhookEvent(tx, brandId, 'ticket.status_changed', {
      ticketId,
      departmentId,
      previousStatusId: String(from?.statusId),
      statusId: String(to?.statusId),
    });
  }
  // Merge activity is written on both tickets; publish once for the secondary.
  if (action === 'ticket.merged' && from?.ticketId === ticketId) {
    await enqueueWebhookEvent(tx, brandId, 'ticket.merged', {
      ticketId,
      departmentId: String(to?.departmentId),
      mergedIntoId: String(to?.ticketId),
      previousDepartmentId: departmentId,
    });
  }
};
