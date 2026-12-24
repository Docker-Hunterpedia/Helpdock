import type {
  DbTransaction,
  Ticket as TicketRow,
  TicketStatus as TicketStatusRow,
} from '@helpdock/db';
import type { BrandSettings, ReopenPolicy, TicketArrival } from '@helpdock/schemas';
import { DEFAULT_CONTENT_POLICY } from '@helpdock/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalEntryPoint } from '../routing/arrival.js';
import type { ActivityActor } from '../ticket-activity.js';
import { TicketLifecycleHooks } from './hooks.js';
import type { TicketLifecycleRepository } from './lifecycle.repository.js';
import { type LifecycleContext, TicketLifecycleService } from './lifecycle.service.js';
import { TicketLifecycleFailure } from './lifecycle-failure.js';

/**
 * The transitions carried out, with the two repositories stubbed.
 *
 * `transitions.test.ts` proves the table; this proves what the service *does*
 * with each answer — which status it lands on, which hook fires, and which
 * branch of the reopen policy a closed ticket takes. The integration suite then
 * proves the rows really commit.
 *
 * Nothing here mocks `writeTicketActivity` or `enqueueTicketEvent`: they are
 * module functions that write through the transaction, and the stub transaction
 * records what they were asked to insert.
 */

const NOW = new Date('2026-09-19T12:00:00.000Z');
const BRAND = '0199f4b2-0000-7000-8000-0000000000b1';
const DEPARTMENT = '0199f4b2-0000-7000-8000-0000000000d1';
/** Where a customer reply came in; only a continuation records it. */
const INBOUND: ArrivalEntryPoint = { entry: 'widget', entryId: null };

const status = (
  id: string,
  systemState: TicketStatusRow['systemState'],
  overrides: Partial<TicketStatusRow> = {},
): TicketStatusRow =>
  ({
    id,
    brandId: BRAND,
    name: id,
    nameAr: null,
    systemState,
    pausesSla: false,
    awaitingCustomer: false,
    isDefault: systemState === 'open',
    isSystem: true,
    excludedFromReports: false,
    isSpam: false,
    sortOrder: 0,
    color: 'info',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }) as TicketStatusRow;

const OPEN = status('0199f4b2-0000-7000-8000-0000000000a1', 'open');
const AWAITING = status('0199f4b2-0000-7000-8000-0000000000a2', 'on_hold', {
  awaitingCustomer: true,
  pausesSla: true,
  isDefault: false,
});
const CLOSED = status('0199f4b2-0000-7000-8000-0000000000a3', 'closed', { isDefault: false });
const SPAM = status('0199f4b2-0000-7000-8000-0000000000a4', 'closed', {
  isDefault: false,
  excludedFromReports: true,
  isSpam: true,
});

const ticket = (overrides: Partial<TicketRow> = {}): TicketRow =>
  ({
    id: '0199f4b2-0000-7000-8000-000000000001',
    brandId: BRAND,
    departmentId: DEPARTMENT,
    number: 1042,
    prefix: 'HD',
    subject: 'Refund for order 42',
    statusId: OPEN.id,
    priority: 'medium',
    channel: 'email',
    teamId: null,
    assigneeId: null,
    contactId: null,
    parentId: null,
    mergedIntoId: null,
    splitFromId: null,
    firstResponseDueAt: null,
    resolutionDueAt: null,
    slaBreached: false,
    closedAt: null,
    deletedAt: null,
    custom: {},
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }) as TicketRow;

const ACTOR: ActivityActor = { actorType: 'staff', actorId: 'ada', via: 'ui' };

/** Every insert the service made, so a test can ask what it wrote without a database. */
interface Recorder {
  readonly inserts: { table: string; values: unknown }[];
}

const settingsOf = (policy: ReopenPolicy, autoAwait = true): BrandSettings => ({
  autoAwaitOnAgentReply: autoAwait,
  reopenPolicy: policy,
  // M1-10 nested the brand's content policy in `settings`. The lifecycle never
  // reads it; it is here because the whole object is what the column holds.
  contentPolicy: DEFAULT_CONTENT_POLICY,
  customerIdLabel: { en: null, ar: null },
  offerBlockSender: true,
  csatEnabled: true,
  timeTrackingEnabled: false,
  timerStartsWithComposer: false,
  aiCountsAsFirstResponse: true,
  slaCountReopens: false,
  priorityLabels: {},
  portal: { enabled: false, newCustomers: false, departmentIds: 'all' },
});

const harness = (options: {
  readonly statuses?: readonly TicketStatusRow[];
  readonly settings?: BrandSettings;
}) => {
  const recorder: Recorder = { inserts: [] };

  // Enough of Drizzle's builder for the statements the service makes: an
  // activity row, an outbox row (which reads its id back) and a message.
  const tx = {
    insert: (table: object) => ({
      values: (values: unknown) => {
        recorder.inserts.push({ table: tableNameOf(table), values });
        const rows = [{ id: '0199f4b2-0000-7000-8000-00000000000f' }];

        return Object.assign(Promise.resolve(rows), { returning: async () => rows });
      },
    }),
    // M14-17: the spam close reads the brand's required-to-close fields; these
    // tests run with a brand that has none, so the read answers no rows.
    select: () => {
      const rows: unknown[] = [];
      const builder = Object.assign(Promise.resolve(rows), {
        from: () => builder,
        where: () => builder,
        orderBy: () => builder,
      });

      return builder;
    },
  } as unknown as DbTransaction;

  const statuses = options.statuses ?? [OPEN, AWAITING, CLOSED, SPAM];

  const lifecycleRepo = {
    defaultOpenStatus: vi.fn(async () => statuses.find((row) => row.isDefault)),
    awaitingCustomerStatus: vi.fn(async () => statuses.find((row) => row.awaitingCustomer)),
    spamStatus: vi.fn(async () => statuses.find((row) => row.isSpam)),
    closedStatus: vi.fn(async () =>
      statuses.find((row) => row.systemState === 'closed' && !row.isSpam),
    ),
    brandSettings: vi.fn(
      async () => options.settings ?? settingsOf({ kind: 'within_days', days: 7 }),
    ),
    localeForContact: vi.fn(async () => 'en' as const),
    writeAudit: vi.fn(async () => undefined),
  } as unknown as TicketLifecycleRepository;

  const created: TicketRow[] = [];
  const updates: { id: string; values: Record<string, unknown> }[] = [];

  const tickets = {
    updateTicket: vi.fn(async (_tx: DbTransaction, id: string, values: Record<string, unknown>) => {
      updates.push({ id, values });
      return { ...ticket(), id, ...values };
    }),
    insertTicket: vi.fn(async (_tx: DbTransaction, values: Record<string, unknown>) => {
      const row = {
        ...ticket(),
        id: `0199f4b2-0000-7000-8000-00000000010${created.length}`,
        ...values,
      } as TicketRow;
      created.push(row);
      return row;
    }),
    insertMessage: vi.fn(async (_tx: DbTransaction, values: Record<string, unknown>) => {
      recorder.inserts.push({ table: 'ticket_messages', values });
      return values;
    }),
    nextNumber: vi.fn(async () => 1101),
    nextSeq: vi.fn(async () => 1),
  };

  const hooks = new TicketLifecycleHooks();
  const onResolved = vi.spyOn(hooks, 'onResolved');
  const onClosedForCsat = vi.spyOn(hooks, 'onClosedForCsat');
  const onReopened = vi.spyOn(hooks, 'onReopened');

  const service = new TicketLifecycleService(lifecycleRepo, tickets as never, hooks);

  const context: LifecycleContext = { tx, brandId: BRAND, actor: ACTOR, now: NOW };

  return {
    service,
    context,
    recorder,
    updates,
    created,
    tickets,
    hooks: { onResolved, onClosedForCsat, onReopened },
  };
};

/**
 * Which table an insert went to. Drizzle keeps the name behind a symbol, so
 * this reads it the way the ORM's own helpers do rather than guessing from the
 * values — a message and an activity row would otherwise be hard to tell apart.
 */
const tableNameOf = (table: object): string => {
  for (const symbol of Object.getOwnPropertySymbols(table)) {
    const value = (table as Record<symbol, unknown>)[symbol];
    if (typeof value === 'string' && value.length > 0 && !value.startsWith('drizzle')) {
      return value;
    }
  }

  return 'unknown';
};

const messages = (recorder: Recorder): { bodyText: string }[] =>
  recorder.inserts
    .filter((row) => row.table === 'ticket_messages')
    .map((row) => row.values as { bodyText: string });

/** The `ticket.continued` row written on the new ticket, where its arrival is kept. */
const continuation = (
  recorder: Recorder,
  ticketId: string,
): { arrival?: TicketArrival } | undefined =>
  recorder.inserts
    .filter((row) => row.table === 'ticket_activity')
    .map(
      (row) => row.values as { ticketId: string; action: string; to: { arrival?: TicketArrival } },
    )
    .find((row) => row.action === 'ticket.continued' && row.ticketId === ticketId)?.to;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a customer reply to an open-like ticket (§2.2 row 1)', () => {
  it('moves it to the brand’s default open status', async () => {
    const { service, context, updates } = harness({});

    const landing = await service.onCustomerReply(context, ticket(), AWAITING, INBOUND);

    expect(landing.continued).toBe(false);
    expect(landing.status.id).toBe(OPEN.id);
    expect(updates[0]?.values).toMatchObject({ statusId: OPEN.id, closedAt: null });
  });

  // #361: a status moved into a closed state closes its tickets in batches, so
  // for a while a ticket in it has no closed_at. The reply decides by closed_at.
  it('treats a ticket a status-state close has not reached as open', async () => {
    const { service, context, updates } = harness({});

    const landing = await service.onCustomerReply(
      context,
      ticket({ closedAt: null }),
      CLOSED,
      INBOUND,
    );

    expect(landing.continued).toBe(false);
    expect(landing.status.id).toBe(OPEN.id);
    expect(updates[0]?.values).toMatchObject({ statusId: OPEN.id, closedAt: null });
  });

  // Deleting a status leaves closed_at on the tickets it moves to Open.
  it('treats an open-status ticket with a leftover closed_at as open', async () => {
    const { service, context } = harness({});

    const landing = await service.onCustomerReply(
      context,
      ticket({ closedAt: new Date('2020-01-01T00:00:00.000Z') }),
      AWAITING,
      INBOUND,
    );

    expect(landing.continued).toBe(false);
    expect(landing.status.id).toBe(OPEN.id);
  });

  it('writes nothing when the ticket is already in that status', async () => {
    const { service, context, updates } = harness({});

    const landing = await service.onCustomerReply(context, ticket(), OPEN, INBOUND);

    expect(landing.status.id).toBe(OPEN.id);
    expect(updates).toHaveLength(0);
  });

  it('refuses on a ticket that was merged away', async () => {
    const { service, context } = harness({});

    await expect(
      service.onCustomerReply(context, ticket({ mergedIntoId: 'primary' }), OPEN, INBOUND),
    ).rejects.toBeInstanceOf(TicketLifecycleFailure);
  });
});

describe('a customer reply to a closed ticket (§2.2 row 5, §2.3)', () => {
  it('reopens it inside the window, and restarts the clocks', async () => {
    const { service, context, hooks, updates } = harness({
      settings: settingsOf({ kind: 'within_days', days: 7 }),
    });

    const landing = await service.onCustomerReply(
      context,
      ticket({ closedAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000) }),
      CLOSED,
      INBOUND,
    );

    expect(landing.continued).toBe(false);
    expect(updates[0]?.values).toMatchObject({ statusId: OPEN.id, closedAt: null });
    expect(hooks.onReopened).toHaveBeenCalledTimes(1);
  });

  it('creates a linked ticket past the window, with a system message on each side', async () => {
    const { service, context, created, recorder, hooks } = harness({
      settings: settingsOf({ kind: 'within_days', days: 7 }),
    });

    const closed = ticket({ closedAt: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000) });
    const landing = await service.onCustomerReply(context, closed, CLOSED, INBOUND);

    expect(landing.continued).toBe(true);
    expect(created[0]).toMatchObject({ parentId: closed.id, statusId: OPEN.id });
    // Neither clock restarts: the old ticket stays closed and the new one is new.
    expect(hooks.onReopened).not.toHaveBeenCalled();

    const written = messages(recorder).map((row) => row.bodyText);
    expect(written).toEqual(['Continued from HD-1042', 'Continued in HD-1101']);
  });

  it("records the continuation as arriving where the reply came in, in the closed ticket's department", async () => {
    const { service, context, recorder } = harness({ settings: settingsOf({ kind: 'never' }) });

    const landing = await service.onCustomerReply(context, ticket({ closedAt: NOW }), CLOSED, {
      entry: 'mailbox',
      entryId: 'billing-mailbox',
      address: 'billing@acme.test',
    });

    expect(continuation(recorder, landing.ticket.id)?.arrival).toEqual({
      entry: 'mailbox',
      entryId: 'billing-mailbox',
      address: 'billing@acme.test',
      departmentId: DEPARTMENT,
      reason: 'continued_from',
    });
  });

  it('never reopens under `never`', async () => {
    const { service, context } = harness({ settings: settingsOf({ kind: 'never' }) });

    const landing = await service.onCustomerReply(
      context,
      ticket({ closedAt: NOW }),
      CLOSED,
      INBOUND,
    );

    expect(landing.continued).toBe(true);
  });

  it('always reopens under `always`, however old the ticket is', async () => {
    const { service, context } = harness({ settings: settingsOf({ kind: 'always' }) });

    const landing = await service.onCustomerReply(
      context,
      ticket({ closedAt: new Date('2020-01-01T00:00:00.000Z') }),
      CLOSED,
      INBOUND,
    );

    expect(landing.continued).toBe(false);
  });

  it('writes both halves of the pair, and only those two', async () => {
    const { service, context, recorder } = harness({ settings: settingsOf({ kind: 'never' }) });

    await service.onCustomerReply(context, ticket({ closedAt: NOW }), CLOSED, INBOUND);

    // The customer's own message is written by the message path afterwards, so
    // the lifecycle leaves exactly the two system rows §2.3 names.
    expect(messages(recorder)).toHaveLength(2);
  });
});

describe('an agent public reply (§2.2 row 2)', () => {
  it('moves an open ticket to Awaiting customer when the toggle is on', async () => {
    const { service, context, updates } = harness({});

    const next = await service.onAgentPublicReply(context, ticket(), OPEN);

    expect(next.id).toBe(AWAITING.id);
    expect(updates[0]?.values).toMatchObject({ statusId: AWAITING.id });
  });

  it('leaves the ticket alone when the toggle is off', async () => {
    const { service, context, updates } = harness({
      settings: settingsOf({ kind: 'within_days', days: 7 }, false),
    });

    const next = await service.onAgentPublicReply(context, ticket(), OPEN);

    expect(next.id).toBe(OPEN.id);
    expect(updates).toHaveLength(0);
  });

  // §2.2 gives the row to `open` alone: a ticket on hold or escalated is
  // somewhere deliberate, and a reply does not move it.
  it.each([
    [AWAITING, null],
    [CLOSED, NOW],
  ])('leaves a %s ticket alone', async (current, closedAt) => {
    const { service, context, updates } = harness({});

    const next = await service.onAgentPublicReply(context, ticket({ closedAt }), current);

    expect(next.id).toBe(current.id);
    expect(updates).toHaveLength(0);
  });

  it('leaves the ticket alone when the brand has no awaiting-customer status', async () => {
    const { service, context, updates } = harness({ statuses: [OPEN, CLOSED] });

    const next = await service.onAgentPublicReply(context, ticket(), OPEN);

    expect(next.id).toBe(OPEN.id);
    expect(updates).toHaveLength(0);
  });
});

describe('closing (§2.2 row 4)', () => {
  it('fires the resolution hook and schedules a survey', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(context, ticket({ closedAt: NOW }), CLOSED);

    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).toHaveBeenCalledTimes(1);
  });

  it('asks for the survey after the Undo window when a bulk edit closed it (M14-03)', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(
      { ...context, actor: { ...context.actor, via: 'bulk' } },
      ticket({ closedAt: NOW }),
      CLOSED,
    );

    expect(hooks.onClosedForCsat).toHaveBeenCalledWith(
      context.tx,
      expect.objectContaining({ csatDelayMs: 60_000 }),
    );
  });

  it('asks for no survey when an Undo closes a ticket again (M14-03)', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(
      { ...context, actor: { ...context.actor, via: 'bulk_undo' } },
      ticket({ closedAt: NOW }),
      CLOSED,
    );

    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).not.toHaveBeenCalled();
  });

  it('asks for no delay on a close made any other way', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(context, ticket({ closedAt: NOW }), CLOSED);

    expect(hooks.onClosedForCsat).toHaveBeenCalledWith(
      context.tx,
      expect.not.objectContaining({ csatDelayMs: expect.anything() }),
    );
  });

  it('skips the survey for a status excluded from reports, such as Spam', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(context, ticket({ closedAt: NOW }), SPAM);

    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).not.toHaveBeenCalled();
  });

  it('skips the survey for a ticket merged into another', async () => {
    const { service, context, hooks } = harness({});

    await service.onClosed(context, ticket({ closedAt: NOW, mergedIntoId: 'primary' }), CLOSED);

    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).not.toHaveBeenCalled();
  });
});

describe('soft deletion (§2.2 row 9)', () => {
  it('stamps deleted_at and audits it', async () => {
    const { service, context, updates } = harness({});

    await service.softDelete(context, ticket(), OPEN);

    expect(updates[0]?.values).toMatchObject({ deletedAt: NOW });
  });

  it('refuses to delete a ticket that is already deleted', async () => {
    const { service, context } = harness({});

    await expect(
      service.softDelete(context, ticket({ deletedAt: NOW }), OPEN),
    ).rejects.toBeInstanceOf(TicketLifecycleFailure);
  });
});

describe('marking as spam (§2.2 row 7, M1-11)', () => {
  const events = (recorder: Recorder): unknown[] =>
    recorder.inserts
      .filter((row) => row.table === 'outbox')
      .map((row) => (row.values as { event: string }).event);

  const actions = (recorder: Recorder): unknown[] =>
    recorder.inserts
      .filter((row) => row.table === 'ticket_activity')
      .map((row) => (row.values as { action: string }).action);

  it('closes an open ticket into Spam, stops the clock and schedules no survey', async () => {
    const { service, context, updates, recorder, hooks } = harness({});

    const result = await service.markSpam(context, ticket(), OPEN);

    expect(result).toMatchObject({ changed: true, status: SPAM });
    expect(updates[0]?.values).toEqual({ statusId: SPAM.id, closedAt: NOW });
    expect(actions(recorder)).toEqual(['ticket.status.changed', 'ticket.marked_spam']);
    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).not.toHaveBeenCalled();
    // Never `ticket.closed`, which a survey or an auto-responder would act on.
    expect(events(recorder)).toEqual(['ticket.status_changed', 'ticket.spam']);
  });

  it('keeps closed_at on a ticket that was already closed, and fires no close hook', async () => {
    const closedAt = new Date('2026-09-01T00:00:00.000Z');
    const { service, context, updates, hooks } = harness({});

    await service.markSpam(context, ticket({ statusId: CLOSED.id, closedAt }), CLOSED);

    expect(updates[0]?.values).toEqual({ statusId: SPAM.id, closedAt });
    expect(hooks.onResolved).not.toHaveBeenCalled();
  });

  it('writes nothing for a ticket that is already spam', async () => {
    const { service, context, recorder } = harness({});

    const result = await service.markSpam(context, ticket({ statusId: SPAM.id }), SPAM);

    expect(result.changed).toBe(false);
    expect(recorder.inserts).toEqual([]);
  });

  it('refuses a merged ticket, whose state belongs to the primary', async () => {
    const { service, context } = harness({});

    await expect(
      service.markSpam(context, ticket({ mergedIntoId: 'primary' }), OPEN),
    ).rejects.toMatchObject({ reason: 'ticket-merged' });
  });

  it('answers 409 for a brand that has no Spam status', async () => {
    const { service, context } = harness({ statuses: [OPEN, CLOSED] });

    await expect(service.markSpam(context, ticket(), OPEN)).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('"Not spam" (M1-11)', () => {
  it('reopens the ticket to the default open status and restarts the clocks', async () => {
    const { service, context, updates, hooks, recorder } = harness({});

    const landed = await service.unmarkSpam(
      context,
      ticket({ statusId: SPAM.id, closedAt: NOW }),
      SPAM,
    );

    expect(landed.status).toBe(OPEN);
    expect(updates[0]?.values).toEqual({ statusId: OPEN.id, closedAt: null });
    expect(hooks.onReopened).toHaveBeenCalledTimes(1);
    expect(
      recorder.inserts
        .filter((row) => row.table === 'ticket_activity')
        .map((row) => (row.values as { action: string }).action),
    ).toContain('ticket.unmarked_spam');
  });

  it('refuses a ticket that is closed but not spam', async () => {
    const { service, context } = harness({});

    await expect(
      service.unmarkSpam(context, ticket({ statusId: CLOSED.id, closedAt: NOW }), CLOSED),
    ).rejects.toMatchObject({ reason: 'ticket-not-spam' });
  });

  it('refuses a ticket that is not closed at all, before asking about spam', async () => {
    const { service, context } = harness({});

    await expect(service.unmarkSpam(context, ticket(), OPEN)).rejects.toMatchObject({
      reason: 'ticket-not-closed',
    });
  });
});

describe('a customer solving their own ticket in the portal (M21-04)', () => {
  const CUSTOMER: ActivityActor = { actorType: 'customer', actorId: 'contact-1', via: 'portal' };
  const rows = (recorder: Recorder, table: string) =>
    recorder.inserts
      .filter((row) => row.table === table)
      .map((row) => row.values as Record<string, unknown>);

  it('closes into the Closed status as a close of §2.2 row 4, attributed to the customer', async () => {
    const { service, context, updates, recorder, hooks } = harness({});

    const result = await service.closeByCustomer({ ...context, actor: CUSTOMER }, ticket(), OPEN);

    expect(result).toMatchObject({ changed: true, status: CLOSED });
    expect(updates[0]?.values).toEqual({ statusId: CLOSED.id, closedAt: NOW });
    // One activity row, the close, not a status change as well: the thread says it once.
    const activity = rows(recorder, 'ticket_activity');
    expect(activity.map((row) => row.action)).toEqual(['ticket.closed']);
    expect(activity[0]).toMatchObject({
      actorType: 'customer',
      actorId: 'contact-1',
      via: 'portal',
    });
    // The status webhook (M21-09) goes out beside the close, as for a status change by staff.
    const events = rows(recorder, 'outbox');
    expect(events.map((row) => row.event)).toEqual(['ticket.closed', 'ticket.status_changed']);
    expect(events[1]?.payload).toMatchObject({
      previousStatusId: OPEN.id,
      statusId: CLOSED.id,
    });
    // The resolution clock stops and the survey is asked for, as for any close.
    expect(hooks.onResolved).toHaveBeenCalledTimes(1);
    expect(hooks.onClosedForCsat).toHaveBeenCalledTimes(1);
  });

  it('closes a ticket waiting on the customer too', async () => {
    const { service, context } = harness({});
    const result = await service.closeByCustomer(
      { ...context, actor: CUSTOMER },
      ticket({ statusId: AWAITING.id }),
      AWAITING,
    );
    expect(result.status).toBe(CLOSED);
  });

  it('leaves a ticket that is already closed as it is', async () => {
    const { service, context, updates, recorder } = harness({});
    const closedAt = new Date('2026-09-01T00:00:00.000Z');

    const result = await service.closeByCustomer(
      { ...context, actor: CUSTOMER },
      ticket({ statusId: CLOSED.id, closedAt }),
      CLOSED,
    );

    expect(result.changed).toBe(false);
    expect(updates).toHaveLength(0);
    expect(recorder.inserts).toHaveLength(0);
  });

  it('refuses a ticket that was merged away or deleted', async () => {
    const { service, context } = harness({});
    await expect(
      service.closeByCustomer({ ...context, actor: CUSTOMER }, ticket({ mergedIntoId: 'x' }), OPEN),
    ).rejects.toBeInstanceOf(TicketLifecycleFailure);
    await expect(
      service.closeByCustomer({ ...context, actor: CUSTOMER }, ticket({ deletedAt: NOW }), OPEN),
    ).rejects.toBeInstanceOf(TicketLifecycleFailure);
  });

  it('answers 409 for a brand that has no Closed status', async () => {
    const { service, context } = harness({ statuses: [OPEN, SPAM] });
    await expect(
      service.closeByCustomer({ ...context, actor: CUSTOMER }, ticket(), OPEN),
    ).rejects.toThrow('This brand has no Closed status');
  });
});

describe('linking a follow-up ticket to a closed one (M21-04)', () => {
  const closed = ticket({ statusId: CLOSED.id, closedAt: NOW });
  const created = ticket({ id: '0199f4b2-0000-7000-8000-000000000002', number: 1101 });

  it('writes the two halves of the pair and the activity on both, and no arrival without a door', async () => {
    const { service, context, recorder } = harness({});

    await service.linkContinuation(context, closed, created, 'en');

    expect(messages(recorder).map((message) => message.bodyText)).toEqual([
      'Continued from HD-1042',
      'Continued in HD-1101',
    ]);
    expect(continuation(recorder, created.id)).toEqual({ ticketId: created.id });
    expect(continuation(recorder, closed.id)).toEqual({ ticketId: created.id });
  });

  it('records the door when one is given, as a continuation does', async () => {
    const { service, context, recorder } = harness({});

    await service.linkContinuation(context, closed, created, 'en', INBOUND);

    expect(continuation(recorder, created.id)?.arrival).toMatchObject({
      entry: 'widget',
      reason: 'continued_from',
    });
  });
});
