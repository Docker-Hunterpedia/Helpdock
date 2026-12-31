import { randomUUID } from 'node:crypto';
import {
  type Db,
  type DbTransaction,
  departments,
  ticketMessages,
  tickets,
  uuidv7,
  withTenant,
} from '@helpdock/db';
import type { CustomerLocale } from '@helpdock/i18n';
import { createI18n } from '@helpdock/i18n/server';
import { customKeyOfRef, type HcLocale, type WebFormFieldError } from '@helpdock/schemas';
import { and, asc, eq } from 'drizzle-orm';
import { nameFor, readBrandLocales } from '../brands/brand-locales.js';
import type { StorageAttachmentSink } from '../channels/inbound/attachment-sink.js';
import { isUniqueViolation } from '../channels/pg-errors.js';
import type { CsatRepository } from '../csat/csat.repository.js';
import { recordCsatAnswer } from '../csat/csat-answers.js';
import { bytesMatchMime } from '../media/magic-bytes.js';
import type { ParticipantsRepository } from '../participants/participants.repository.js';
import type { TicketParticipantsService } from '../participants/ticket-participants.service.js';
import { isSenderBlocked } from '../ticketing/sender-gate.js';
import type { TicketLifecycleRepository } from '../tickets/lifecycle/lifecycle.repository.js';
import type {
  LifecycleContext,
  TicketLifecycleService,
} from '../tickets/lifecycle/lifecycle.service.js';
import { TicketLifecycleFailure } from '../tickets/lifecycle/lifecycle-failure.js';
import { effectiveSystemState } from '../tickets/lifecycle/status-state.js';
import { PORTAL_ENTRY } from '../tickets/routing/arrival.js';
import { type ActivityActor, writeTicketActivity } from '../tickets/ticket-activity.js';
import { enqueueTicketEvent, TICKET_EVENTS } from '../tickets/ticket-events.js';
import type { TicketRepository } from '../tickets/tickets.repository.js';
import { resolveFields } from '../web-form/layout.js';
import type { PageField } from '../web-form/page/render.js';
import {
  checkFiles,
  type FileCheck,
  readSubmission,
  type ShownField,
  type UploadedFile,
} from '../web-form/submission.js';
import type { WebFormRepository } from '../web-form/web-form.repository.js';
import { attachmentsFor } from '../web-form/web-form-public.service.js';
import { messageHtml, type WebFormTicketWriter } from '../web-form/web-form-ticket.writer.js';
import { type CustomerScope, customerTenantContext } from './customer-context.js';
import { readBrandWriteFacts } from './db-ticket-actions.js';
import { visibleTickets } from './db-ticket-reader.js';
import {
  mayAct,
  mayMarkPrivate,
  type PortalAction,
  replyDecision,
  roleOf,
  type ViewerRole,
} from './portal-actions.js';
import { asJob, type LiveSession } from './portal-store.js';
import type {
  FileProblem,
  NewTicketForm,
  PortalWrites,
  RateOutcome,
  ReplyOutcome,
  SolveOutcome,
} from './portal-writes.js';
import type { TicketReference } from './ticket-reference.js';

/**
 * The portal's customer writes over Postgres (M21-04).
 *
 * **Every write is one transaction on the explicit system path**, opened after
 * the portal's guard has checked the session and the CSRF token. A message
 * inserted under the `customer` principal would get an empty audience (the scope
 * trigger takes `FOR SHARE`), and the customer policies stay write-free on
 * purpose: nothing a customer sends can reach a table except through the code in
 * this file, on rows whose ids came from the customer-context read made in the
 * same request.
 *
 * ```
 * customer ctx   the ticket is readable, and this role may do this      (404 for every refusal)
 * system ctx     one transaction: re-read the ticket, write, enqueue    (DOMAIN-RULES §6)
 * ```
 *
 * A portal reply takes the sequence every channel's reply takes
 * (`conversation-router.ts` `#reply`, the Telegram, Meta and widget paths):
 * `onCustomerReply` for §2.2 and the reopen policy, the message, the
 * `ticket.replied` activity row and the `ticket.replied` outbox event, which is
 * what rules, notifications, webhooks and the assistant subscribe to.
 */

const JOB = {
  reply: 'portal:reply',
  solve: 'portal:solve',
  rate: 'portal:rate',
  create: 'portal:new-ticket',
  form: 'portal:new-ticket-form',
} as const;

export interface DbTicketWriterDeps {
  readonly db: Db;
  readonly tickets: TicketRepository;
  readonly lifecycle: TicketLifecycleService;
  readonly lifecycleReads: TicketLifecycleRepository;
  readonly participants: TicketParticipantsService;
  readonly participantsReads?: ParticipantsRepository;
  readonly filing: WebFormTicketWriter;
  readonly forms: WebFormRepository;
  readonly csat: CsatRepository;
  /** A fresh sink per write, so a rolled-back one's uploads are its own to remove. */
  readonly sink: () => StorageAttachmentSink;
  readonly removeObject: (key: string) => Promise<void>;
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
  readonly now?: () => Date;
}

/** A ticket the customer can read, and how they reach it. */
export interface Writable {
  readonly id: string;
  readonly role: ViewerRole;
  readonly closed: boolean;
}

const scopeOf = (session: LiveSession): CustomerScope => {
  if (session.scope === undefined) {
    throw new Error('A portal write needs the scope the session guard loads');
  }
  return session.scope;
};

const FILE_PROBLEM: Readonly<Record<FileProblem['code'], true>> = {
  too_many_files: true,
  file_type: true,
  file_too_large: true,
};

/** The declared type and the size by the brand's policy (shared with the form), then the bytes. */
const checkUploads = (
  uploads: readonly UploadedFile[],
  policy: Parameters<typeof checkFiles>[1],
): FileCheck => {
  const checked = checkFiles(uploads, policy);
  if (checked.error !== undefined) {
    return checked;
  }
  // The declared type is the client's word. The bytes are checked against it here, so a file
  // that says it is a PNG and is not one is refused with its name, and `media.process` still
  // sniffs, re-encodes images and scans every file that is stored.
  for (const file of checked.files) {
    if (!bytesMatchMime(file.content, file.contentType)) {
      return { files: [], error: 'file_type', fileName: file.filename };
    }
  }
  return checked;
};

const problemOf = (checked: FileCheck): FileProblem | null =>
  checked.error !== undefined && checked.error in FILE_PROBLEM
    ? { code: checked.error as FileProblem['code'], fileName: checked.fileName ?? null }
    : null;

export class DbTicketWriter implements PortalWrites {
  readonly #deps: DbTicketWriterDeps;

  constructor(deps: DbTicketWriterDeps) {
    this.#deps = deps;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  // ------------------------------------------------------------ authorising

  /**
   * The ticket, if this customer can read it under their own policy on this
   * request, and the way they reach it. The `WHERE` repeats the reads' predicate
   * (`visibleTickets`); the policy is what is trusted.
   */
  async authorise(scope: CustomerScope, reference: TicketReference): Promise<Writable | null> {
    return withTenant(this.#deps.db, customerTenantContext(scope), async (tx) => {
      const [ticket] = await tx
        .select({
          id: tickets.id,
          contactId: tickets.contactId,
          portalContactIds: tickets.portalContactIds,
          closed: tickets.closedAt,
        })
        .from(tickets)
        .where(
          and(
            visibleTickets(scope),
            eq(tickets.prefix, reference.prefix),
            eq(tickets.number, reference.number),
          ),
        )
        .limit(1);
      if (ticket === undefined) {
        return null;
      }
      return {
        id: ticket.id,
        closed: ticket.closed !== null,
        role: roleOf({
          contactId: scope.contactId,
          ticketContactId: ticket.contactId,
          portalContactIds: ticket.portalContactIds,
        }),
      };
    });
  }

  async #allowed(
    session: LiveSession,
    reference: TicketReference,
    action: PortalAction,
  ): Promise<Writable | null> {
    const found = await this.authorise(scopeOf(session), reference);
    return found !== null && mayAct(found.role, action) ? found : null;
  }

  /** A sender on the brand's block list writes nothing, and is told what a stranger is: not found. */
  async #blocked(tx: DbTransaction, brandId: string, address: string): Promise<boolean> {
    return (await isSenderBlocked(tx, brandId, { kind: 'email', value: address })).blocked;
  }

  // ------------------------------------------------------------------ reply

  async reply(
    session: LiveSession,
    reference: TicketReference,
    input: Parameters<PortalWrites['reply']>[2],
  ): Promise<ReplyOutcome> {
    const found = await this.#allowed(session, reference, 'reply');
    if (found === null) {
      return { kind: 'missing' };
    }
    const { brandId, contactId } = session;
    const facts = await readBrandWriteFacts(this.#deps.db, brandId);
    const checked = checkUploads(input.files, facts.contentPolicy);
    const problem = problemOf(checked);
    if (problem !== null) {
      return { kind: 'invalid', problem };
    }

    const key = keyOf(input.key);
    const sink = this.#deps.sink();
    try {
      return await asJob(this.#deps.db, brandId, JOB.reply, async (tx) => {
        if (await this.#blocked(tx, brandId, session.address)) {
          return { kind: 'missing' } as const;
        }
        // The lock first (it serialises two posts of one ticket), then the ticket and the key.
        let seq = await this.#deps.tickets.nextSeq(tx, found.id);
        const current = await this.#deps.tickets.findTicket(tx, found.id);
        // Gone or merged between the read and this write: the same answer as for a read.
        if (
          current === undefined ||
          current.ticket.mergedIntoId !== null ||
          current.ticket.brandId !== brandId ||
          current.status.isSpam
        ) {
          return { kind: 'missing' } as const;
        }
        const { ticket, status } = current;
        const external = `portal:reply:${ticket.id}:${key}`;

        const earlier = await this.#existing(tx, brandId, external);
        if (earlier !== undefined) {
          return { kind: 'sent', messageId: earlier } as const;
        }

        const now = this.#now();
        const decision = replyDecision({
          closed: effectiveSystemState(ticket, status) === 'closed',
          closedAt: ticket.closedAt,
          policy: facts.settings.reopenPolicy,
          now,
        });
        if (decision.kind === 'closed') {
          return { kind: 'closed' } as const;
        }

        const actor = customerActor(contactId);
        const context: LifecycleContext = { tx, brandId, actor, now };
        const landing = await this.#deps.lifecycle.onCustomerReply(
          context,
          ticket,
          status,
          PORTAL_ENTRY,
        );
        const target = landing.ticket;
        if (target.id !== ticket.id) {
          seq = await this.#deps.tickets.nextSeq(tx, target.id);
        }

        const message = await this.#deps.tickets.insertMessage(tx, {
          brandId,
          ticketId: target.id,
          departmentId: target.departmentId,
          seq,
          kind: 'public',
          authorType: 'contact',
          authorId: contactId,
          bodyHtml: messageHtml(input.text),
          bodyText: input.text,
          channel: 'portal',
          externalMessageId: external,
        });
        if (checked.files.length > 0) {
          await sink.store(tx, {
            brandId,
            ticketId: target.id,
            departmentId: target.departmentId,
            messageId: message.id,
            contactId,
            files: checked.files,
            ids: checked.files.map(() => uuidv7()),
          });
        }
        await writeTicketActivity(tx, {
          brandId,
          ticketId: target.id,
          departmentId: target.departmentId,
          actor,
          action: 'ticket.replied',
          to: { messageId: message.id, seq },
        });
        await this.#deps.tickets.updateTicket(tx, target.id, {});
        await enqueueTicketEvent(tx, brandId, TICKET_EVENTS.replied, {
          ticketId: target.id,
          departmentId: target.departmentId,
          messageId: message.id,
          seq,
          kind: 'public',
        });

        // A coworker's reply makes them a participant (DOMAIN-RULES §2.5, D-64). The source `portal`
        // does not count toward the portal audience: they keep seeing the ticket through the account's
        // setting only, so narrowing it later takes the ticket away from them.
        if (found.role !== 'requester') {
          await this.#deps.participants.addCcParticipant(
            { tx, brandId, principal: { type: 'system', brandId, jobId: JOB.reply } },
            target.id,
            contactId,
            { source: 'portal' },
          );
        }
        return { kind: 'sent', messageId: message.id } as const;
      });
    } catch (error) {
      await this.#discard(sink.uploaded);
      if (isUniqueViolation(error)) {
        // Two posts of one key raced past the read above; the loser answers what the winner stored.
        const earlier = await asJob(this.#deps.db, brandId, JOB.reply, (tx) =>
          this.#existing(tx, brandId, `portal:reply:${found.id}:${key}`),
        );
        if (earlier !== undefined) {
          return { kind: 'sent', messageId: earlier };
        }
      }
      if (error instanceof TicketLifecycleFailure) {
        return { kind: 'missing' };
      }
      throw error;
    }
  }

  async #existing(
    tx: DbTransaction,
    brandId: string,
    external: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: ticketMessages.id })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.brandId, brandId),
          eq(ticketMessages.channel, 'portal'),
          eq(ticketMessages.externalMessageId, external),
        ),
      )
      .limit(1);
    return row?.id;
  }

  // ------------------------------------------------------------------ solve

  async solve(session: LiveSession, reference: TicketReference): Promise<SolveOutcome> {
    const found = await this.#allowed(session, reference, 'solve');
    if (found === null) {
      return { kind: 'missing' };
    }
    const { brandId, contactId } = session;
    try {
      return await asJob(this.#deps.db, brandId, JOB.solve, async (tx) => {
        if (await this.#blocked(tx, brandId, session.address)) {
          return { kind: 'missing' } as const;
        }
        await this.#deps.tickets.nextSeq(tx, found.id);
        const current = await this.#deps.tickets.findTicket(tx, found.id);
        if (
          current === undefined ||
          current.ticket.mergedIntoId !== null ||
          current.status.isSpam
        ) {
          return { kind: 'missing' } as const;
        }
        await this.#deps.lifecycle.closeByCustomer(
          { tx, brandId, actor: customerActor(contactId), now: this.#now() },
          current.ticket,
          current.status,
        );
        return { kind: 'done' } as const;
      });
    } catch (error) {
      if (error instanceof TicketLifecycleFailure) {
        return { kind: 'missing' };
      }
      throw error;
    }
  }

  // ----------------------------------------------------------------- rating

  async rate(
    session: LiveSession,
    reference: TicketReference,
    rating: number,
  ): Promise<RateOutcome> {
    const found = await this.#allowed(session, reference, 'rate');
    if (found === null) {
      return { kind: 'missing' };
    }
    const { brandId } = session;
    const facts = await readBrandWriteFacts(this.#deps.db, brandId);
    if (!facts.settings.csatEnabled) {
      return { kind: 'unavailable' };
    }
    return asJob(this.#deps.db, brandId, JOB.rate, async (tx) => {
      if (await this.#blocked(tx, brandId, session.address)) {
        return { kind: 'missing' } as const;
      }
      const current = await this.#deps.tickets.findTicket(tx, found.id);
      if (current === undefined || current.ticket.mergedIntoId !== null) {
        return { kind: 'missing' } as const;
      }
      const survey = await this.#deps.csat.latestForTicket(tx, found.id);
      // The survey of this close: a reopened ticket has none, and an earlier close's is not this one's.
      if (
        survey === undefined ||
        current.ticket.closedAt === null ||
        survey.closedAt?.getTime() !== current.ticket.closedAt.getTime()
      ) {
        return { kind: 'unavailable' } as const;
      }
      const rated = await recordCsatAnswer(tx, this.#deps.csat, {
        brandId,
        surveyId: survey.id,
        answer: { rating, comment: null, via: 'portal', at: this.#now() },
      });
      return rated === undefined ? ({ kind: 'unavailable' } as const) : ({ kind: 'done' } as const);
    });
  }

  // ------------------------------------------------------------- new ticket

  /** The departments the portal shows, in the order the admin lists them. */
  async #shownDepartments(
    tx: DbTransaction,
    scope: CustomerScope,
    locale: HcLocale,
  ): Promise<{ id: string; name: string }[]> {
    const rows = await tx
      .select({
        id: departments.id,
        name: departments.name,
        nameAr: departments.nameAr,
        translations: departments.translations,
      })
      .from(departments)
      .where(eq(departments.brandId, scope.brandId))
      .orderBy(asc(departments.sortOrder), asc(departments.name));
    const brand = await readBrandLocales(tx, scope.brandId);
    const allowed = scope.departmentIds;
    return rows
      .filter((row) => allowed === 'all' || allowed.includes(row.id))
      .map((row) => ({
        id: row.id,
        name: nameFor(
          { en: row.name, ar: row.nameAr, translations: row.translations },
          locale,
          brand,
        ),
      }));
  }

  /** The web form's shown fields, without the two a signed-in customer has already answered. */
  async #fields(tx: DbTransaction, brandId: string, locale: CustomerLocale) {
    const row = await this.#deps.forms.settings(tx, brandId);
    const defs = await this.#deps.forms.ticketFieldDefs(tx);
    const options = new Map(defs.map((def) => [def.key, def.options]));
    const t = createI18n({ lng: locale }).getFixedT(locale, 'webform');
    const brand = await readBrandLocales(tx, brandId);
    return resolveFields(row?.fields ?? [], defs)
      .filter((field) => field.shown && field.field !== 'email' && field.field !== 'name')
      .map((field): PageField & ShownField => {
        const key = customKeyOfRef(field.field);
        return {
          field: field.field,
          label:
            key === null
              ? t(`fields.${field.field as 'subject' | 'message'}`)
              : nameFor(
                  { en: field.label, ar: field.labelAr, translations: field.translations },
                  locale,
                  brand,
                ),
          type: field.type,
          required: field.required,
          options: key === null ? [] : (options.get(key) ?? []),
        };
      });
  }

  async newTicketForm(
    session: LiveSession,
    locale: HcLocale,
    about: TicketReference | null,
  ): Promise<NewTicketForm | null> {
    const scope = scopeOf(session);
    const facts = await readBrandWriteFacts(this.#deps.db, scope.brandId);
    const aboutTicket = about === null ? null : await this.#aboutOf(scope, about);
    const { shown, fields } = await asJob(this.#deps.db, scope.brandId, JOB.form, async (tx) => ({
      shown: await this.#shownDepartments(tx, scope, locale),
      fields: await this.#fields(tx, scope.brandId, locale),
    }));
    if (shown.length === 0) {
      return null;
    }
    return {
      departments: shown,
      fields,
      attachments: attachmentsFor(facts.contentPolicy, locale),
      privateOption:
        mayMarkPrivate({ visibility: scope.visibility, accountId: scope.accountId }) &&
        session.companyName !== null
          ? { company: session.companyName }
          : null,
      about: aboutTicket === null ? null : { reference: aboutTicket.reference },
    };
  }

  /**
   * The closed ticket "New ticket about this" names, when it is this customer's own and closed.
   * Anything else is dropped without a word: the ticket they file is theirs either way.
   */
  async #aboutOf(
    scope: CustomerScope,
    reference: TicketReference,
  ): Promise<{ id: string; reference: string } | null> {
    const found = await this.authorise(scope, reference);
    if (found === null || !mayAct(found.role, 'new_about') || !found.closed) {
      return null;
    }
    return { id: found.id, reference: `${reference.prefix}-${String(reference.number)}` };
  }

  async createTicket(
    session: LiveSession,
    locale: HcLocale,
    input: Parameters<PortalWrites['createTicket']>[2],
  ): ReturnType<PortalWrites['createTicket']> {
    const scope = scopeOf(session);
    const { brandId, contactId } = session;
    const facts = await readBrandWriteFacts(this.#deps.db, brandId);
    const { shown, fields } = await asJob(this.#deps.db, brandId, JOB.form, async (tx) => ({
      shown: await this.#shownDepartments(tx, scope, locale),
      fields: await this.#fields(tx, brandId, locale),
    }));
    if (shown.length === 0) {
      return { kind: 'unavailable' };
    }

    const errors = new Map<string, WebFormFieldError>();
    // A department the portal does not show is refused, whatever id was posted by hand. One department is implied.
    const department =
      shown.length === 1 && input.department === ''
        ? shown[0]
        : shown.find((candidate) => candidate.id === input.department);
    if (department === undefined) {
      errors.set('department', 'invalid');
    }

    const read = readSubmission(
      fields,
      input.fields,
      input.files,
      facts.contentPolicy,
      session.address,
    );
    for (const [name, error] of read.ok ? [] : read.errors) {
      errors.set(name, error);
    }
    // The bytes behind a declared type are checked too, on the files the shared checks accepted.
    let fileName: string | null = null;
    if (read.ok) {
      for (const file of read.submission.files) {
        if (!bytesMatchMime(file.content, file.contentType)) {
          errors.set('attachments', 'file_type');
          fileName = file.filename;
          break;
        }
      }
    } else if (read.errors.has('attachments')) {
      const checked = checkFiles(input.files, facts.contentPolicy);
      fileName = checked.fileName ?? null;
    }
    if (errors.size > 0 || !read.ok || department === undefined) {
      return { kind: 'invalid', errors, fileName };
    }

    const parent = input.about === null ? null : await this.#aboutOf(scope, input.about);
    const portalPrivate =
      input.private && mayMarkPrivate({ visibility: scope.visibility, accountId: scope.accountId });
    const submissionId = `${contactId}:${keyOf(input.key)}`;
    const sink = this.#deps.sink();
    try {
      const filed = await asJob(this.#deps.db, brandId, JOB.create, async (tx) => {
        if (await this.#blocked(tx, brandId, session.address)) {
          return null;
        }
        const earlier = await this.#deps.filing.alreadyFiled(tx, brandId, submissionId, 'portal');
        if (earlier !== undefined) {
          return earlier;
        }
        const created = await this.#deps.filing.file({
          tx,
          brandId,
          departmentId: department.id,
          departmentReason: 'entry_department',
          locale,
          submissionId,
          submission: read.submission,
          sink,
          portal: { contactId, portalPrivate, parentId: parent?.id ?? null },
        });
        if (parent !== null) {
          await this.#linkFollowUp(tx, brandId, contactId, parent.id, created.ticketId);
        }
        return created;
      });
      return filed === null
        ? { kind: 'unavailable' }
        : { kind: 'created', reference: filed.reference };
    } catch (error) {
      await this.#discard(sink.uploaded);
      if (isUniqueViolation(error)) {
        const winner = await asJob(this.#deps.db, brandId, JOB.create, (tx) =>
          this.#deps.filing.alreadyFiled(tx, brandId, submissionId, 'portal'),
        );
        if (winner !== undefined) {
          return { kind: 'created', reference: winner.reference };
        }
      }
      throw error;
    }
  }

  /** Links the new ticket to the closed one as an emailed reply that continued it is linked (§2.3). */
  async #linkFollowUp(
    tx: DbTransaction,
    brandId: string,
    contactId: string,
    closedId: string,
    createdId: string,
  ): Promise<void> {
    const closed = await this.#deps.tickets.findTicket(tx, closedId);
    const created = await this.#deps.tickets.findTicket(tx, createdId);
    if (closed === undefined || created === undefined) {
      return;
    }
    const locale = await this.#deps.lifecycleReads.localeForContact(tx, brandId, contactId);
    await this.#deps.lifecycle.linkContinuation(
      { tx, brandId, actor: customerActor(contactId), now: this.#now() },
      closed.ticket,
      created.ticket,
      locale,
    );
    await enqueueTicketEvent(tx, brandId, TICKET_EVENTS.updated, {
      ticketId: closed.ticket.id,
      departmentId: closed.ticket.departmentId,
    });
  }

  async #discard(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.#deps.removeObject(key);
      } catch (error) {
        this.#deps.log.warn({ key, err: error }, 'could not remove an orphaned portal upload');
      }
    }
  }
}

const customerActor = (contactId: string): ActivityActor => ({
  actorType: 'customer',
  actorId: contactId,
  via: 'portal',
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The form's key when it is a uuid; otherwise a fresh one, which makes that post its own (no dedupe). */
const keyOf = (posted: string): string => (UUID.test(posted) ? posted.toLowerCase() : randomUUID());
