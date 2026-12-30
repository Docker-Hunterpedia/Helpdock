import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from '../uuid.js';
import { accounts } from './accounts.js';
import { brands } from './brands.js';
import { contacts } from './contacts.js';
import { departments } from './departments.js';
import { importSourceEnum, ticketChannelEnum, ticketPriorityEnum } from './enums.js';
import { mailboxes } from './mailboxes.js';
import { slaPolicies } from './sla-policies.js';
import { ticketStatuses } from './ticket-statuses.js';
import { tsvector } from './tsvector.js';
import { users } from './users.js';
import { widgetVisitors } from './widget-visitors.js';

/**
 * The ticket (ARCHITECTURE §5, REQUIREMENTS §4.1). **Department-scoped**: the
 * row-level security policies add `department_id` to the brand predicate, which
 * is what makes "an Agent in another department cannot see this ticket" a
 * property of the database rather than of a query somebody remembered to write
 * (DOMAIN-RULES §1.3 layer 3).
 *
 * `department_id` is therefore not null. A ticket with no department would be
 * invisible to everyone, including the person who filed it.
 *
 * `team_id` points at a table that does not exist yet and so carries no foreign
 * key: M1-01 creates `teams`, and until it does the api refuses to set one. The
 * column is written down here rather than added later because the ticket is
 * what the rest of M1 hangs off, and a column added in a second migration is a
 * column every row already written has to be backfilled for.
 *
 * `sla_policy_id` arrived with M3-02's clocks: the policy the ticket's
 * current clocks run under, written by the SLA engine and nothing else. The
 * two `*_due_at` columns and `sla_breached` are the engine's summary of those
 * clocks, kept here because they are what a list and a view filter on.
 */
export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    /**
     * From the brand's own sequence. Per brand, and deliberately *not* dense:
     * `nextval` is non-transactional, so a rolled-back creation burns a number
     * (see `ticket-numbers.ts`).
     */
    number: bigint('number', { mode: 'number' }).notNull(),
    /**
     * The brand's prefix as it was when the ticket was created. Copied rather
     * than joined because `HD-1042` is printed in emails that outlive a rename:
     * a brand that changes its prefix must not change what an old ticket was
     * called in a message already sent (DOMAIN-RULES §11 keeps prefixes
     * reserved for the same reason).
     */
    prefix: text('prefix').notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true }),
    importSource: importSourceEnum('import_source'),
    importSlaStartedAt: timestamp('import_sla_started_at', { withTimezone: true }),
    subject: text('subject').notNull(),
    statusId: uuid('status_id')
      .notNull()
      .references(() => ticketStatuses.id, { onDelete: 'restrict' }),
    priority: ticketPriorityEnum('priority').notNull().default('medium'),
    channel: ticketChannelEnum('channel').notNull(),
    /** M1-01 `teams`. No foreign key until that table exists. */
    teamId: uuid('team_id'),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * Who the ticket is for. Nullable, because a ticket typed into the admin
     * may have nobody attached yet and M1-13's identity rules are what attach
     * one later. `set null` rather than `cascade`: erasing a contact
     * (DOMAIN-RULES §11) must not take their tickets with them, because the
     * work and the SLA history outlive the person's record.
     */
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    /**
     * M4-02. The widget visitor whose conversation this is (DOMAIN-RULES
     * §4.1): "a visitor may read and write only conversations created with
     * their `visitor_id`". Null for every other channel. `set null`, because
     * retention may forget a visitor long before the ticket goes.
     */
    visitorId: uuid('visitor_id').references((): AnyPgColumn => widgetVisitors.id, {
      onDelete: 'set null',
    }),
    /**
     * M4-04. The `clientId` the widget chose when it opened this conversation,
     * which may be before the visitor's first message. A retried start with
     * the same id answers this ticket instead of opening a second one.
     */
    visitorClientId: uuid('visitor_client_id'),
    /**
     * M24-14 (DOMAIN-RULES §4.1). The `contact_identities.id` of the customer
     * who first wrote in this chat signed in; only they may read it from the
     * widget. No foreign key on purpose: a removed identity must keep the chat
     * hidden, not open it.
     */
    signedIdentityId: uuid('signed_identity_id'),
    /** The closed ticket this one continues, set by the reopen policy (§2.3). */
    parentId: uuid('parent_id').references((): AnyPgColumn => tickets.id, {
      onDelete: 'set null',
    }),
    /** Set on the *secondary* of a merge; the primary is untouched (§2.4). */
    mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => tickets.id, {
      onDelete: 'set null',
    }),
    splitFromId: uuid('split_from_id').references((): AnyPgColumn => tickets.id, {
      onDelete: 'set null',
    }),
    /**
     * M1-09. When this ticket was merged into `merged_into_id`, and so when its
     * SLA clocks stopped (DOMAIN-RULES §2.4). It is also what the 24-hour
     * unmerge window is measured from. Null whenever the ticket is not merged.
     */
    mergedAt: timestamp('merged_at', { withTimezone: true, precision: 3 }),
    /** Who merged it, for the "merged by Lina" banner. Null for a non-staff actor. */
    mergedById: uuid('merged_by_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The status and the department the secondary was in before the merge,
     * which is what an unmerge restores (§2.4). The department is kept because
     * a merge moves the secondary into the primary's department: that is what
     * makes "access follows the primary" true of its messages and attachments
     * without a second authorisation path.
     */
    preMergeStatusId: uuid('pre_merge_status_id').references(() => ticketStatuses.id, {
      onDelete: 'set null',
    }),
    preMergeDepartmentId: uuid('pre_merge_department_id').references(() => departments.id, {
      onDelete: 'set null',
    }),
    /**
     * The system message on the primary that announced the merge, so the
     * primary's thread can draw the merged block in its place. No foreign key:
     * `ticket_messages` already references `tickets`, and a key back would make
     * the two tables impossible to purge in either order (DOMAIN-RULES §11).
     */
    mergeMessageId: uuid('merge_message_id'),
    /**
     * Every millisecond this ticket has spent merged and then been unmerged.
     * "Clocks resume with the time paused during the merge excluded" (§2.4):
     * M3-02's clocks add it to their paused total, and reports read it for the
     * same reason.
     */
    mergedMs: bigint('merged_ms', { mode: 'number' }).notNull().default(0),
    /**
     * M14-26. The mailbox later public replies on email are sent from, set by a
     * rule's "set reply address" action. Null: the department's sender, as before.
     * `set null` so deleting a mailbox sends replies from the department again.
     */
    replyMailboxId: uuid('reply_mailbox_id').references((): AnyPgColumn => mailboxes.id, {
      onDelete: 'set null',
    }),
    /**
     * M14-26. Where the ticket arrived, copied once from the M14-08 arrival
     * record at email intake: the mailbox and the address the customer wrote to
     * (lower-cased). Kept on the ticket so the list filters on an indexed,
     * brand-scoped column instead of scanning activity JSON per query, and so
     * the fact stays stable whatever happens to the activity log. Null for any
     * ticket that did not arrive at a mailbox; `set null` on mailbox deletion.
     */
    arrivalMailboxId: uuid('arrival_mailbox_id').references((): AnyPgColumn => mailboxes.id, {
      onDelete: 'set null',
    }),
    arrivalToAddress: text('arrival_to_address'),
    /** M3-02. Null while no policy applies; `set null` so deleting a policy keeps the history. */
    slaPolicyId: uuid('sla_policy_id').references((): AnyPgColumn => slaPolicies.id, {
      onDelete: 'set null',
    }),
    /**
     * M3-02. Which cycle of clocks is current: 0 until the first reopen, one
     * more for each (DOMAIN-RULES §3.5). On the ticket rather than read off
     * the clocks, because a reopen under no policy starts no clock and must
     * still make the next one a next-response clock.
     */
    slaCycle: integer('sla_cycle').notNull().default(0),
    /** Filled by the SLA engine in M3-02: the due time of the response clock while it runs. */
    firstResponseDueAt: timestamp('first_response_due_at', { withTimezone: true }),
    resolutionDueAt: timestamp('resolution_due_at', { withTimezone: true }),
    /** M14-07: summary due columns exclude paused, satisfied and stopped clocks. */
    slaNextDueAt: timestamp('sla_next_due_at', {
      withTimezone: true,
      precision: 3,
    }).generatedAlwaysAs(sql`least(first_response_due_at, resolution_due_at)`),
    slaBreached: boolean('sla_breached').notNull().default(false),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /**
     * M3-04. When the ticket entered the status it is in: what "time in status"
     * is measured from, for time-based rules such as "Awaiting customer for more
     * than 3 days". Kept by the `tickets_status_changed_at` trigger on every
     * change of `status_id`, so no code path can forget it.
     */
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * M14-02. A ticket is in the Snoozed status exactly when `snoozed_until` is
     * set (DOMAIN-RULES §2.1). The status before the snooze is remembered in
     * `snooze_resume_status_id` (null once that status was deleted), and
     * `snooze_version` is bumped by the `tickets_snooze_guard` trigger on every
     * change of `snoozed_until`, so a delayed wake job keyed on the version can
     * tell it was superseded. A status change to anything but Snoozed clears the
     * three snooze columns in the same trigger, whichever code path wrote it.
     */
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true, precision: 3 }),
    snoozedBy: uuid('snoozed_by').references(() => users.id, { onDelete: 'set null' }),
    snoozeResumeStatusId: uuid('snooze_resume_status_id').references(() => ticketStatuses.id, {
      onDelete: 'set null',
    }),
    snoozeVersion: integer('snooze_version').notNull().default(0),
    /**
     * Soft deletion by an Admin (DOMAIN-RULES §2.2): the row stays, every view
     * stops showing it, and M1-14's retention job is what finally removes it.
     *
     * It is a column rather than a status because a deleted ticket has to keep
     * the status it was in — restoring one, and reporting on what was deleted,
     * both need it — and because "deleted" is not one of the four system states
     * the SLA maths and the reports are written against.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Custom field values, keyed by `custom_field_defs.key` (M1-06). */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /**
     * Full-text search over the subject. Generated, so it can never disagree
     * with the column it is derived from — there is no update path to forget.
     *
     * `english` for every brand for now. Per-locale configuration (a brand's
     * `default_locale` choosing `arabic`) is M5, which is where the help center
     * makes the same choice for article bodies; a generated column cannot read
     * another table, so getting there means a trigger or a column that carries
     * the configuration name.
     */
    search: tsvector('search').generatedAlwaysAs(
      (): SQL => sql`to_tsvector('english', coalesce(${tickets.subject}, ''))`,
    ),
    /**
     * M21-01, ADR 0060: the requester's account **now**, kept by the
     * `tickets_portal_scope` and `contacts_portal_account` triggers so the
     * customer policy needs no join. Never written by a caller. `set null` when
     * the account is deleted.
     */
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    /** M21-01: staff hid this ticket from the company view; only its requester and CCs see it. */
    portalPrivate: boolean('portal_private').notNull().default(false),
    /**
     * M21-01. Whether the portal may show this ticket at all: not deleted, not
     * merged away and not Spam. Trigger-kept (`tickets_portal_scope`); false
     * until the trigger has run, so a row the trigger missed is hidden.
     */
    portalEligible: boolean('portal_eligible').notNull().default(false),
    /**
     * M21-01. The contacts that are on this ticket as far as the portal is
     * concerned: the requester, and every CC whose address is a verified email
     * identity of that CC's contact. Empty while the ticket is not eligible.
     * Trigger-kept from `tickets`, `ticket_participants` and `contact_identities`,
     * so the customer policy tests membership with no join (DOMAIN-RULES §1.3).
     */
    portalContactIds: uuid('portal_contact_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /**
     * M7-06, DOMAIN-RULES §9: the assistant is paused on this conversation.
     * Set when the model hands off, the customer asks for a person, or a
     * staff member replies or takes the ticket; every auto-reply job reads it
     * immediately before it sends and aborts while it is set. Cleared only by
     * "Return to assistant". `ai_paused_until` null with `ai_paused_at` set is
     * "for the rest of the conversation", which is every pause v1 makes.
     */
    aiPausedAt: timestamp('ai_paused_at', { withTimezone: true }),
    aiPausedUntil: timestamp('ai_paused_until', { withTimezone: true }),
    aiPauseReason: text('ai_pause_reason'),
    /**
     * M7-06, DOMAIN-RULES §15's AI deflection: the first time auto-reply
     * considered the conversation (eligible), the first answer it sent, and
     * the first handoff of any kind. Never cleared, so a "Return to assistant"
     * does not turn a handed-off conversation back into a deflected one.
     */
    aiEligibleAt: timestamp('ai_eligible_at', { withTimezone: true }),
    aiAnsweredAt: timestamp('ai_answered_at', { withTimezone: true }),
    aiHandedOffAt: timestamp('ai_handed_off_at', { withTimezone: true }),
    /**
     * Millisecond precision, unlike every other timestamp in the schema, and
     * the same for `updated_at`. Both are **cursor** columns: the ticket list
     * pages by keyset, and the cursor carries the value as an ISO-8601 string,
     * which JavaScript's `Date` — what the driver hands back — cannot hold
     * beyond milliseconds. A `timestamptz` with the default microsecond
     * precision would therefore be compared against a *truncated* copy of
     * itself: ascending, the boundary row satisfies `>` again and the client
     * pages forever; descending, any row inside the sub-millisecond window is
     * silently skipped. Storing what the cursor can carry removes the
     * mismatch rather than papering over it.
     */
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // Numbers are per brand, and the unique index is also what catches a
    // duplicate if two requests ever read the same value from the sequence.
    unique('tickets_brand_number_key').on(table.brandId, table.number),
    index('tickets_import_sla_pending_idx')
      .on(table.brandId, table.importSource, table.id)
      .where(
        sql`${table.importedAt} IS NOT NULL AND ${table.importSlaStartedAt} IS NULL AND ${table.deletedAt} IS NULL AND ${table.mergedIntoId} IS NULL`,
      ),
    // M4-02: a visitor's conversation list, and the ownership check on each.
    index('tickets_visitor_idx').on(table.visitorId).where(sql`${table.visitorId} is not null`),
    // M4-04: one conversation per started `clientId` and visitor.
    uniqueIndex('tickets_visitor_client_key')
      .on(table.visitorId, table.visitorClientId)
      .where(sql`${table.visitorClientId} is not null`),
    // The ticket list's index set (PRD M1-15, REQUIREMENTS §5.2). Which query
    // each one serves, and the plan that proves it, is in docs/guides/tickets.md
    // under "Performance".
    //
    index('tickets_brand_sla_due_idx').on(table.brandId, table.slaNextDueAt, table.id),
    // The list's own ordering: `(updated_at, id)` is the keyset, so with the
    // brand fixed the default list — and every view that filters rather than
    // narrows — is an index scan that stops after one page.
    index('tickets_brand_updated_idx').on(table.brandId, table.updatedAt, table.id),
    // "My open": one person's tickets, already in list order.
    index('tickets_brand_assignee_updated_idx').on(
      table.brandId,
      table.assigneeId,
      table.updatedAt,
      table.id,
    ),
    // The department and status filters of the filter popover. `id` last, so
    // one department in one status is also already in keyset order.
    index('tickets_brand_department_status_updated_idx').on(
      table.brandId,
      table.departmentId,
      table.statusId,
      table.updatedAt,
      table.id,
    ),
    // M1-05: a view that narrows by state across departments — Escalated, and
    // Overdue's live states — and its sidebar count. Without it both read every
    // ticket of the brand to find the few in one status; with it, one status
    // is a range scan, and a single status is already in keyset order.
    index('tickets_brand_status_updated_idx').on(
      table.brandId,
      table.statusId,
      table.updatedAt,
      table.id,
    ),
    // The nightly retention pass's read (M1-14, DOMAIN-RULES §11): "closed more
    // than N days ago", oldest first, in bounded batches. Partial, because an
    // open ticket is never a candidate and most of a busy brand's rows are open.
    index('tickets_brand_closed_at_idx')
      .on(table.brandId, table.closedAt)
      .where(sql`${table.closedAt} is not null`),
    // M1-09: "which tickets are merged into this one", read on every open of a
    // primary, and "which were split from it".
    index('tickets_merged_into_idx')
      .on(table.mergedIntoId)
      .where(sql`${table.mergedIntoId} is not null`),
    index('tickets_split_from_idx')
      .on(table.splitFromId)
      .where(sql`${table.splitFromId} is not null`),
    // M1-15 part 2: "the tickets of these contacts", which is how the list's
    // search finds a ticket by its contact's name without reading every
    // ticket, and what the contact screen's counts read.
    index('tickets_brand_contact_idx').on(table.brandId, table.contactId),
    index('tickets_search_idx').using('gin', table.search),
    // M7-06: Reports' AI deflection reads the conversations auto-reply considered.
    index('tickets_brand_ai_eligible_idx')
      .on(table.brandId, table.aiEligibleAt)
      .where(sql`${table.aiEligibleAt} is not null`),
    // M14-02: the wake timer's rebuild reads the snoozes that are due.
    index('tickets_brand_snoozed_until_idx')
      .on(table.brandId, table.snoozedUntil)
      .where(sql`${table.snoozedUntil} is not null`),
    // M14-02: no snooze detail without a snooze.
    check(
      'tickets_snooze_detail_requires_until',
      sql`${table.snoozedUntil} is not null or (${table.snoozedBy} is null and ${table.snoozeResumeStatusId} is null)`,
    ),
    // M21-01: the company view's read, and what the contact-move trigger scans.
    index('tickets_brand_account_idx')
      .on(table.brandId, table.accountId)
      .where(sql`${table.accountId} is not null`),
    // M21-01: "the tickets this contact is on", the portal's own-tickets read.
    index('tickets_portal_contacts_idx').using('gin', table.portalContactIds),
    // M3-04: a time-based rule's read, "in this status since before then".
    index('tickets_brand_status_changed_idx').on(
      table.brandId,
      table.statusId,
      table.statusChangedAt,
    ),
    // M14-26: the list's Mailbox and Written to filters.
    index('tickets_brand_arrival_mailbox_idx')
      .on(table.brandId, table.arrivalMailboxId)
      .where(sql`${table.arrivalMailboxId} is not null`),
    index('tickets_brand_arrival_to_idx')
      .on(table.brandId, sql`lower(${table.arrivalToAddress})`)
      .where(sql`${table.arrivalToAddress} is not null`),
  ],
);

export type Ticket = typeof tickets.$inferSelect;
export type NewTicket = typeof tickets.$inferInsert;
