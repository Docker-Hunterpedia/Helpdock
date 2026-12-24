import { SanitizeLimitError, sanitizeMessageBody } from '@helpdock/channels';
import type {
  DbTransaction,
  NewTicket,
  Ticket as TicketRow,
  TicketStatus as TicketStatusRow,
  TicketTemplate as TicketTemplateRow,
} from '@helpdock/db';
import type {
  ActivityVia,
  MessageCreateRequest,
  MessagePageQuery,
  Ticket,
  TicketActivityList,
  TicketActivityQuery,
  TicketCreateRequest,
  TicketDetail,
  TicketList,
  TicketListQuery,
  TicketMailboxList,
  TicketMessage,
  TicketMessagePage,
  TicketPriority,
  TicketStatusList,
  TicketUpdateRequest,
} from '@helpdock/schemas';
import { TICKET_PAGE_SIZE_DEFAULT } from '@helpdock/schemas';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { pauseAi } from '../ai/auto-reply/ai-pause.js';
import type { AssignmentRepository } from '../assignment/assignment.repository.js';
import { requestAutoAssign } from '../assignment/assignment-events.js';
import {
  assigneeRefusal,
  routesAutomatically,
  worksDepartment,
} from '../assignment/ticket-assignment.js';
import type { Principal } from '../auth/principal.js';
import { TicketingFailure } from '../brands/ticketing-failure.js';
import { getTx } from '../context/request-context.js';
import type { CsatService } from '../csat/csat.service.js';
import { readContentPolicy } from '../media/content-policy.js';
import { AttachmentLinkError, linkAttachmentsToMessage } from '../media/link.js';
import type { MediaRepository } from '../media/media.repository.js';
import { uploaderFor } from '../media/uploader.js';
import { readTicketPortalView } from '../portal-admin/ticket-portal-view.js';
import type { SlaService } from '../sla/sla.service.js';
// M1-06 lives in `ticketing/`; these five are what a ticket needs of it.
import {
  lockCustomValues,
  mergeCustomValues,
  parseCustomValues,
} from '../ticketing/custom-values.js';
import type { TagsService } from '../ticketing/tags.service.js';
import { paragraphsFrom } from '../ticketing/template-render.js';
import type { TemplatesService } from '../ticketing/templates.service.js';
import { replaceTicketTags, tagsOfTicket, tagsOfTickets } from '../ticketing/ticket-tags.js';
import { enqueueWebhookEvent } from '../webhooks/enqueue-webhook-event.js';
import { missingRequiredToCloseKeys, refuseCloseForMissingFields } from './close-requirements.js';
import { InvalidCursorError } from './cursor.js';
import { importedTicketSources, ticketWithSource } from './imported-ticket-sources.js';
import type { TicketLifecycleRepository } from './lifecycle/lifecycle.repository.js';
import {
  escalateIntoUnseenDepartment,
  type LifecycleContext,
  type TicketLifecycleService,
} from './lifecycle/lifecycle.service.js';
import { TicketLifecycleFailure } from './lifecycle/lifecycle-failure.js';
import { readMergeView } from './merge/merge-view.js';
import { ReplyDeliveryHook } from './reply-delivery.hook.js';
import { ReplyTargetFailure } from './reply-target-failure.js';
import { arrivalOf, requestArrival, WIDGET_ENTRY } from './routing/arrival.js';
import { planSnooze, recordSnooze } from './snooze/snooze-plan.js';
import {
  isSnoozedStatus,
  WAKE_VALUES,
  wakeStatusFor,
  writeWokeActivity,
} from './snooze/snooze-wake.js';
import { applyStatusChange, type StatusChangeResult, UnknownStatusError } from './status-change.js';
import { activityActorFor, writeTicketActivity } from './ticket-activity.js';
import {
  enqueueTicketAssigned,
  enqueueTicketEvent,
  TICKET_EVENTS,
  type TicketChange,
  type TicketEvent,
} from './ticket-events.js';
import { cursorAfter, sortValueOf } from './ticket-query.js';
import {
  ticketAssigneeOf,
  ticketContactOf,
  toTicket,
  toTicketActivity,
  toTicketMessage,
  toTicketStatus,
} from './ticket-view.js';
import type { TicketReader, TicketRepository } from './tickets.repository.js';
import type { TimeEntriesService } from './time/time-entries.service.js';

/**
 * M1-02 and M1-03: the ticket, its thread and its activity log.
 *
 * Three rules run through every method here.
 *
 * **Isolation is the database's.** No query filters by brand or department;
 * the request's transaction carries the scope and the policies apply it
 * (DOMAIN-RULES §1.3). A ticket in another department is `undefined` from a
 * read and a 404 from a handler, and "not found" and "not yours" are
 * deliberately the same answer — distinguishing them would confirm that
 * another department's ticket exists.
 *
 * **Every mutation leaves two rows behind.** One in `ticket_activity`, because
 * §4.1 asks for every state change with who and how; one in `outbox`, in the
 * same transaction, because §6 forbids a side effect that can drift from the
 * change that caused it. Neither is optional and neither is written outside a
 * transaction that also wrote the change.
 *
 * **Bodies are sanitised on the way in.** `body_html` is stored sanitised, so
 * a renderer that forgets is a renderer that cannot do damage
 * (REQUIREMENTS §5.1).
 */

/**
 * Where an update records what moved instead of writing its own activity rows
 * (M3-06): a macro applies several changes and the thread shows them as one
 * entry, "via macro Refund issued". The lifecycle's own rows — a close, a
 * reopen — are still written, because they are transitions and not edits.
 */
export interface ActivityBundle {
  readonly from: Record<string, unknown>;
  readonly to: Record<string, unknown>;
}

/**
 * What a caller other than the `PATCH` route may say about an update (M14-03):
 * a bulk edit is the same update, recorded `via` bulk, with the operation its
 * notifications fold under.
 */
export interface UpdateOptions {
  readonly bundle?: ActivityBundle;
  readonly via?: Extract<ActivityVia, 'bulk' | 'bulk_undo'>;
  readonly bulkOperationId?: string;
  /** An Undo that closes a ticket again keeps the time it was first closed (M14-03). */
  readonly closedAt?: Date | null;
}

/** First activity page; older history uses a scoped UUID anchor without losing timestamp precision. */
const ACTIVITY_PAGE = 100;

/** What a creation writes, once the request and its template have both spoken. */
interface FilledTicket {
  readonly subject: string;
  readonly bodyHtml: string;
  readonly priority: TicketPriority;
  /** `undefined` when the request and the template both said nothing. */
  readonly custom: Record<string, unknown> | undefined;
  readonly tagIds: readonly string[];
}

/** What a `snoozedUntil` in a `PATCH` turned into, before it is written (M14-02). */
interface PlannedSnooze {
  readonly kind: 'snooze' | 'wake';
  /** The snooze columns, written beside the rest of the `PATCH`. */
  readonly values: Partial<NewTicket>;
  readonly statusResult: StatusChangeResult;
}

@Injectable()
export class TicketsService {
  readonly #tickets: TicketRepository;
  readonly #lifecycle: TicketLifecycleService;
  readonly #lifecycleReads: TicketLifecycleRepository;
  readonly #attachments: MediaRepository;
  /** M1-06: applies a template on creation, and answers "is this a real tag?". */
  readonly #templates: TemplatesService;
  readonly #tags: TagsService;
  /** M1-07: who may hold a ticket, and whether a department hands them out itself. */
  readonly #assignment: AssignmentRepository;
  /** M1-12: the survey summary on a ticket read, and the per-reply timer. */
  readonly #csat: CsatService;
  readonly #timeEntries: TimeEntriesService;
  /** M2-05: carries a public reply to the customer on the ticket's channel. */
  readonly #replyDelivery: ReplyDeliveryHook;
  /** M3-02: the SLA card on a ticket read and the SlaTimer on every list row. */
  readonly #sla: SlaService;

  constructor(
    tickets: TicketRepository,
    lifecycle: TicketLifecycleService,
    lifecycleReads: TicketLifecycleRepository,
    attachments: MediaRepository,
    templates: TemplatesService,
    tags: TagsService,
    assignment: AssignmentRepository,
    csat: CsatService,
    timeEntries: TimeEntriesService,
    sla: SlaService,
    replyDelivery: ReplyDeliveryHook = new ReplyDeliveryHook(),
  ) {
    this.#replyDelivery = replyDelivery;
    this.#tickets = tickets;
    this.#lifecycle = lifecycle;
    this.#lifecycleReads = lifecycleReads;
    this.#attachments = attachments;
    this.#templates = templates;
    this.#tags = tags;
    this.#assignment = assignment;
    this.#csat = csat;
    this.#timeEntries = timeEntries;
    this.#sla = sla;
  }

  // -------------------------------------------------------------------- reads

  async mailboxes(): Promise<TicketMailboxList> {
    return { mailboxes: await this.#tickets.listMailboxes(getTx()) };
  }

  async statuses(): Promise<TicketStatusList> {
    const rows = await this.#tickets.listStatuses(getTx());

    return { statuses: rows.map(toTicketStatus) };
  }

  /**
   * One page of the list. `withContacts` is whether the caller holds
   * `contact:read`: every staff role does, but an api key is scoped
   * permission by permission (M8-01), and one that may read tickets and not
   * contacts gets rows without the name rather than a name it was not given.
   */
  async list(
    reader: TicketReader,
    query: TicketListQuery,
    { withContacts }: { readonly withContacts: boolean },
  ): Promise<TicketList> {
    const tx = getTx();
    const { rows, search, named } = await this.#read(() =>
      this.#tickets.listTickets(tx, reader, query),
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const imported = await importedTicketSources(
      tx,
      page.filter(({ ticket }) => ticket.importSource !== null).map(({ ticket }) => ticket.id),
    );
    // M1-06: one read of `ticket_tags` for the whole page rather than one per
    // row, which is how a list of fifty becomes fifty-one round trips. M1-15
    // does the same for the contact's name.
    const tags = await tagsOfTickets(
      tx,
      page.map(({ ticket }) => ticket.id),
    );
    const contactNames = withContacts
      ? await this.#tickets.contactNames(
          tx,
          page.flatMap(({ ticket }) => (ticket.contactId === null ? [] : [ticket.contactId])),
        )
      : undefined;
    const assigneeNames = await this.#tickets.assigneeNames(
      tx,
      reader.brandId,
      page.flatMap(({ ticket }) => (ticket.assigneeId === null ? [] : [ticket.assigneeId])),
    );
    // M3-02: one read of the clocks for the whole page, for the same reason.
    const sla = await this.#sla.summaries(
      tx,
      reader.brandId,
      page.map(({ ticket }) => ticket),
      new Date(),
    );

    return {
      tickets: page.map(({ ticket, status }) =>
        toTicket(
          ticket,
          status,
          tags.get(ticket.id) ?? [],
          contactNames === undefined ? undefined : ticketContactOf(ticket.contactId, contactNames),
          sla.get(ticket.id) ?? null,
          imported.get(ticket.id) ?? null,
          ticketAssigneeOf(ticket.assigneeId, assigneeNames),
        ),
      ),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? cursorAfter(
              { id: last.ticket.id, sortValue: sortValueOf(last.ticket, query.sort) },
              query.sort,
              query.direction,
              // The page's last row is one of the named tickets when they fill it.
              { search, named: named >= query.limit },
            )
          : null,
    };
  }

  /** The ticket and the start of its thread. `withContacts` is as for {@link list}. */
  async find(
    ticketId: string,
    { withContacts }: { readonly withContacts: boolean },
  ): Promise<TicketDetail> {
    const tx = getTx();
    const found = await this.#require(tx, ticketId);
    const { contactId } = found.ticket;
    const contact = withContacts
      ? ticketContactOf(
          contactId,
          await this.#tickets.contactNames(tx, contactId === null ? [] : [contactId]),
        )
      : undefined;
    const assignee = ticketAssigneeOf(
      found.ticket.assigneeId,
      await this.#tickets.assigneeNames(
        tx,
        found.ticket.brandId,
        found.ticket.assigneeId === null ? [] : [found.ticket.assigneeId],
      ),
    );

    const now = new Date();
    const sla = await this.#sla.view(tx, found.ticket.brandId, found.ticket, now);
    const summary = (await this.#sla.summaries(tx, found.ticket.brandId, [found.ticket], now)).get(
      ticketId,
    );
    const activity = await this.#activityPage(tx, ticketId, { limit: ACTIVITY_PAGE });

    return {
      ticket: toTicket(
        found.ticket,
        found.status,
        await tagsOfTicket(tx, ticketId),
        contact,
        summary ?? null,
        found.ticket.importSource
          ? ((await importedTicketSources(tx, [ticketId])).get(ticketId) ?? null)
          : null,
        assignee,
      ),
      // `#messagePage` rather than `messages`, which would re-run the ticket
      // read this method has already done.
      messages: await this.#messagePage(tx, ticketId, {
        after: 0,
        limit: TICKET_PAGE_SIZE_DEFAULT,
      }),
      activity: activity.activity,
      activityNextBefore: activity.nextBefore,
      csat: await this.#csat.forTicket(tx, found.ticket.brandId, ticketId),
      sla,
      // M21-06: the private mark and who sees the ticket in the portal.
      portal: await readTicketPortalView(tx, found.ticket),
      // M1-09: what was merged into this ticket, where it was merged to, and
      // what a split joined to it (DOMAIN-RULES §2.4).
      ...(await readMergeView(tx, found.ticket, new Date(), this.#attachments)),
    };
  }

  /**
   * The catch-up read of DOMAIN-RULES §7. `nextAfter` is null on the last page,
   * which is how a client knows it has caught up rather than guessing from a
   * short page.
   */
  async messages(ticketId: string, query: MessagePageQuery): Promise<TicketMessagePage> {
    const tx = getTx();
    await this.#require(tx, ticketId);

    return this.#messagePage(tx, ticketId, query);
  }

  async activity(
    ticketId: string,
    query: TicketActivityQuery = { limit: ACTIVITY_PAGE },
  ): Promise<TicketActivityList> {
    const tx = getTx();
    await this.#require(tx, ticketId);

    return this.#activityPage(tx, ticketId, query);
  }

  // ------------------------------------------------------------------- writes

  /**
   * A ticket and its first message, in one transaction. A ticket with no
   * message is a row nobody can answer, so the two are never written apart.
   */
  async create(
    brandId: string,
    principal: Principal,
    input: TicketCreateRequest,
  ): Promise<TicketDetail> {
    const tx = getTx();
    const actor = activityActorFor(principal);

    // ---- M1-06 -------------------------------------------------------------
    // A template fills what the request left out, and the request wins wherever
    // both speak. The row is read before the checks below because the
    // department they are about to check may be the template's.
    const template =
      input.templateId === undefined ? undefined : await this.#templates.row(tx, input.templateId);
    const departmentId = input.departmentId ?? template?.departmentId ?? undefined;
    if (departmentId === undefined) {
      throw new BadRequestException('That template names no department, so the request has to');
    }
    // ------------------------------------------------------------------------

    await this.#requireDepartment(tx, departmentId);
    await this.#requireTeam(input.teamId);
    await this.#requireAssignee(tx, brandId, principal, input.assigneeId, departmentId);
    const status = await this.#requireDefaultStatus(tx);
    const prefix = await this.#requirePrefix(tx, brandId);
    const number = await this.#tickets.nextNumber(tx, brandId);

    // M1-06: what the request left out, filled by the template and validated
    // against the brand's own definitions.
    const filled = await this.#fill(tx, brandId, input, template, `${prefix}-${String(number)}`);

    const body = this.#body(filled.bodyHtml);
    const ticket = await this.#tickets.insertTicket(tx, {
      brandId,
      departmentId,
      number,
      prefix,
      subject: filled.subject,
      statusId: status.id,
      priority: filled.priority,
      channel: input.channel,
      ...(input.teamId === undefined ? {} : { teamId: input.teamId }),
      ...(input.assigneeId === undefined ? {} : { assigneeId: input.assigneeId }),
      ...(input.contactId === undefined ? {} : { contactId: input.contactId }),
      ...(filled.custom === undefined ? {} : { custom: filled.custom }),
    });

    // M1-06. After the insert, because the trigger that denormalises the
    // department reads the parent ticket.
    if (filled.tagIds.length > 0) {
      await replaceTicketTags(tx, {
        brandId,
        ticketId: ticket.id,
        departmentId: ticket.departmentId,
        tagIds: filled.tagIds,
      });
    }

    const message = await this.#tickets.insertMessage(tx, {
      brandId,
      ticketId: ticket.id,
      departmentId: ticket.departmentId,
      seq: 1,
      ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
      kind: 'public',
      authorType: authorTypeFor(principal),
      authorId: actor.actorId,
      bodyHtml: body.html,
      bodyText: body.text,
      channel: input.channel,
    });

    await writeTicketActivity(tx, {
      brandId,
      ticketId: ticket.id,
      departmentId: ticket.departmentId,
      actor,
      action: 'ticket.created',
      to: {
        subject: ticket.subject,
        statusId: status.id,
        priority: ticket.priority,
        // M1-06. Absent rather than empty when there is nothing to say, so the
        // thread does not render "tags: none" on every ticket ever filed.
        ...(filled.tagIds.length === 0 ? {} : { tagIds: filled.tagIds }),
        ...(input.templateId === undefined ? {} : { templateId: input.templateId }),
        ...arrivalOf(requestArrival(actor, ticket.departmentId)),
      },
    });

    // M3-02: the clocks start from the moment the ticket was filed (§3.1).
    await this.#lifecycle.onCreated({ tx, brandId, actor, now: ticket.createdAt }, ticket, status);
    const filed = (await this.#tickets.findTicket(tx, ticket.id))?.ticket ?? ticket;

    await enqueueTicketEvent(tx, brandId, TICKET_EVENTS.created, {
      ticketId: ticket.id,
      departmentId: ticket.departmentId,
    });
    if (ticket.assigneeId !== null) {
      await enqueueTicketAssigned(tx, brandId, {
        ticketId: ticket.id,
        departmentId: ticket.departmentId,
        assigneeId: ticket.assigneeId,
        assignedBy: 'person',
        actorId: staffActorId(principal),
      });
    }
    // M1-07. Through the outbox, so the rotation runs in the worker after this
    // commits and never inside somebody's request (DOMAIN-RULES §6).
    await this.#routeIfUnassigned(tx, brandId, ticket.id, ticket.departmentId, ticket.assigneeId);

    return {
      ticket: await ticketWithSource(tx, filed, status, await tagsOfTicket(tx, ticket.id)),
      messages: { messages: [toTicketMessage(message)], nextAfter: null },
      activity: (await this.#activityPage(tx, ticket.id, { limit: ACTIVITY_PAGE })).activity,
      activityNextBefore: null,
    };
  }

  /**
   * Moves whatever the body names. An empty body is refused rather than
   * answering 200 with nothing changed, because "it worked" and "there was
   * nothing to do" must not look the same to a caller retrying a failed write.
   */
  async update(
    brandId: string,
    principal: Principal,
    ticketId: string,
    input: TicketUpdateRequest,
    options: UpdateOptions = {},
  ): Promise<Ticket> {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('That request changes nothing');
    }

    const tx = getTx();
    const now = new Date();
    const actor = activityActorFor(principal, options.via);
    const { ticket, status } = await this.#require(tx, ticketId);
    const context: LifecycleContext = { tx, brandId, actor, now };

    const { values, from, to } = plainChanges(ticket, input);

    // M1-09: a merged ticket stays in its primary's department, which is what
    // lets everyone who reads the primary read its messages (§2.4). Moving it
    // alone would break that; unmerging it is how it leaves.
    if (ticket.mergedIntoId !== null && values.departmentId !== undefined) {
      throw new TicketLifecycleFailure('ticket-merged');
    }

    // ---- M1-06 -------------------------------------------------------------
    // A patch over the stored object, validated against the brand's ticket
    // definitions. `partial`, so a request that names two fields says nothing
    // about the other eight.
    if (input.custom !== undefined) {
      const patch = await parseCustomValues(tx, 'ticket', input.custom, { partial: true });
      const stored = await lockCustomValues(tx, 'ticket', ticketId);
      const merged = mergeCustomValues(stored, patch ?? {});
      values.custom = merged;
      from.custom = stored;
      to.custom = merged;
    }
    // ------------------------------------------------------------------------

    // `null` for a move the actor's own scope already covers, and the target
    // for an escalation — which is allowed, and is why this is not a refusal.
    const escalation =
      input.departmentId !== undefined && input.departmentId !== ticket.departmentId
        ? await this.#resolveDepartmentMove(tx, input.departmentId)
        : null;

    await this.#requireTeam(input.teamId ?? undefined);
    const targetDepartmentId = input.departmentId ?? ticket.departmentId;
    await this.#requireAssignee(
      tx,
      brandId,
      principal,
      input.assigneeId ?? undefined,
      targetDepartmentId,
    );
    // M1-07. A move the assignee cannot follow leaves the ticket unassigned
    // rather than held by somebody who can no longer open it (§1.2).
    if (
      input.assigneeId === undefined &&
      ticket.assigneeId !== null &&
      targetDepartmentId !== ticket.departmentId &&
      !(await worksDepartment(this.#assignment, tx, {
        brandId,
        userId: ticket.assigneeId,
        departmentId: targetDepartmentId,
      }))
    ) {
      values.assigneeId = null;
      from.assigneeId = ticket.assigneeId;
      to.assigneeId = null;
    }

    const statusResult =
      input.statusId === undefined
        ? undefined
        : await this.#changeStatus(tx, ticket, status, input.statusId, now);

    // ---- M14-17 ------------------------------------------------------------
    // A close by a person — staff or an API key (owner decision D-30) — is
    // refused while a required-to-close field is still empty, before anything
    // is written. The values judged are the ones this request would leave
    // behind, so a patch that fills the field and closes in one body goes
    // through. The bulk edit closes through this method, so its preview
    // reports the refusal per ticket with the same code.
    // Spam is a closed state too, but a mark as spam is not a resolution, so it
    // is never held back by a field about how the ticket was resolved.
    if (
      statusResult?.closing === true &&
      (await this.#tickets.findStatus(tx, statusResult.statusId))?.isSpam !== true
    ) {
      // `values.custom` is an entry of a `Record<string, unknown>`, so the
      // fallback reads as `{}` to the checker; both spellings are the same object.
      const custom =
        values.custom === undefined ? ticket.custom : (values.custom as Record<string, unknown>);
      await refuseCloseForMissingFields(tx, custom);
    }
    // ------------------------------------------------------------------------

    // ---- M14-02 ------------------------------------------------------------
    if (input.snoozedUntil !== undefined && input.statusId !== undefined) {
      throw new BadRequestException('Send snoozedUntil or statusId, not both');
    }
    const snooze =
      input.snoozedUntil === undefined
        ? undefined
        : await this.#planSnooze(tx, ticket, status, input.snoozedUntil, principal, now);
    // ------------------------------------------------------------------------

    const statusMove = snooze?.statusResult ?? statusResult;

    if (statusMove?.changed === true) {
      values.statusId = statusMove.statusId;
      values.closedAt =
        statusMove.closing && options.closedAt !== undefined
          ? options.closedAt
          : statusMove.closedAt;
    }
    Object.assign(values, snooze?.values);

    if (Object.keys(values).length === 0) {
      return ticketWithSource(tx, ticket, status, await tagsOfTicket(tx, ticketId));
    }

    /**
     * The whole mutation, as one function, because on an escalation every
     * statement in it has to run inside the same widened window: the `UPDATE`
     * itself, the trigger that follows the ticket's messages and activity into
     * the new department, and the activity rows whose own department the
     * trigger then overwrites with it.
     */
    const write = async (): Promise<{ ticket: TicketRow; status: TicketStatusRow }> => {
      const moved = await this.#tickets.updateTicket(tx, ticketId, values);
      /* c8 ignore next 3 -- the read above already proved the row is visible. */
      if (moved === undefined) {
        throw new NotFoundException('No such ticket');
      }

      if (options.bundle !== undefined) {
        // M3-06: a macro records its whole effect as one entry of its own.
        Object.assign(options.bundle.from, from);
        Object.assign(options.bundle.to, to);
        if (statusMove?.changed === true) {
          options.bundle.from.statusId = status.id;
          options.bundle.to.statusId = statusMove.statusId;
        }
      } else if (Object.keys(to).length > 0) {
        await writeTicketActivity(tx, {
          brandId,
          ticketId,
          departmentId: moved.departmentId,
          actor,
          action: 'ticket.updated',
          from,
          to,
        });
      }

      if (statusMove?.changed === true && options.bundle !== undefined) {
        await enqueueWebhookEvent(tx, brandId, 'ticket.status_changed', {
          ticketId,
          departmentId: moved.departmentId,
          previousStatusId: status.id,
          statusId: statusMove.statusId,
        });
      }
      if (statusMove?.changed === true && options.bundle === undefined) {
        await writeTicketActivity(tx, {
          brandId,
          ticketId,
          departmentId: moved.departmentId,
          actor,
          action: 'ticket.status.changed',
          from: { statusId: status.id },
          to: { statusId: statusMove.statusId },
        });
      }

      // Inside the window too. A close or a reopen writes another activity row,
      // and the `ticket_activity_department` trigger stamps it with the
      // ticket's department — by now the new one, which the actor's own scope
      // does not cover. Outside, the insert would be refused by the policy.
      const moveStatus =
        statusMove?.changed === true ? await this.#requireStatus(tx, moved.statusId) : status;
      await this.#afterStatusChange(context, moved, status, moveStatus, statusMove);
      await this.#recordSnooze(context, { before: ticket, after: moved, snooze, moveStatus });
      // M3-02, inside the window for the same reason: the clocks are the
      // ticket's children and follow it into the new department.
      await this.#lifecycle.onChanged(
        context,
        moved,
        moveStatus,
        moved.departmentId === ticket.departmentId ? undefined : ticket.departmentId,
      );

      return {
        ticket: (await this.#tickets.findTicket(tx, ticketId))?.ticket ?? moved,
        status: moveStatus,
      };
    };

    const { ticket: updated, status: nextStatus } =
      escalation === null
        ? await write()
        : await escalateIntoUnseenDepartment(tx, escalation, write);

    if (escalation !== null) {
      await this.#auditEscalation(context, ticket, escalation);
    }

    await enqueueTicketEvent(tx, brandId, ticketEventFor(statusMove, nextStatus), {
      ticketId,
      departmentId: updated.departmentId,
      changes: changesOf(to, statusMove),
      // On a move, whoever is watching the queue the ticket has just left is in
      // no other room this event reaches.
      ...(updated.departmentId === ticket.departmentId
        ? {}
        : { previousDepartmentId: ticket.departmentId }),
    });
    // M3-07. Only a change of hands: the same assignee saved again is no news.
    if (typeof to.assigneeId === 'string' && updated.assigneeId !== null) {
      await enqueueTicketAssigned(tx, brandId, {
        ticketId,
        departmentId: updated.departmentId,
        assigneeId: updated.assigneeId,
        assignedBy: 'person',
        actorId: staffActorId(principal),
        ...(options.bulkOperationId === undefined
          ? {}
          : { bulkOperationId: options.bulkOperationId }),
      });
      // M7-06, DOMAIN-RULES §9: a person has taken the conversation.
      if (principal.type === 'staff') {
        await pauseAi(tx, {
          brandId,
          ticketId,
          reason: 'staff_assigned',
          at: new Date(),
          actorId: principal.id,
        });
      }
    }
    // M1-07. A ticket arriving unassigned in a department that routes by itself
    // is routed; a manual unassignment in place is somebody's choice and is not.
    if (updated.departmentId !== ticket.departmentId) {
      await this.#routeIfUnassigned(
        tx,
        brandId,
        ticketId,
        updated.departmentId,
        updated.assigneeId,
      );
    }

    return ticketWithSource(tx, updated, nextStatus, await tagsOfTicket(tx, ticketId));
  }

  /**
   * DOMAIN-RULES §2.2 row 9: an Admin hides a ticket from every view. The row
   * stays until M1-14's retention purges it (§11).
   */
  async remove(brandId: string, principal: Principal, ticketId: string): Promise<void> {
    const tx = getTx();
    const { ticket, status } = await this.#require(tx, ticketId);

    await this.#lifecycle.softDelete(
      { tx, brandId, actor: activityActorFor(principal), now: new Date() },
      ticket,
      status,
    );
  }

  /**
   * A public reply or an internal note (M1-03).
   *
   * The order is deliberate. `nextSeq` takes a `FOR UPDATE` lock on the ticket
   * row first, so twenty simultaneous replies queue rather than race; the
   * `client_id` lookup happens *inside* that lock, so a retry that arrives
   * while the first attempt is still committing finds the row rather than
   * writing a second one (DOMAIN-RULES §7).
   */
  async addMessage(
    brandId: string,
    principal: Principal,
    ticketId: string,
    input: MessageCreateRequest,
  ): Promise<TicketMessage> {
    const tx = getTx();
    const now = new Date();
    const actor = activityActorFor(principal);
    const authorType = authorTypeFor(principal);
    const { ticket, status } = await this.#require(tx, ticketId);
    const context: LifecycleContext = { tx, brandId, actor, now };

    // M10-06. A channel that cannot carry this reply refuses it here, before
    // the lock below and before anything is written, so a refusal costs the
    // ticket nothing (Meta's reply window, DOMAIN-RULES §2.6). Notes stay.
    if (input.kind === 'public' && authorType === 'staff') {
      await this.#replyDelivery.assertCanDeliver(tx, { brandId, ticket, personAuthored: true });
    }

    // The lock comes first, on the ticket the reply was addressed to, so
    // concurrent replies queue however the lifecycle then moves them (§7).
    let seq = await this.#tickets.nextSeq(tx, ticketId);

    if (input.clientId !== undefined) {
      const existing = await this.#tickets.findMessageByClientId(tx, ticketId, input.clientId);
      if (existing !== undefined) {
        return toTicketMessage(existing);
      }

      // A reply to a closed ticket may have landed on a ticket that continues
      // it (§2.3). Without this, a retried send would create a second one.
      const continued = await this.#lifecycleReads.findContinuationMessage(
        tx,
        ticketId,
        input.clientId,
      );
      if (continued !== undefined) {
        return toTicketMessage(continued);
      }
    }

    // After the replay above, so a retry of a reply that was stored returns it even
    // when its target has been purged since (M14-31).
    const replyToMessageId = await this.#replyTarget(tx, ticketId, authorType, input);

    // DOMAIN-RULES §2.2 rows 1 and 5. It runs *before* the insert because on
    // the continuation branch the message belongs to a ticket that does not
    // exist yet, and it decides which ticket that is.
    const landing =
      input.kind === 'public' && authorType === 'contact'
        ? await this.#lifecycle.onCustomerReply(context, ticket, status, WIDGET_ENTRY)
        : { ticket, status, continued: false };

    if (landing.ticket.id !== ticketId) {
      seq = await this.#tickets.nextSeq(tx, landing.ticket.id);
    }

    const target = landing.ticket;
    const body = this.#body(input.bodyHtml);
    const message = await this.#tickets.insertMessage(tx, {
      brandId,
      ticketId: target.id,
      departmentId: target.departmentId,
      seq,
      ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
      kind: input.kind,
      authorType,
      authorId: actor.actorId,
      ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
      bodyHtml: body.html,
      bodyText: body.text,
      channel: target.channel,
    });

    // M1-10. Inside the same transaction as the insert, so a message never
    // commits without the files somebody believes they sent with it — and a
    // refusal rolls the message back rather than sending a shortened one.
    //
    // The two ticket ids are deliberately both passed. The uploads were made
    // against the ticket the caller addressed; the message may have landed on a
    // continuation of it (§2.3), and an attachment whose `ticket_id` disagreed
    // with its message's would be invisible to the very thread that renders it.
    const attachments = await this.#linkAttachments(tx, brandId, principal, {
      ticketId,
      landingTicketId: target.id,
      messageId: message.id,
      attachmentIds: input.attachmentIds ?? [],
    });

    // M1-12. The per-reply timer, in the transaction that wrote the reply so
    // the two commit or roll back together.
    if (input.timeSpentSeconds !== undefined) {
      await this.#timeEntries.logWithReply(tx, {
        brandId,
        principal,
        ticketId: target.id,
        departmentId: target.departmentId,
        messageId: message.id,
        seconds: input.timeSpentSeconds,
      });
    }

    const action = input.kind === 'note' ? 'ticket.note_added' : 'ticket.replied';

    await writeTicketActivity(tx, {
      brandId,
      ticketId: target.id,
      departmentId: target.departmentId,
      actor,
      action,
      to: { messageId: message.id, seq },
    });

    // The ticket has moved even though none of its own columns did: the list
    // orders by `updated_at`, and a reply that did not touch it would leave the
    // ticket at the bottom of the queue it just became urgent in.
    await this.#tickets.updateTicket(tx, target.id, {});

    // §2.2 row 2. After the reply, because the toggle is about what the reply
    // means and a status moved before the message existed would be a lie if the
    // insert then failed.
    if (input.kind === 'public' && authorType === 'staff') {
      // M3-02: the reply meets the response clock (§3.1) before the status
      // moves, so the clock ends at the reply rather than at a pause.
      await this.#lifecycle.onResponded(context, target, landing.status);
      await this.#lifecycle.onAgentPublicReply(context, target, landing.status);
      // M7-06, DOMAIN-RULES §9: once a person has answered, the assistant
      // does not answer this conversation again.
      await pauseAi(tx, {
        brandId,
        ticketId: target.id,
        reason: 'staff_reply',
        at: now,
        actorId: actor.actorId,
      });
      // M2-05. In this transaction, so the email is queued with the reply or
      // not at all.
      await this.#replyDelivery.onStaffPublicReply(tx, {
        brandId,
        ticket: target,
        messageId: message.id,
        emailFrom: input.emailFrom,
        personAuthored: true,
      });
    }

    await enqueueTicketEvent(
      tx,
      brandId,
      action === 'ticket.note_added' ? TICKET_EVENTS.noteAdded : TICKET_EVENTS.replied,
      {
        ticketId: target.id,
        departmentId: target.departmentId,
        messageId: message.id,
        seq,
        kind: message.kind,
      },
    );

    return toTicketMessage(message, attachments);
  }

  // ---------------------------------------------------------------- internals

  /**
   * M14-31. The customer email a public staff reply answers, when it names
   * one: a public, inbound, email message of this ticket. A message the caller
   * cannot read looks the same as one that is gone (the policies hide it), so
   * the answer never says which, and a reply is never sent against a quote it
   * could not have shown.
   */
  async #replyTarget(
    tx: DbTransaction,
    ticketId: string,
    authorType: ReturnType<typeof authorTypeFor>,
    input: MessageCreateRequest,
  ): Promise<string | undefined> {
    if (input.replyToMessageId === undefined) {
      return undefined;
    }
    if (input.kind !== 'public' || authorType !== 'staff') {
      throw new ReplyTargetFailure('not-allowed');
    }

    const target = await this.#tickets.findMessage(tx, input.replyToMessageId);
    if (target === undefined) {
      throw new ReplyTargetFailure('gone');
    }
    if (
      target.ticketId !== ticketId ||
      target.kind !== 'public' ||
      target.authorType !== 'contact' ||
      target.channel !== 'email'
    ) {
      throw new ReplyTargetFailure('not-a-customer-email');
    }
    // An erased person's email is not quoted: it reads as gone, as a purged one does.
    if (await this.#tickets.contactAnonymised(tx, target.authorId)) {
      throw new ReplyTargetFailure('gone');
    }

    return target.id;
  }

  /**
   * M1-10's seam. The rules are the media pipeline's — count, ticket, uploader,
   * state — and live in `media/link.ts`; what belongs here is turning a refusal
   * into a status code and reading the rows back so the response carries what
   * the thread will render.
   */
  async #linkAttachments(
    tx: DbTransaction,
    brandId: string,
    principal: Principal,
    input: {
      ticketId: string;
      landingTicketId: string;
      messageId: string;
      attachmentIds: readonly string[];
    },
  ) {
    if (input.attachmentIds.length === 0) {
      return [];
    }

    const uploader = uploaderFor(principal);
    const policy = readContentPolicy(await this.#attachments.contentPolicy(tx, brandId));

    try {
      await linkAttachmentsToMessage(
        tx,
        {
          ticketId: input.ticketId,
          landingTicketId: input.landingTicketId,
          messageId: input.messageId,
          attachmentIds: input.attachmentIds,
          policy,
          uploaderType: uploader.type,
          uploaderId: uploader.id,
        },
        this.#attachments,
      );
    } catch (error) {
      if (error instanceof AttachmentLinkError) {
        throw error.problem === 'not_found'
          ? new NotFoundException(error.message)
          : new BadRequestException(error.message);
      }
      /* c8 ignore next 2 -- nothing else in that call throws. */
      throw error;
    }

    return (await this.#attachments.ofMessages(tx, [input.messageId])).get(input.messageId) ?? [];
  }

  async #messagePage(
    tx: DbTransaction,
    ticketId: string,
    query: MessagePageQuery,
  ): Promise<TicketMessagePage> {
    const rows = await this.#tickets.messagesAfter(tx, ticketId, query.after, query.limit);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    // M1-10: one statement for the whole page, not one per row.
    const attachments = await this.#attachments.ofMessages(
      tx,
      page.map((message) => message.id),
    );

    return {
      messages: page.map((message) => toTicketMessage(message, attachments.get(message.id))),
      nextAfter: rows.length > query.limit && last !== undefined ? last.seq : null,
    };
  }

  /**
   * The newest entries, returned oldest first.
   *
   * The read is `ORDER BY created_at DESC LIMIT n` and the page is reversed
   * here, because the thread renders oldest first but the hundred that matter
   * on a long-running ticket are the *newest* ones. Ordering ascending with the
   * same limit would return the first hundred and silently drop every status
   * change and reassignment since.
   */
  async #activityPage(
    tx: DbTransaction,
    ticketId: string,
    query: TicketActivityQuery,
  ): Promise<TicketActivityList> {
    if (query.before && !(await this.#tickets.activityCursorExists(tx, ticketId, query.before)))
      throw new BadRequestException('ticket.activity-cursor-invalid');
    const rows = await this.#tickets.activityOf(tx, ticketId, query.limit + 1, query.before);
    const page = rows.slice(0, query.limit);
    const nextBefore = rows.length > query.limit ? (page.at(-1)?.id ?? null) : null;
    return { activity: page.reverse().map(toTicketActivity), nextBefore };
  }

  /**
   * What the ticket is actually written with (M1-06): the request's own values,
   * with a template's underneath wherever the request said nothing.
   *
   * Applying the template is what renders its placeholders and counts the use,
   * so it happens here — after the number exists, because `{{ticket.number}}`
   * is one of them — and inside the request's transaction, so a creation that
   * rolls back takes the count with it.
   */
  async #fill(
    tx: DbTransaction,
    brandId: string,
    input: TicketCreateRequest,
    template: TicketTemplateRow | undefined,
    number: string,
  ): Promise<FilledTicket> {
    const applied =
      template === undefined
        ? undefined
        : await this.#templates.apply(tx, template, {
            brandId,
            ...(input.contactId === undefined ? {} : { contactId: input.contactId }),
            number,
          });

    const subject = input.subject ?? applied?.subject;
    const bodyHtml =
      input.bodyHtml ?? (applied === undefined ? undefined : paragraphsFrom(applied.bodyText));
    /* c8 ignore next 3 -- the request schema refuses a body that has neither. */
    if (subject === undefined || bodyHtml === undefined) {
      throw new BadRequestException('A ticket needs a subject and a first message');
    }

    return {
      subject,
      bodyHtml,
      priority: input.priority ?? applied?.priority ?? 'medium',
      custom: await parseCustomValues(
        tx,
        'ticket',
        input.custom === undefined && applied === undefined
          ? undefined
          : mergeCustomValues(applied?.customDefaults ?? {}, input.custom ?? {}),
        { partial: false },
      ),
      tagIds: await this.#startingTags(tx, applied?.defaultTagIds ?? [], input.tagIds ?? []),
    };
  }

  /**
   * The tags a new ticket starts with: the template's, then the request's.
   *
   * An id the *request* names that is not this brand's is refused, because it
   * is a mistake the caller can fix. One the *template* names has already been
   * filtered by `TemplatesService.apply`, so a tag deleted from the brand
   * quietly stops being a default rather than blocking every ticket filed from
   * that template.
   */
  async #startingTags(
    tx: DbTransaction,
    fromTemplate: readonly string[],
    requested: readonly string[],
  ): Promise<readonly string[]> {
    const unknown = await this.#tags.unknownIds(tx, requested);
    if (unknown.length > 0) {
      // A tag of another brand is invisible to this transaction, so "no such
      // tag" is the honest answer to both "no such id" and "not yours".
      throw new NotFoundException('No such tag in this brand');
    }

    return [...new Set([...fromTemplate, ...requested])];
  }

  async #require(tx: DbTransaction, ticketId: string) {
    const found = await this.#tickets.findTicket(tx, ticketId);
    if (found === undefined) {
      // A ticket in another department is invisible to the policy, so this is
      // also what "outside your scope" answers (DOMAIN-RULES §1.2).
      throw new NotFoundException('No such ticket');
    }

    return found;
  }

  /**
   * M14-02. What `snoozedUntil` asks for: a snooze or a re-snooze with a time,
   * a wake with `null`. Worked out here, before anything is written, so a
   * refusal leaves the ticket as it was; written by the same `UPDATE` as the
   * rest of the `PATCH`.
   *
   * Returns `undefined` for the one no-op, waking a ticket that is not asleep.
   */
  async #planSnooze(
    tx: DbTransaction,
    ticket: TicketRow,
    status: TicketStatusRow,
    snoozedUntil: string | null,
    principal: Principal,
    now: Date,
  ): Promise<PlannedSnooze | undefined> {
    if (snoozedUntil === null) {
      // A ticket in Snoozed with no wake time is a repair, not a no-op.
      if (ticket.snoozedUntil === null && !isSnoozedStatus(status)) {
        return undefined;
      }
      const target = await wakeStatusFor(tx, ticket.snoozeResumeStatusId);
      if (target === undefined) {
        throw new ConflictException('This brand has no default ticket status');
      }
      return {
        kind: 'wake',
        values: WAKE_VALUES,
        statusResult: await this.#changeStatus(tx, ticket, status, target.id, now),
      };
    }

    const plan = planSnooze({
      ticket,
      status,
      snoozed: await this.#lifecycleReads.snoozedStatus(tx),
      until: new Date(snoozedUntil),
      now,
      snoozedBy: staffActorId(principal),
    });
    if (plan.kind === 'refused') {
      switch (plan.reason) {
        case 'out-of-bounds':
          throw new BadRequestException(
            'snoozedUntil must be between 5 minutes and 90 days from now',
          );
        case 'transition':
          throw new TicketLifecycleFailure(plan.refusal);
        case 'no-snoozed-status':
          throw new ConflictException('This brand has no Snoozed status');
      }
    }

    return {
      kind: 'snooze',
      values: plan.values,
      statusResult: {
        statusId: plan.values.statusId,
        closedAt: ticket.closedAt,
        changed: plan.statusChanged,
        closing: false,
        reopening: false,
      },
    };
  }

  /**
   * M14-02. The activity row and the timer that go with a snooze change, and
   * the `ticket.woke` row for a snooze that a plain status change ended. A
   * customer's reply, a close and a spam mark write theirs where they happen.
   */
  async #recordSnooze(
    context: LifecycleContext,
    change: {
      readonly before: TicketRow;
      readonly after: TicketRow;
      readonly snooze: PlannedSnooze | undefined;
      readonly moveStatus: TicketStatusRow;
    },
  ): Promise<void> {
    const { before, after, snooze, moveStatus } = change;
    const { tx, brandId, actor } = context;

    if (snooze?.kind === 'snooze' && after.snoozedUntil !== null) {
      await recordSnooze(tx, { brandId, actor, before, after });
      return;
    }

    const woke =
      snooze?.kind === 'wake'
        ? 'manual'
        : snooze === undefined && before.snoozedUntil !== null && after.snoozedUntil === null
          ? 'status_changed'
          : undefined;
    if (woke !== undefined) {
      await writeWokeActivity(tx, {
        brandId,
        ticket: before,
        actor,
        reason: woke,
        statusId: moveStatus.id,
      });
    }
  }

  /**
   * The one way a `status_id` is decided. M1-08 replaces what
   * {@link applyStatusChange} does; what stays is that no caller writes the
   * column itself.
   *
   * A status that is not this brand's answers 404 rather than 403: the
   * transaction cannot see it, so the api genuinely does not know whether it
   * exists, and saying "forbidden" would tell a brand that another brand's id
   * is real.
   */
  async #changeStatus(
    tx: DbTransaction,
    ticket: TicketRow,
    current: TicketStatusRow,
    requestedStatusId: string,
    now: Date,
  ): Promise<StatusChangeResult> {
    try {
      return applyStatusChange({
        requestedStatusId,
        current,
        next: await this.#tickets.findStatus(tx, requestedStatusId),
        closedAt: ticket.closedAt,
        ticket,
        // One event covers rows 3, 4 and 6 of §2.2. An agent "closing" a ticket
        // *is* an agent setting a status whose system state is `closed`, and a
        // reopen is the same act in the other direction: there is one control
        // on the screen and it is a status picker. Which of the three happened
        // is then read off the states, as `closing` and `reopening`.
        event: 'agent.status',
        now,
      });
    } catch (error) {
      if (error instanceof UnknownStatusError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }

  /**
   * The hooks a status change owes DOMAIN-RULES §2.2 and §3.5, once the row has
   * moved and before the queue is told.
   */
  async #afterStatusChange(
    context: LifecycleContext,
    updated: TicketRow,
    previous: TicketStatusRow,
    next: TicketStatusRow,
    result: StatusChangeResult | undefined,
  ): Promise<void> {
    if (result === undefined || !result.changed) {
      return;
    }

    if (result.closing) {
      // M14-17: Spam picked from the status picker skips the required-to-close
      // gate, and the row says which fields it went without.
      const closedWithout = next.isSpam
        ? await missingRequiredToCloseKeys(context.tx, updated.custom)
        : [];
      await writeTicketActivity(context.tx, {
        brandId: context.brandId,
        ticketId: updated.id,
        departmentId: updated.departmentId,
        actor: context.actor,
        action: 'ticket.closed',
        from: { statusId: previous.id },
        to: {
          statusId: next.id,
          closedAt: updated.closedAt?.toISOString() ?? null,
          ...(closedWithout.length === 0 ? {} : { closedWithout }),
        },
      });
      await this.#lifecycle.onClosed(context, updated, next);
      return;
    }

    if (result.reopening) {
      await writeTicketActivity(context.tx, {
        brandId: context.brandId,
        ticketId: updated.id,
        departmentId: updated.departmentId,
        actor: context.actor,
        action: 'ticket.reopened',
        from: { statusId: previous.id },
        to: { statusId: next.id },
      });
      await this.#lifecycle.onReopened(context, updated, next);
    }
  }

  /**
   * Whether this move needs the widened window, and refuses the two cases that
   * are not escalation at all.
   *
   * DOMAIN-RULES §1.2 allows a move into a department the actor cannot see —
   * "it is how escalation works" — so an out-of-scope department is not a
   * refusal here, which is the gap M1-02 named and left open. What is still
   * refused is a department id that is not this brand's: the transaction cannot
   * see it, so it answers as "no such department" rather than as an escalation
   * into somewhere that does not exist.
   */
  async #resolveDepartmentMove(tx: DbTransaction, departmentId: string): Promise<string | null> {
    if (await this.#tickets.departmentIsWritable(tx, departmentId)) {
      return null;
    }

    if (!(await this.#tickets.departmentExists(tx, departmentId))) {
      throw new NotFoundException('No such department in this brand');
    }

    return departmentId;
  }

  /**
   * An escalation is audited, because the actor cannot read the ticket
   * afterwards and the activity row goes with it into a department they cannot
   * see. `audit_log` is brand-scoped, so an Admin reading the brand's trail can
   * still find out where the ticket went.
   */
  async #auditEscalation(
    context: LifecycleContext,
    ticket: TicketRow,
    departmentId: string,
  ): Promise<void> {
    await this.#lifecycleReads.writeAudit(context.tx, {
      brandId: context.brandId,
      actorType: context.actor.actorType,
      actorId: context.actor.actorId,
      action: 'ticket.escalated',
      targetType: 'ticket',
      targetId: ticket.id,
      meta: {
        number: ticket.number,
        fromDepartmentId: ticket.departmentId,
        toDepartmentId: departmentId,
      },
    });
  }

  async #requireStatus(tx: DbTransaction, statusId: string): Promise<TicketStatusRow> {
    const status = await this.#tickets.findStatus(tx, statusId);
    /* c8 ignore next 3 -- a foreign key guarantees the row the ticket points at. */
    if (status === undefined) {
      throw new NotFoundException('No such status');
    }

    return status;
  }

  async #requireDefaultStatus(tx: DbTransaction): Promise<TicketStatusRow> {
    const status = await this.#tickets.findDefaultStatus(tx);
    if (status === undefined) {
      // Every brand is seeded with its statuses when it is created
      // (`seedBrandStatuses`). A brand without them predates that and cannot
      // hold a ticket, which is a configuration problem and not a request one.
      throw new ConflictException('This brand has no default ticket status');
    }

    return status;
  }

  async #requirePrefix(tx: DbTransaction, brandId: string): Promise<string> {
    const prefix = await this.#tickets.brandPrefix(tx, brandId);
    /* c8 ignore next 3 -- the permission guard resolved this brand from a role in it. */
    if (prefix === undefined) {
      throw new NotFoundException('No such brand');
    }

    return prefix;
  }

  /**
   * Where a ticket may be **filed** at creation.
   *
   * Creating is not escalating. §1.2 allows a ticket to be *moved* into a
   * department the actor cannot see, because that is what escalation is; there
   * is nothing to escalate about a ticket that does not exist yet, and a ticket
   * created straight into a department the author cannot read would be a ticket
   * nobody meant to file there. `#resolveDepartmentMove` is the other half.
   */
  async #requireDepartment(tx: DbTransaction, departmentId: string): Promise<void> {
    if (!(await this.#tickets.departmentIsWritable(tx, departmentId))) {
      throw new ForbiddenException('That department is outside your scope');
    }
  }

  /**
   * `teams` is M1-01's table and does not exist yet, so `team_id` has no
   * foreign key and *any* uuid would be stored permanently. Refusing is the
   * same judgement the `tagId` filter takes: a field that is accepted and not
   * honoured is worse than one that is refused.
   */
  async #requireTeam(teamId: string | undefined): Promise<void> {
    if (teamId !== undefined) {
      throw new BadRequestException('Assigning a team arrives with deliverable M1-01');
    }
    await Promise.resolve();
  }

  /**
   * An assignee has to hold a role in this brand. `tickets.assignee_id`
   * references the *global* `users` table, so the foreign key alone would
   * accept a stranger's id and produce a ticket owned by somebody who cannot
   * open it.
   *
   * M1-07 adds the department half: the person must be able to work the
   * department the ticket will be in, and only an Admin hands work to an Admin
   * (`assignment/ticket-assignment.ts`). The load cap is not a reason to
   * refuse — a person may pick an agent at cap by hand.
   */
  async #requireAssignee(
    tx: DbTransaction,
    brandId: string,
    principal: Principal,
    assigneeId: string | undefined,
    departmentId: string,
  ): Promise<void> {
    if (assigneeId === undefined) {
      return;
    }

    const refusal = await assigneeRefusal(this.#assignment, tx, {
      brandId,
      principal,
      assigneeId,
      departmentId,
    });
    if (refusal === 'not-member') {
      throw new BadRequestException('That person holds no role in this brand');
    }
    if (refusal !== null) {
      throw new TicketingFailure(refusal);
    }
  }

  /** Writes `assignment.requested` when the rotation should pick for this ticket (M1-07). */
  async #routeIfUnassigned(
    tx: DbTransaction,
    brandId: string,
    ticketId: string,
    departmentId: string,
    assigneeId: string | null,
  ): Promise<void> {
    if (assigneeId !== null || !(await routesAutomatically(this.#assignment, tx, departmentId))) {
      return;
    }

    await requestAutoAssign(tx, brandId, { ticketId, trigger: 'routed' });
  }

  /**
   * The sanitised body, or a 400.
   *
   * A body the sanitiser refuses is a body somebody sent, not a bug here: the
   * limits exist because sanitising is synchronous and runs inside the
   * request's transaction, so a body built to be expensive is a way to stall a
   * replica. The caller has to learn that from the status code.
   */
  #body(html: string) {
    try {
      return sanitizeMessageBody(html);
    } catch (error) {
      if (error instanceof SanitizeLimitError) {
        throw new BadRequestException(error.message);
      }
      /* c8 ignore next 2 -- the sanitiser throws nothing else. */
      throw error;
    }
  }

  /** A malformed cursor is the caller's mistake, so it answers 400 and not 500. */
  async #read<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof InvalidCursorError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}

/**
 * Which outbox event a status change is. `ticket.closed` and `ticket.reopened`
 * carry the same payload as `ticket.updated` and reach the same rooms; naming
 * them is what lets M1-12's survey and M3's clocks consume one event instead of
 * diffing two reads of the ticket (DOMAIN-RULES §2.2). A move into Spam is
 * `ticket.spam` whichever state it came from.
 */
const ticketEventFor = (
  result: StatusChangeResult | undefined,
  next: TicketStatusRow,
): TicketEvent => {
  // M1-11. An agent may pick Spam from the status picker as well as from "Mark
  // as spam", and either way the queue must not hear a close.
  if (result?.changed === true && next.isSpam) {
    return TICKET_EVENTS.spam;
  }
  if (result?.closing === true) {
    return TICKET_EVENTS.closed;
  }
  if (result?.reopening === true) {
    return TICKET_EVENTS.reopened;
  }

  return TICKET_EVENTS.updated;
};

/** Who a message is from, in the vocabulary of `ticket_messages.author_type`. */
const authorTypeFor = (principal: Principal): 'staff' | 'contact' | 'system' | 'ai' => {
  switch (principal.type) {
    case 'staff':
      return 'staff';
    case 'visitor':
    case 'customer':
      return 'contact';
    case 'apikey':
    case 'system':
      return 'system';
  }
};

/** The activity row's field names, as the outbox event's `changes` name them (M3-03). */
const CHANGE_OF_FIELD: Readonly<Record<string, TicketChange>> = {
  subject: 'subject',
  priority: 'priority',
  departmentId: 'department',
  teamId: 'team',
  assigneeId: 'assignee',
  custom: 'custom',
};

/** What a `PATCH` moved, so a workflow rule can be started by the part it cares about. */
const changesOf = (
  to: Record<string, unknown>,
  statusResult: StatusChangeResult | undefined,
): TicketChange[] => {
  const changes = Object.keys(to).flatMap((field) => {
    const change = CHANGE_OF_FIELD[field];
    return change === undefined ? [] : [change];
  });

  return statusResult?.changed === true ? [...changes, 'status'] : changes;
};

/**
 * The fields a `PATCH` moves that are not the status, with the before and after
 * the activity row records. A field set to the value it already holds is not a
 * change and is left out, so an activity log does not fill with "priority:
 * medium → medium".
 */
const plainChanges = (
  ticket: TicketRow,
  input: TicketUpdateRequest,
): {
  values: Record<string, unknown>;
  from: Record<string, unknown>;
  to: Record<string, unknown>;
} => {
  const values: Record<string, unknown> = {};
  const from: Record<string, unknown> = {};
  const to: Record<string, unknown> = {};

  const move = <K extends 'subject' | 'priority' | 'departmentId' | 'teamId' | 'assigneeId'>(
    key: K,
    next: TicketRow[K] | undefined,
  ): void => {
    if (next === undefined || next === ticket[key]) {
      return;
    }
    values[key] = next;
    from[key] = ticket[key];
    to[key] = next;
  };

  move('subject', input.subject);
  move('priority', input.priority);
  move('departmentId', input.departmentId);
  move('teamId', input.teamId);
  move('assigneeId', input.assigneeId);

  return { values, from, to };
};

/** The person behind a request, for "assigned by"; an api key or the system is nobody. */
const staffActorId = (principal: Principal): string | null =>
  principal.type === 'staff' ? principal.id : null;
