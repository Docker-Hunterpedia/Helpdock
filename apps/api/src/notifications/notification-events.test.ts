import type { DbTransaction } from '@helpdock/db';
import {
  type NotifyEmailSchedulePayload,
  type NotifyEmailTestPayload,
  type NotifyPushPayload,
  silentLogger,
} from '@helpdock/jobs';
import {
  NOTIFICATION_PREFERENCE_DEFAULTS,
  type NotificationPreferences,
  REALTIME_EVENTS,
  RULE_NOTIFY_EVENT,
  SLA_EVENTS,
  userRoom,
} from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import type { RealtimeBroadcastInput } from '../realtime/broadcast.js';
import { TICKET_ASSIGNED_EVENT, TICKET_EVENTS } from '../tickets/ticket-events.js';
import {
  CONSUMED_EVENTS,
  createBulkUndoneHandler,
  createEmailTestHandler,
  createFanOutHandler,
  createNotificationCreatedHandler,
  createNotificationReadHandler,
  createPushTestHandler,
  NOTIFICATION_EVENTS,
  planFor,
  pushJobId,
  TICKET_ESCALATED_EVENT,
} from './notification-events.js';
import type {
  DeliveryFacts,
  MessageFacts,
  NewNotificationRow,
  NotificationsRepository,
  SubscriptionRow,
  TicketFacts,
} from './notifications.repository.js';
import type { StaffFacts } from './recipients.js';

const BRAND = '0199f4b2-0000-7000-8000-0000000000b1';
const TICKET = '0199f4b2-2222-7000-8000-0000000000aa';
const SUPPORT = '0199f4b2-3333-7000-8000-0000000000d1';
const BILLING = '0199f4b2-3333-7000-8000-0000000000d2';
const TEAM = '0199f4b2-4444-7000-8000-0000000000e1';
const MESSAGE = '0199f4b2-5555-7000-8000-0000000000f1';
const OUTBOX = '0199f4b2-6666-7000-8000-000000000001';
const NOTIFICATION = '0199f4b2-7777-7000-8000-000000000001';
const SUBSCRIPTION = '0199f4b2-8888-7000-8000-000000000001';
const RULE = '0199f4b2-9999-7000-8000-000000000001';
const OPERATION = '0199f4b2-aaaa-7000-8000-000000000001';

const LINA = '0199f4b2-1111-7000-8000-000000000001';
const OMAR = '0199f4b2-1111-7000-8000-000000000002';
const SUE = '0199f4b2-1111-7000-8000-000000000003';
const BO = '0199f4b2-1111-7000-8000-000000000004';

const members: StaffFacts[] = [
  {
    userId: LINA,
    name: 'Lina Haddad',
    email: 'lina@x.test',
    departmentIds: 'all',
    deactivated: false,
  },
  {
    userId: OMAR,
    name: 'Omar Nasser',
    email: 'omar@x.test',
    departmentIds: [SUPPORT],
    deactivated: false,
  },
  {
    userId: SUE,
    name: 'Sue Park',
    email: 'sue@x.test',
    departmentIds: [SUPPORT],
    deactivated: false,
  },
  { userId: BO, name: 'Bo Lind', email: 'bo@x.test', departmentIds: [BILLING], deactivated: false },
];

const ticketFacts = (overrides: Partial<TicketFacts> = {}): TicketFacts => ({
  id: TICKET,
  departmentId: SUPPORT,
  departmentName: 'Support',
  departmentNameAr: null,
  assigneeId: OMAR,
  teamId: TEAM,
  reference: 'HD-1042',
  subject: 'Refund not received',
  priority: 'urgent',
  contactName: 'Mona Khalil',
  ...overrides,
});

interface Fake {
  readonly repository: NotificationsRepository;
  readonly inserted: NewNotificationRow[];
  readonly withdrawn: string[];
}

const fakeRepository = ({
  ticket = ticketFacts(),
  message,
  team = [SUE],
  leads = [LINA],
  preferences = new Map<string, NotificationPreferences>(),
  delivery,
  subscriptions = [],
  alreadyInserted = false,
  undone = false,
}: {
  ticket?: TicketFacts | null;
  message?: MessageFacts;
  team?: string[];
  leads?: string[];
  preferences?: Map<string, NotificationPreferences>;
  delivery?: DeliveryFacts;
  subscriptions?: SubscriptionRow[];
  alreadyInserted?: boolean;
  undone?: boolean;
} = {}): Fake => {
  const inserted: NewNotificationRow[] = [];
  const withdrawn: string[] = [];
  const repository = {
    ticket: async () => ticket ?? undefined,
    message: async () => message,
    members: async () => members,
    teamMemberIds: async (_tx: DbTransaction, teamIds: readonly string[]) =>
      teamIds.length === 0 ? [] : team,
    departmentLeadIds: async () => leads,
    preferencesOf: async () => preferences,
    bulkAssignmentReverted: async () => undone,
    withdrawBulkOperation: async (
      _tx: DbTransaction,
      operationId: string,
      ticketIds: readonly string[],
    ) => {
      withdrawn.push(`${operationId}:${ticketIds.join(',')}`);
      return 1;
    },
    insert: async (_tx: DbTransaction, rows: readonly NewNotificationRow[]) => {
      inserted.push(...rows);
      return alreadyInserted ? [] : rows.map((_row, index) => `notification-${String(index)}`);
    },
    delivery: async () => delivery,
    subscriptionsOf: async () => subscriptions,
    subscription: async (_tx: DbTransaction, id: string) =>
      subscriptions.find((row) => row.id === id),
  } as unknown as NotificationsRepository;

  return { repository, inserted, withdrawn };
};

/** A transaction that records the outbox rows written through it. */
const recordingTx = () => {
  const outbox: { event: string; payload: unknown }[] = [];
  const tx = {
    insert: () => ({
      values: (values: { event: string; payload: unknown }) => {
        outbox.push(values);
        return { returning: async () => [{ id: OUTBOX }] };
      },
    }),
  } as unknown as DbTransaction;

  return { tx, outbox };
};

const fanOut = async (
  event: string,
  payload: Record<string, unknown>,
  fake: Fake = fakeRepository(),
  pushConfigured = false,
) => {
  const { tx, outbox } = recordingTx();
  await createFanOutHandler({
    repository: fake.repository,
    pushConfigured: async () => pushConfigured,
  })({ outboxId: OUTBOX, brandId: BRAND, event, payload, tx, log: silentLogger });

  return { rows: fake.inserted, outbox };
};

const recipientsOf = (rows: readonly NewNotificationRow[]) => rows.map((row) => row.userId);

describe('planFor', () => {
  it('ignores events it does not consume, a staff reply without a message, and non-public replies', () => {
    expect(planFor('ticket.closed', { ticketId: TICKET })).toBeNull();
    expect(planFor(TICKET_EVENTS.replied, { ticketId: TICKET, departmentId: SUPPORT })).toBeNull();
    expect(
      planFor(TICKET_EVENTS.replied, {
        ticketId: TICKET,
        departmentId: SUPPORT,
        messageId: MESSAGE,
        kind: 'ai',
      }),
    ).toBeNull();
    expect(
      planFor(TICKET_EVENTS.noteAdded, { ticketId: TICKET, departmentId: SUPPORT }),
    ).toBeNull();
  });

  it('refuses a malformed payload from another agent rather than guessing', () => {
    expect(() => planFor(SLA_EVENTS.warning, { ticketId: TICKET, clock: 'lunch' })).toThrow();
  });

  it('consumes the eight events of the seam', () => {
    expect(CONSUMED_EVENTS).toEqual([
      'ticket.assigned',
      'ticket.replied',
      'ticket.note_added',
      'sla.warning',
      'sla.breached',
      'ticket.escalated',
      'rule.notify',
      'ticket.snooze_ended',
    ]);
  });

  it('plans a snooze_ended notification with what woke the ticket (M14-02)', () => {
    const plan = planFor('ticket.snooze_ended', {
      ticketId: TICKET,
      departmentId: SUPPORT,
      cause: 'sla',
      snoozedBy: LINA,
    });

    expect(plan).toMatchObject({
      kind: 'snooze_ended',
      ticketId: TICKET,
      actorId: null,
      detail: { wokeBy: 'sla' },
    });
  });

  it('plans an assignment with the bulk edit it was part of (M14-03)', () => {
    const plan = planFor('ticket.assigned', {
      ticketId: TICKET,
      departmentId: SUPPORT,
      assigneeId: OMAR,
      assignedBy: 'person',
      actorId: LINA,
      bulkOperationId: OPERATION,
    });

    expect(plan).toMatchObject({ kind: 'assigned', bulkOperationId: OPERATION });
  });

  it('plans a single assignment with no operation', () => {
    const plan = planFor('ticket.assigned', {
      ticketId: TICKET,
      departmentId: SUPPORT,
      assigneeId: OMAR,
      assignedBy: 'person',
      actorId: LINA,
    });

    expect(plan).toMatchObject({ bulkOperationId: null });
  });

  it('refuses a snooze_ended payload that names no cause', () => {
    expect(() =>
      planFor('ticket.snooze_ended', { ticketId: TICKET, departmentId: SUPPORT, snoozedBy: null }),
    ).toThrow();
  });
});

describe('the fan-out handler', () => {
  const assigned = {
    ticketId: TICKET,
    departmentId: SUPPORT,
    assigneeId: OMAR,
    assignedBy: 'person',
    actorId: LINA,
    bulkOperationId: OPERATION,
  };

  it('stamps a bulk edit’s notification with its operation (M14-03)', async () => {
    const { rows } = await fanOut('ticket.assigned', assigned);

    expect(rows).toEqual([expect.objectContaining({ userId: OMAR, bulkOperationId: OPERATION })]);
  });

  it('makes no notification for an assignment an Undo put back before its event ran', async () => {
    const { rows, outbox } = await fanOut(
      'ticket.assigned',
      assigned,
      fakeRepository({ undone: true }),
    );

    expect(rows).toEqual([]);
    expect(outbox).toEqual([]);
  });

  it('withdraws the notifications of an undone bulk edit', async () => {
    const fake = fakeRepository();
    const { tx } = recordingTx();

    await createBulkUndoneHandler({ repository: fake.repository })({
      outboxId: OUTBOX,
      brandId: BRAND,
      event: 'ticket.bulk_undone',
      payload: { operationId: OPERATION, ticketIds: [TICKET] },
      tx,
      log: silentLogger,
    });

    expect(fake.withdrawn).toEqual([`${OPERATION}:${TICKET}`]);
  });

  it('refuses a withdrawal that names no operation or no ticket', async () => {
    const { tx } = recordingTx();

    await expect(
      createBulkUndoneHandler({ repository: fakeRepository().repository })({
        outboxId: OUTBOX,
        brandId: BRAND,
        event: 'ticket.bulk_undone',
        payload: {},
        tx,
        log: silentLogger,
      }),
    ).rejects.toThrow();
  });

  it('tells the assignee that a snooze ended, and not the person who set it (M14-02)', async () => {
    const { rows } = await fanOut('ticket.snooze_ended', {
      ticketId: TICKET,
      departmentId: SUPPORT,
      cause: 'time',
      snoozedBy: LINA,
    });

    expect(recipientsOf(rows)).toEqual([OMAR]);
    expect(rows[0]).toMatchObject({ kind: 'snooze_ended', detail: { wokeBy: 'time' } });
  });

  it('tells the person who snoozed it when nobody holds the ticket', async () => {
    const { rows } = await fanOut(
      'ticket.snooze_ended',
      { ticketId: TICKET, departmentId: SUPPORT, cause: 'time', snoozedBy: SUE },
      fakeRepository({ ticket: ticketFacts({ assigneeId: null }) }),
    );

    expect(recipientsOf(rows)).toEqual([SUE]);
  });

  it('tells nobody when nobody holds the ticket and the person who snoozed it has gone', async () => {
    const { rows } = await fanOut(
      'ticket.snooze_ended',
      { ticketId: TICKET, departmentId: SUPPORT, cause: 'sla', snoozedBy: null },
      fakeRepository({ ticket: ticketFacts({ assigneeId: null }) }),
    );

    expect(rows).toEqual([]);
  });

  it('tells the new assignee, with who chose and the channels they prefer', async () => {
    const { rows, outbox } = await fanOut(TICKET_ASSIGNED_EVENT, {
      ticketId: TICKET,
      departmentId: SUPPORT,
      assigneeId: OMAR,
      assignedBy: 'person',
      actorId: LINA,
    });

    expect(rows).toEqual([
      {
        brandId: BRAND,
        userId: OMAR,
        ticketId: TICKET,
        messageId: null,
        kind: 'assigned',
        actorId: LINA,
        detail: { assignedBy: 'person' },
        sourceEventId: OUTBOX,
        inApp: true,
        email: true,
        push: false,
        emailState: 'pending',
      },
    ]);
    expect(outbox).toEqual([
      expect.objectContaining({
        event: NOTIFICATION_EVENTS.created,
        payload: { notificationId: 'notification-0' },
      }),
    ]);
  });

  it('tells nobody about assigning a ticket to yourself', async () => {
    const { rows } = await fanOut(TICKET_ASSIGNED_EVENT, {
      ticketId: TICKET,
      departmentId: SUPPORT,
      assigneeId: OMAR,
      assignedBy: 'person',
      actorId: OMAR,
    });

    expect(rows).toEqual([]);
  });

  it('tells the assignee when the contact replies, and nobody when a colleague does', async () => {
    const reply = (authorType: string) =>
      fanOut(
        TICKET_EVENTS.replied,
        { ticketId: TICKET, departmentId: SUPPORT, messageId: MESSAGE, seq: 2, kind: 'public' },
        fakeRepository({
          message: {
            id: MESSAGE,
            kind: 'public',
            authorType,
            authorId: authorType === 'staff' ? LINA : 'contact-1',
            bodyText: 'Any news?',
            channel: 'email',
          },
        }),
      );

    expect(recipientsOf((await reply('contact')).rows)).toEqual([OMAR]);
    expect((await reply('staff')).rows).toEqual([]);
  });

  it('tells everyone a note mentions who can see the ticket, never its author', async () => {
    const { rows } = await fanOut(
      TICKET_EVENTS.noteAdded,
      { ticketId: TICKET, departmentId: SUPPORT, messageId: MESSAGE, seq: 3, kind: 'note' },
      fakeRepository({
        message: {
          id: MESSAGE,
          kind: 'note',
          authorType: 'staff',
          authorId: LINA,
          bodyText: '@Omar @Bo @Lina can you confirm from finance?',
          channel: 'manual',
        },
      }),
    );

    // Bo works Billing and cannot see a Support ticket (DOMAIN-RULES §1.2).
    expect(recipientsOf(rows)).toEqual([OMAR]);
    expect(rows[0]).toMatchObject({ kind: 'mentioned', actorId: LINA, messageId: MESSAGE });
  });

  it('tells the assignee about a warning, with the clock and the step', async () => {
    const { rows } = await fanOut(SLA_EVENTS.warning, {
      ticketId: TICKET,
      clock: 'resolution',
      stepPercent: 80,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        userId: OMAR,
        kind: 'sla_warning',
        detail: { clock: 'resolution', stepPercent: 80 },
        email: false,
      }),
    ]);
  });

  it('tells the team about a breach on a ticket nobody holds', async () => {
    const { rows } = await fanOut(
      SLA_EVENTS.breached,
      { ticketId: TICKET, clock: 'first_response' },
      fakeRepository({ ticket: ticketFacts({ assigneeId: null }) }),
    );

    expect(recipientsOf(rows)).toEqual([SUE]);
  });

  it('tells nobody about a breach on a ticket with neither assignee nor team', async () => {
    const { rows, outbox } = await fanOut(
      SLA_EVENTS.breached,
      { ticketId: TICKET, clock: 'first_response' },
      fakeRepository({ ticket: ticketFacts({ assigneeId: null, teamId: null }) }),
    );

    expect([rows, outbox]).toEqual([[], []]);
  });

  it('tells whoever an escalation names, and falls back to the assignee and team', async () => {
    const named = await fanOut(TICKET_ESCALATED_EVENT, {
      ticketId: TICKET,
      userIds: [LINA],
      teamIds: [TEAM],
      stepPercent: 120,
      clock: 'resolution',
    });
    const unnamed = await fanOut(TICKET_ESCALATED_EVENT, { ticketId: TICKET });

    expect(recipientsOf(named.rows)).toEqual([LINA, SUE]);
    expect(named.rows[0]?.detail).toEqual({ clock: 'resolution', stepPercent: 120 });
    expect(recipientsOf(unnamed.rows)).toEqual([OMAR, SUE]);
  });

  it('tells the Team Leaders an SLA step names, and the people a warning step names', async () => {
    const leads = await fanOut(TICKET_ESCALATED_EVENT, {
      ticketId: TICKET,
      departmentId: SUPPORT,
      clock: 'resolution',
      stepPercent: 100,
      userIds: [],
      teamIds: [],
      departmentLeads: true,
    });
    const warning = await fanOut(SLA_EVENTS.warning, {
      ticketId: TICKET,
      clock: 'resolution',
      stepPercent: 50,
      userIds: [SUE],
      teamIds: [],
      departmentLeads: false,
    });

    expect(recipientsOf(leads.rows)).toEqual([LINA]);
    expect(recipientsOf(warning.rows)).toEqual([SUE]);
  });

  it("tells the recipients a rule's notify action resolved, with its message", async () => {
    const { rows } = await fanOut(RULE_NOTIFY_EVENT, {
      ticketId: TICKET,
      recipients: [OMAR, BO],
      message: 'VIP waiting',
      ruleId: RULE,
    });

    // Bo works Billing, so a Support ticket is not his to hear about.
    expect(recipientsOf(rows)).toEqual([OMAR]);
    expect(rows[0]).toMatchObject({
      kind: 'escalated',
      actorId: null,
      detail: { ruleId: RULE, message: 'VIP waiting' },
    });
  });

  it('writes no row for somebody who turned every channel off', async () => {
    const preferences = new Map([
      [
        OMAR,
        {
          ...NOTIFICATION_PREFERENCE_DEFAULTS,
          sla_warning: { inApp: false, email: false, push: false },
        },
      ],
    ]);
    const { rows } = await fanOut(
      SLA_EVENTS.warning,
      { ticketId: TICKET, clock: 'resolution', stepPercent: 80 },
      fakeRepository({ preferences }),
    );

    expect(rows).toEqual([]);
  });

  it('asks for push only on an install that can send it', async () => {
    const payload = { ticketId: TICKET, clock: 'first_response' };

    expect((await fanOut(SLA_EVENTS.breached, payload, fakeRepository(), true)).rows[0]?.push).toBe(
      true,
    );
    expect(
      (await fanOut(SLA_EVENTS.breached, payload, fakeRepository(), false)).rows[0]?.push,
    ).toBe(false);
  });

  it('does nothing for a ticket that is gone, or a redelivery whose rows exist', async () => {
    const payload = { ticketId: TICKET, clock: 'first_response' };

    expect(
      (await fanOut(SLA_EVENTS.breached, payload, fakeRepository({ ticket: null }))).rows,
    ).toEqual([]);
    expect(
      (await fanOut(SLA_EVENTS.breached, payload, fakeRepository({ alreadyInserted: true })))
        .outbox,
    ).toEqual([]);
  });
});

const delivered = (overrides: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  id: NOTIFICATION,
  kind: 'sla_breached',
  userId: OMAR,
  userName: 'Omar Nasser',
  userEmail: 'omar@x.test',
  userLocale: 'en',
  userDeactivated: false,
  ticketId: TICKET,
  messageId: null,
  actorName: null,
  detail: { clock: 'first_response' },
  inApp: true,
  email: true,
  push: true,
  createdAt: new Date('2026-09-27T10:00:00Z'),
  pausedUntil: null,
  ...overrides,
});

const subscription: SubscriptionRow = {
  id: SUBSCRIPTION,
  userId: OMAR,
  endpoint: 'https://push.example.com/a',
  p256dh: 'key',
  auth: 'auth',
  label: 'Chrome on macOS',
  createdAt: new Date(),
  installed: false,
  lastUsedAt: new Date(),
  sessionFamilyId: null,
};

const NOW = new Date('2026-09-27T10:00:05Z');

const deliver = async (fake: Fake) => {
  const frames: RealtimeBroadcastInput[] = [];
  const emails: [string, NotifyEmailSchedulePayload][] = [];
  const pushes: [string, NotifyPushPayload][] = [];

  await createNotificationCreatedHandler({
    repository: fake.repository,
    broadcast: { emit: async (input) => void frames.push(input) },
    queue: {
      addEmailSchedule: async (jobId, payload) => void emails.push([jobId, payload]),
      addPush: async (jobId, payload) => void pushes.push([jobId, payload]),
      addEmailTest: async () => undefined,
    },
    now: () => NOW,
  })({
    outboxId: OUTBOX,
    brandId: BRAND,
    event: NOTIFICATION_EVENTS.created,
    payload: { notificationId: NOTIFICATION },
    tx: {} as DbTransaction,
    log: silentLogger,
  });

  return { frames, emails, pushes };
};

describe('the notification.created handler', () => {
  it('rings the bell in the recipient room, schedules its email and queues one push per browser', async () => {
    const { frames, emails, pushes } = await deliver(
      fakeRepository({ delivery: delivered(), subscriptions: [subscription] }),
    );

    expect(frames).toEqual([
      {
        rooms: [userRoom(OMAR)],
        event: REALTIME_EVENTS.notificationCreated,
        data: { brandId: BRAND, notificationId: NOTIFICATION },
        seq: null,
      },
    ]);
    expect(emails).toEqual([
      [`notify.email_schedule.${NOTIFICATION}`, { brandId: BRAND, notificationId: NOTIFICATION }],
    ]);
    expect(pushes).toEqual([
      [
        pushJobId(SUBSCRIPTION, NOTIFICATION),
        { brandId: BRAND, subscriptionId: SUBSCRIPTION, notificationId: NOTIFICATION },
      ],
    ]);
  });

  it('pushes nothing while the recipient is paused, and still schedules the email for the pacer to drop', async () => {
    const { frames, emails, pushes } = await deliver(
      fakeRepository({
        delivery: delivered({ pausedUntil: new Date(NOW.getTime() + 60_000) }),
        subscriptions: [subscription],
      }),
    );

    expect(frames).toHaveLength(1);
    expect(emails).toHaveLength(1);
    expect(pushes).toEqual([]);
  });

  it('pushes again once the pause has ended', async () => {
    const { pushes } = await deliver(
      fakeRepository({
        delivery: delivered({ pausedUntil: new Date(NOW.getTime() - 1) }),
        subscriptions: [subscription],
      }),
    );

    expect(pushes).toHaveLength(1);
  });

  it('uses only the channels the row was made with', async () => {
    const { frames, emails, pushes } = await deliver(
      fakeRepository({
        delivery: delivered({ inApp: false, email: false, push: false }),
        subscriptions: [subscription],
      }),
    );

    expect([frames, emails, pushes]).toEqual([[], [], []]);
  });

  it('does nothing for a recipient deactivated since, or a row that is gone', async () => {
    const deactivated = await deliver(
      fakeRepository({ delivery: delivered({ userDeactivated: true }) }),
    );
    const missing = await deliver(fakeRepository());

    expect([deactivated.frames, missing.frames]).toEqual([[], []]);
  });
});

describe('the push test handler', () => {
  const press = async (userId: string) => {
    const pushes: [string, NotifyPushPayload][] = [];
    await createPushTestHandler({
      repository: fakeRepository({ subscriptions: [subscription] }).repository,
      queue: {
        addEmailSchedule: async () => undefined,
        addPush: async (jobId, payload) => void pushes.push([jobId, payload]),
        addEmailTest: async () => undefined,
      },
    })({
      outboxId: OUTBOX,
      brandId: BRAND,
      event: NOTIFICATION_EVENTS.pushTest,
      payload: { userId, subscriptionId: SUBSCRIPTION },
      tx: {} as DbTransaction,
      log: silentLogger,
    });

    return pushes;
  };

  it('pushes to the browser of the person who pressed it', async () => {
    expect(await press(OMAR)).toEqual([
      [
        pushJobId(SUBSCRIPTION, OUTBOX),
        { brandId: BRAND, subscriptionId: SUBSCRIPTION, testId: OUTBOX },
      ],
    ]);
  });

  it('pushes nothing to a browser that has changed hands since', async () => {
    expect(await press(LINA)).toEqual([]);
  });
});

describe('the test email handler (M14-11)', () => {
  const press = async (payload: Record<string, unknown>) => {
    const jobs: [string, NotifyEmailTestPayload][] = [];
    await createEmailTestHandler({
      queue: {
        addEmailSchedule: async () => undefined,
        addPush: async () => undefined,
        addEmailTest: async (jobId, job) => void jobs.push([jobId, job]),
      },
    })({
      outboxId: OUTBOX,
      brandId: BRAND,
      event: NOTIFICATION_EVENTS.emailTest,
      payload,
      tx: {} as DbTransaction,
      log: silentLogger,
    });

    return jobs;
  };

  it('queues one job for the person who pressed, keyed by the press', async () => {
    expect(await press({ userId: OMAR })).toEqual([
      [`notify.email_test.${OUTBOX}`, { brandId: BRAND, userId: OMAR, testId: OUTBOX }],
    ]);
  });

  it('refuses a payload that names no person, rather than guessing one', async () => {
    await expect(press({})).rejects.toThrow();
  });
});

describe('ticket-read bell invalidation', () => {
  it('refreshes the recipient bell on the dedicated read frame', async () => {
    const frames: RealtimeBroadcastInput[] = [];
    await createNotificationReadHandler({
      broadcast: { emit: async (frame) => void frames.push(frame) },
    })({
      outboxId: OUTBOX,
      brandId: BRAND,
      event: NOTIFICATION_EVENTS.read,
      payload: { userId: OMAR, notificationId: NOTIFICATION },
      tx: {} as DbTransaction,
      log: silentLogger,
    });
    expect(frames).toEqual([
      {
        rooms: [userRoom(OMAR)],
        event: REALTIME_EVENTS.notificationRead,
        data: { brandId: BRAND, notificationId: NOTIFICATION },
        seq: null,
      },
    ]);
  });
});
