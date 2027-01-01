import { decodeMasterKey, type Env } from '@helpdock/config';
import {
  brands,
  createDb,
  type Db,
  type DbHandle,
  departments,
  notifications,
  outbox,
  pushSubscriptions,
  seedBrandStatuses,
  ticketMessages,
  userBrandRoles,
  users,
  uuidv7,
  withSystem,
} from '@helpdock/db';
import {
  enqueueOutbox,
  type NotifyEmailSchedulePayload,
  type NotifyPushPayload,
  silentLogger,
} from '@helpdock/jobs';
import {
  NOTIFICATION_PREFERENCE_DEFAULTS,
  NOTIFICATION_SOUND_DEFAULTS,
  type NotificationList,
  type NotificationPreferencesView,
  type PushSubscriptionView,
  REALTIME_EVENTS,
  type TicketDetail,
  userRoom,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { Job } from 'bullmq';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../auth/password.js';
import {
  PUSH_EFFECT_OF_REVOCATION,
  type RevocationReason,
} from '../auth/session/push-revocation.js';
import { SessionService } from '../auth/session/session.service.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import type { RealtimeBroadcastInput } from '../realtime/broadcast.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { signInForTest, signInResponseForTest } from '../testing/staff-sign-in.js';
import { createPushHandler } from './delivery.js';
import {
  CONSUMED_EVENTS,
  createFanOutHandler,
  createNotificationCreatedHandler,
  NOTIFICATION_EVENTS,
} from './notification-events.js';
import { NotificationsRepository } from './notifications.repository.js';

/**
 * M3-07 against a real Postgres and Redis, over real sessions.
 *
 * The unit suites prove who is told from values. This proves what only exists
 * with a database under it: that a ticket change leaves the event, that the
 * fan-out writes rows the owner policy keeps to their recipient, that the
 * panel hides a ticket its reader cannot see, and that one notification is one
 * email however often its job runs (DOMAIN-RULES §6).
 *
 * The SLA engine and the rules engine are other deliverables, so their events
 * are written here by hand, under the names the seam agrees.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 31).toString('base64');
const PASSWORD = 'an agent password';
const CONTAINER_STARTUP_MS = 120_000;

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the M3-07 integration tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

interface Person {
  readonly id: string;
  readonly email: string;
  token: string;
}

describe.skipIf(!hasDocker)('notifications', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;

  let support: string;
  let billing: string;
  /** An Agent of Support. */
  let sam: Person;
  /** An Agent of Billing only. */
  let bo: Person;
  /** The install admin. */
  let ada: Person;

  const repository = new NotificationsRepository();
  const frames: RealtimeBroadcastInput[] = [];
  const emailJobs: NotifyEmailSchedulePayload[] = [];
  const pushJobs: NotifyPushPayload[] = [];
  const handled = new Set<string>();

  const envFor = (): Env =>
    ({
      APP_URL: 'https://support.example.com',
      APP_ROLE: 'api',
      APP_MASTER_KEY: MASTER_KEY,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: 0,
      TRUST_PROXY: false,
      DATABASE_URL: `postgres://helpdock_app:${APP_ROLE_PASSWORD}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      DATABASE_MIGRATION_URL: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      REDIS_URL: redisContainer.getConnectionUrl(),
      S3_ENDPOINT: 'http://minio:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'helpdock',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_FORCE_PATH_STYLE: true,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      CLAMAV_PORT: 3310,
      ADMIN_DIST_DIR: 'apps/admin/dist',
      OUTBOUND_ALLOW_CIDRS: [],
    }) as Env;

  const call = <T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    who: Person,
    payload?: unknown,
  ): Promise<{ status: number; body: T }> =>
    app
      .inject({
        method,
        url: path,
        headers: {
          authorization: `Bearer ${who.token}`,
          ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      })
      .then((response) => ({
        status: response.statusCode,
        body: (response.body === '' ? undefined : response.json()) as T,
      }));

  const brandPath = () => `/api/brands/${seeded.brandId}`;

  const signIn = (email: string, password: string): Promise<string> =>
    signInForTest(app, { email, password });

  const addPerson = async (db: Db, name: string): Promise<Person> => {
    const masterKey = decodeMasterKey(MASTER_KEY);
    /* c8 ignore next 3 -- the constant above is 32 bytes. */
    if (masterKey === undefined) {
      throw new Error('the test master key is not 32 bytes of base64');
    }
    const id = uuidv7();
    const email = `${name.toLowerCase()}-${id}@helpdock.test`;
    await db.insert(users).values({
      id,
      email,
      name,
      status: 'active',
      passwordHash: await new PasswordHasher(masterKey).hash(PASSWORD),
    });

    return { id, email, token: '' };
  };

  const createTicket = async (body: Record<string, unknown> = {}): Promise<TicketDetail> => {
    const response = await call<TicketDetail>('POST', `${brandPath()}/tickets`, ada, {
      subject: 'Refund for order 42',
      bodyHtml: '<p>Where is my refund?</p>',
      departmentId: support,
      ...body,
    });
    expect(response.status).toBe(201);

    return response.body;
  };

  /**
   * What the worker does with the outbox, for the two hops this module owns:
   * every consumed event not yet handled goes through the fan-out, then every
   * `notification.created` through delivery. The relay and BullMQ are M0's and
   * proved there.
   */
  const drain = async (brandId = seeded.brandId): Promise<void> => {
    const fanOut = createFanOutHandler({ repository, pushConfigured: async () => false });
    const created = createNotificationCreatedHandler({
      repository,
      broadcast: { emit: async (input) => void frames.push(input) },
      queue: {
        addEmailSchedule: async (_jobId, payload) => void emailJobs.push(payload),
        addPush: async (_jobId, payload) => void pushJobs.push(payload),
        addEmailTest: async () => undefined,
      },
    });

    for (const events of [[...CONSUMED_EVENTS], [NOTIFICATION_EVENTS.created]]) {
      const rows = await withSystem(runtime.db, brandId, (tx) =>
        tx
          .select()
          .from(outbox)
          .where(inArray(outbox.event, events))
          .orderBy(asc(outbox.createdAt), asc(outbox.id)),
      );
      for (const row of rows.filter((candidate) => !handled.has(candidate.id))) {
        handled.add(row.id);
        await withSystem(runtime.db, brandId, (tx) =>
          (row.event === NOTIFICATION_EVENTS.created ? created : fanOut)({
            outboxId: row.id,
            brandId: row.brandId,
            event: row.event,
            payload: row.payload,
            tx,
            log: silentLogger,
          }),
        );
      }
    }
  };

  const emit = async (event: string, payload: Record<string, unknown>): Promise<void> => {
    await withSystem(runtime.db, seeded.brandId, (tx) =>
      enqueueOutbox(tx, { brandId: seeded.brandId, event, payload }),
    );
  };

  const panelOf = async (who: Person, filter = 'all') => {
    const response = await call<NotificationList>(
      'GET',
      `${brandPath()}/notifications?filter=${filter}`,
      who,
    );
    expect(response.status).toBe(200);

    return response.body;
  };

  const rowsFor = (userId: string) =>
    withSystem(runtime.db, seeded.brandId, (tx) =>
      tx.select().from(notifications).where(eq(notifications.userId, userId)),
    );

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
      new RedisContainer(REDIS_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
    ]);

    owner = createDb({ url: postgres.getConnectionUri(), max: 2 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));

    runtime = await createRuntime({
      env: envFor(),
      logger: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
    });
    app = await createApiApp({ runtime });
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });

    ada = { id: seeded.userId, email: seeded.email, token: '' };
    sam = await addPerson(runtime.db, 'Sam');
    bo = await addPerson(runtime.db, 'Bo');

    await withSystem(runtime.db, seeded.brandId, async (tx) => {
      const created = await tx
        .insert(departments)
        .values([
          { brandId: seeded.brandId, name: 'Support' },
          { brandId: seeded.brandId, name: 'Billing', nameAr: 'الفوترة' },
        ])
        .returning({ id: departments.id, name: departments.name });
      support = created.find((row) => row.name === 'Support')?.id ?? '';
      billing = created.find((row) => row.name === 'Billing')?.id ?? '';

      await tx.insert(userBrandRoles).values([
        { userId: sam.id, brandId: seeded.brandId, role: 'agent', departmentIds: [support] },
        { userId: bo.id, brandId: seeded.brandId, role: 'agent', departmentIds: [billing] },
      ]);
    });

    ada.token = await signIn(seeded.email, seeded.password);
    sam.token = await signIn(sam.email, PASSWORD);
    bo.token = await signIn(bo.email, PASSWORD);
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('assignment', () => {
    let ticketId: string;

    it('tells the person a ticket is given to, in the bell and nowhere else', async () => {
      ticketId = (await createTicket({ assigneeId: sam.id })).ticket.id;
      await drain();

      const panel = await panelOf(sam);
      expect(panel.unreadCount).toBe(1);
      expect(panel.items).toEqual([
        expect.objectContaining({
          kind: 'assigned',
          ticketId,
          subject: 'Refund for order 42',
          departmentName: 'Support',
          actorName: expect.any(String),
          detail: { assignedBy: 'person' },
          readAt: null,
        }),
      ]);
      expect(frames).toContainEqual({
        rooms: [userRoom(sam.id)],
        event: REALTIME_EVENTS.notificationCreated,
        data: { brandId: seeded.brandId, notificationId: panel.items[0]?.id },
        seq: null,
      });
      // Nobody else hears about it — the Admin who assigned it included.
      expect((await panelOf(ada)).items).toEqual([]);
      expect((await panelOf(bo)).items).toEqual([]);
    });

    it('keeps one person’s notification from everyone else, even an Admin', async () => {
      const [mine] = (await panelOf(sam)).items;
      const foreign = await call('POST', `${brandPath()}/notifications/${mine?.id}/read`, ada);

      expect(foreign.status).toBe(404);
    });

    it('marks one read, and then all of them', async () => {
      const [mine] = (await panelOf(sam)).items;

      expect(
        (await call('POST', `${brandPath()}/notifications/${mine?.id}/read`, sam)).status,
      ).toBe(204);
      expect((await panelOf(sam, 'unread')).items).toEqual([]);

      await emit('sla.warning', { ticketId, clock: 'resolution', stepPercent: 80 });
      await drain();
      expect((await panelOf(sam)).unreadCount).toBe(1);

      expect((await call('POST', `${brandPath()}/notifications/read-all`, sam)).status).toBe(204);
      expect((await panelOf(sam)).unreadCount).toBe(0);
    });

    it('writes one row per recipient however often the event is delivered', async () => {
      const before = (await rowsFor(sam.id)).length;
      handled.clear();
      await drain();

      expect((await rowsFor(sam.id)).length).toBe(before);
    });
  });

  describe('mentions', () => {
    it('tells whoever a note names who can see the ticket, and quotes it', async () => {
      const ticket = (await createTicket()).ticket;
      const note = await call('POST', `${brandPath()}/tickets/${ticket.id}/messages`, ada, {
        kind: 'note',
        bodyHtml: '<p>@Sam and @Bo, can you confirm from finance?</p>',
      });
      expect(note.status).toBe(201);
      await drain();

      const [mention] = (await panelOf(sam)).items;
      expect(mention).toMatchObject({
        kind: 'mentioned',
        ticketId: ticket.id,
        excerpt: '@Sam and @Bo, can you confirm from finance?',
      });
      // Bo works Billing and cannot see a Support ticket (DOMAIN-RULES §1.2).
      expect((await panelOf(bo)).items).toEqual([]);
    });

    describe('the @ picker (M14-15)', () => {
      interface Candidates {
        readonly candidates: readonly { userId: string; name: string; handle: string }[];
      }

      it('lists only people who can see the ticket’s department, never the writer or an email', async () => {
        const ticket = (await createTicket()).ticket;
        const path = `${brandPath()}/tickets/${ticket.id}/mention-candidates`;

        const asAda = await call<Candidates>('GET', path, ada);
        expect(asAda.status).toBe(200);
        // Sam works Support; Bo works Billing only and is never offered here.
        expect(asAda.body.candidates.map((row) => row.userId)).toEqual([sam.id]);
        expect(JSON.stringify(asAda.body)).not.toContain('@helpdock.test');

        const asSam = await call<Candidates>('GET', path, sam);
        expect(asSam.body.candidates.map((row) => row.userId)).toEqual([ada.id]);
      });

      it('narrows by what is typed and answers 404 for a ticket the reader cannot see', async () => {
        const ticket = (await createTicket()).ticket;
        const path = `${brandPath()}/tickets/${ticket.id}/mention-candidates`;

        expect((await call<Candidates>('GET', `${path}?q=zzz`, ada)).body.candidates).toEqual([]);
        expect((await call<Candidates>('GET', `${path}?q=SA`, ada)).body.candidates).toHaveLength(
          1,
        );
        // Bo cannot see a Support ticket at all.
        expect((await call('GET', path, bo)).status).toBe(404);
      });

      it('offers a handle that notifies exactly the person it names', async () => {
        const ticket = (await createTicket()).ticket;
        const offered = await call<Candidates>(
          'GET',
          `${brandPath()}/tickets/${ticket.id}/mention-candidates?q=sam`,
          ada,
        );
        const handle = offered.body.candidates[0]?.handle ?? '';
        expect(handle).not.toBe('');

        await call('POST', `${brandPath()}/tickets/${ticket.id}/messages`, ada, {
          kind: 'note',
          bodyHtml: `<p>@${handle} please take a look</p>`,
        });
        await drain();

        const items = (await panelOf(sam)).items.filter((item) => item.ticketId === ticket.id);
        expect(items.map((item) => item.kind)).toEqual(['mentioned']);
        // Only the person the picker named was told: not the writer, not Billing's Bo.
        for (const other of [ada, bo]) {
          const theirs = (await panelOf(other)).items.filter((item) => item.ticketId === ticket.id);
          expect(theirs).toEqual([]);
        }
      });

      it('leaves out two people with one name when no spelling is theirs alone, and notifies neither', async () => {
        const twins = [
          await addPerson(runtime.db, 'Twin Person'),
          await addPerson(runtime.db, 'Twin Person'),
        ];
        await withSystem(runtime.db, seeded.brandId, (tx) =>
          tx.insert(userBrandRoles).values(
            twins.map((twin) => ({
              userId: twin.id,
              brandId: seeded.brandId,
              role: 'agent' as const,
              departmentIds: [billing],
            })),
          ),
        );
        const ticket = (await createTicket({ departmentId: billing })).ticket;

        // Their whole name and first name are shared, and the fixture’s address
        // has a space in its name part, so no spelling is a handle: better a
        // missing row than text that tells the wrong colleague.
        const response = await call<Candidates>(
          'GET',
          `${brandPath()}/tickets/${ticket.id}/mention-candidates?q=twin`,
          ada,
        );
        expect(response.body.candidates).toEqual([]);

        await call('POST', `${brandPath()}/tickets/${ticket.id}/messages`, ada, {
          kind: 'note',
          bodyHtml: '<p>@Twin and @TwinPerson, please look</p>',
        });
        await drain();
        for (const twin of twins) {
          expect((await rowsFor(twin.id)).filter((row) => row.ticketId === ticket.id)).toEqual([]);
        }
      });
    });
  });

  describe('replies', () => {
    it('tells the assignee when the contact answers', async () => {
      const ticket = (await createTicket({ assigneeId: sam.id })).ticket;
      const messageId = uuidv7();
      await withSystem(runtime.db, seeded.brandId, async (tx) => {
        await tx.insert(ticketMessages).values({
          id: messageId,
          brandId: seeded.brandId,
          ticketId: ticket.id,
          departmentId: support,
          seq: 2,
          kind: 'public',
          authorType: 'contact',
          authorId: uuidv7(),
          bodyHtml: '<p>Any news?</p>',
          bodyText: 'Any news?',
          channel: 'email',
        });
        await enqueueOutbox(tx, {
          brandId: seeded.brandId,
          event: 'ticket.replied',
          payload: {
            ticketId: ticket.id,
            departmentId: support,
            messageId,
            seq: 2,
            kind: 'public',
          },
        });
      });
      await drain();

      expect((await panelOf(sam)).items[0]).toMatchObject({
        kind: 'replied',
        excerpt: 'Any news?',
        messageChannel: 'email',
      });
    });
  });

  describe('SLA and escalation, from the events the SLA engine writes', () => {
    it('tells the team about a breach nobody holds, and follows each member’s settings', async () => {
      const ticket = (await createTicket({ departmentId: billing })).ticket;
      const turnedOff = {
        ...NOTIFICATION_PREFERENCE_DEFAULTS,
        escalated: { inApp: false, email: true, push: false },
      };
      expect(
        (await call('PUT', '/api/me/notification-preferences', bo, { preferences: turnedOff }))
          .status,
      ).toBe(200);

      await emit('sla.breached', { ticketId: ticket.id, clock: 'first_response' });
      await emit('ticket.escalated', { ticketId: ticket.id, userIds: [bo.id], stepPercent: 120 });
      await drain();

      const kinds = (await rowsFor(bo.id)).map((row) => [row.kind, row.inApp]);
      // No assignee and no team: the breach tells nobody; the escalation names Bo,
      // whose in-app switch for escalations is off, so it is email only.
      expect(kinds).toEqual([['escalated', false]]);
      expect((await panelOf(bo)).items).toEqual([]);
      expect(emailJobs.map((job) => job.notificationId)).toContain((await rowsFor(bo.id))[0]?.id);
    });
  });

  describe('email', () => {
    it('marks a row made with email pending for the pacer, and one made without it null', async () => {
      expect((await rowsFor(bo.id)).map((row) => [row.email, row.emailState])).toEqual([
        [true, 'pending'],
      ]);
      // Sam's SLA warning and reply rows were made without email, by the defaults.
      const sams = await rowsFor(sam.id);
      expect(sams.some((row) => !row.email)).toBe(true);
      expect(sams.map((row) => row.emailState)).toEqual(
        sams.map((row) => (row.email ? 'pending' : null)),
      );
    });
  });

  describe('preferences and browsers', () => {
    it('starts from the defaults and says push is not set up without VAPID keys', async () => {
      const response = await call<NotificationPreferencesView>(
        'GET',
        '/api/me/notification-preferences',
        sam,
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        preferences: NOTIFICATION_PREFERENCE_DEFAULTS,
        email: sam.email,
        push: { configured: false, publicKey: null, subscriptions: [] },
        emailDelivery: {
          schedule: 'immediate',
          digestHour: 8,
          pausedUntil: null,
          unsubscribedAt: null,
        },
      });
    });

    it('keeps a person’s sounds off by default, saves them on their own and shows them to that person only (M14-25)', async () => {
      const read = async (who: typeof sam) =>
        (await call<NotificationPreferencesView>('GET', '/api/me/notification-preferences', who))
          .body;
      expect((await read(sam)).sounds).toEqual(NOTIFICATION_SOUND_DEFAULTS);

      const sounds = {
        ...NOTIFICATION_SOUND_DEFAULTS,
        waitingChat: true,
        waitingChatReminder: true,
        assignedOrMentioned: true,
      };
      const saved = await call<NotificationPreferencesView>(
        'PUT',
        '/api/me/notification-preferences',
        sam,
        { sounds },
      );

      expect(saved.status).toBe(200);
      expect(saved.body.sounds).toEqual(sounds);
      // The matrix was not touched, and a later read, as from another browser, sees the same.
      expect(saved.body.preferences).toEqual((await read(sam)).preferences);
      expect((await read(sam)).sounds).toEqual(sounds);
      expect((await read(bo)).sounds).toEqual(NOTIFICATION_SOUND_DEFAULTS);
    });

    it('leaves the sounds alone when only the matrix is saved, and the matrix when only sounds are', async () => {
      const read = async () =>
        (await call<NotificationPreferencesView>('GET', '/api/me/notification-preferences', bo))
          .body;
      const sounds = { ...NOTIFICATION_SOUND_DEFAULTS, customerReply: true };
      await call('PUT', '/api/me/notification-preferences', bo, { sounds });
      const changed = {
        ...NOTIFICATION_PREFERENCE_DEFAULTS,
        replied: { inApp: true, email: true, push: false },
      };

      await call('PUT', '/api/me/notification-preferences', bo, { preferences: changed });
      expect((await read()).sounds).toEqual(sounds);
      await call('PUT', '/api/me/notification-preferences', bo, {
        sounds: NOTIFICATION_SOUND_DEFAULTS,
      });

      expect((await read()).preferences).toEqual(changed);
    });

    it('refuses sounds that name an unknown event or a non-boolean', async () => {
      const bad = [
        { sounds: { ...NOTIFICATION_SOUND_DEFAULTS, party: true } },
        { sounds: { ...NOTIFICATION_SOUND_DEFAULTS, waitingChat: 'yes' } },
      ];
      for (const body of bad) {
        expect((await call('PUT', '/api/me/notification-preferences', sam, body)).status).toBe(400);
      }
    });

    it('refuses a preference set that leaves a kind out', async () => {
      const { escalated: _left, ...partial } = NOTIFICATION_PREFERENCE_DEFAULTS;

      expect(
        (await call('PUT', '/api/me/notification-preferences', sam, { preferences: partial }))
          .status,
      ).toBe(400);
    });

    it('keeps one row per browser, and a browser that signs in as somebody else moves', async () => {
      const body = {
        endpoint: `https://push.example.com/${uuidv7()}`,
        keys: { p256dh: 'BPublicKey', auth: 'AuthSecret' },
        label: 'Chrome on macOS',
      };
      const first = await call<PushSubscriptionView>(
        'POST',
        '/api/me/push-subscriptions',
        sam,
        body,
      );
      expect(first.status).toBe(201);

      const moved = await call<PushSubscriptionView>(
        'POST',
        '/api/me/push-subscriptions',
        bo,
        body,
      );
      expect(moved.body.id).toBe(first.body.id);

      const samView = await call<NotificationPreferencesView>(
        'GET',
        '/api/me/notification-preferences',
        sam,
      );
      expect(samView.body.push.subscriptions).toEqual([]);

      expect(
        (await call('DELETE', `/api/me/push-subscriptions/${first.body.id}`, sam)).status,
      ).toBe(404);
      expect((await call('DELETE', `/api/me/push-subscriptions/${first.body.id}`, bo)).status).toBe(
        204,
      );
    });

    it('refuses an http endpoint, which a browser never issues', async () => {
      expect(
        (
          await call('POST', '/api/me/push-subscriptions', sam, {
            endpoint: 'http://push.example.com/abc',
            keys: { p256dh: 'BPublicKey', auth: 'AuthSecret' },
          })
        ).status,
      ).toBe(400);
    });

    it('refuses a test push on an install without keys', async () => {
      expect(
        (
          await call('POST', `${brandPath()}/notifications/test-push`, sam, {
            subscriptionId: uuidv7(),
          })
        ).status,
      ).toBe(409);
    });
  });

  describe('push devices (M17-08)', () => {
    const subscriptionBody = (overrides: Record<string, unknown> = {}) => ({
      endpoint: `https://push.example.com/${uuidv7()}`,
      keys: { p256dh: 'BPublicKey', auth: 'AuthSecret' },
      label: 'Chrome · Windows',
      ...overrides,
    });

    /** The `fam` claim of an access token. */
    const familyOf = (token: string): string =>
      (
        JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
          fam: string;
        }
      ).fam;

    const stored = async (userId: string) =>
      runtime.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
        .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id));

    /** A fresh Agent of Support, so a revocation cannot end another test's session. */
    const agent = async (): Promise<Person> => {
      const person = await addPerson(runtime.db, 'Dana');
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.insert(userBrandRoles).values({
          userId: person.id,
          brandId: seeded.brandId,
          role: 'agent',
          departmentIds: [support],
        }),
      );
      person.token = await signIn(person.email, PASSWORD);
      return person;
    };

    const subscribe = async (who: Person, overrides: Record<string, unknown> = {}) => {
      const response = await call<PushSubscriptionView>(
        'POST',
        '/api/me/push-subscriptions',
        who,
        subscriptionBody(overrides),
      );
      expect(response.status).toBe(201);
      return response.body;
    };

    /** A row made before 1.12: no session. */
    const addLegacyRow = (userId: string) =>
      runtime.db.insert(pushSubscriptions).values({
        userId,
        endpoint: `https://push.example.com/${uuidv7()}`,
        p256dh: 'k',
        auth: 'a',
      });

    it('stores whether it is the installed app and the session it was made from', async () => {
      const dana = await agent();

      const view = await subscribe(dana, { installed: true, label: 'Windows' });

      expect(view).toMatchObject({ installed: true, label: 'Windows' });
      expect((await stored(dana.id)).map((row) => row.sessionFamilyId)).toEqual([
        familyOf(dana.token),
      ]);
    });

    it('marks a device seen with the caller’s session, and 404s for anybody else', async () => {
      const dana = await agent();
      const { id } = await subscribe(dana);
      await runtime.db
        .update(pushSubscriptions)
        .set({ lastUsedAt: new Date('2026-01-01T00:00:00.000Z'), sessionFamilyId: null })
        .where(eq(pushSubscriptions.id, id));
      const path = `/api/me/push-subscriptions/${id}/seen`;

      expect((await call('POST', path, bo)).status).toBe(404);
      const seen = await call<PushSubscriptionView>('POST', path, dana);

      expect(seen.status).toBe(200);
      expect(Date.parse(seen.body.lastUsedAt)).toBeGreaterThan(Date.parse('2026-06-01'));
      expect((await stored(dana.id)).map((row) => row.sessionFamilyId)).toEqual([
        familyOf(dana.token),
      ]);
    });

    it('replaces the session, the kind and the last use when a browser changes hands', async () => {
      const first = await agent();
      const second = await agent();
      const body = subscriptionBody({ installed: true });
      await call('POST', '/api/me/push-subscriptions', first, body);
      await runtime.db
        .update(pushSubscriptions)
        .set({ lastUsedAt: new Date('2026-01-01T00:00:00.000Z') })
        .where(eq(pushSubscriptions.userId, first.id));

      await call('POST', '/api/me/push-subscriptions', second, { ...body, installed: false });

      expect(await stored(first.id)).toEqual([]);
      const [row] = await stored(second.id);
      expect(row).toMatchObject({ installed: false, sessionFamilyId: familyOf(second.token) });
      expect(row?.lastUsedAt.getTime()).toBeGreaterThan(Date.parse('2026-06-01'));
    });

    it('signing out ends that browser’s subscription and no other', async () => {
      const dana = await agent();
      const browser = await signInResponseForTest(app, { email: dana.email, password: PASSWORD });
      const token = (browser.json() as { accessToken: string }).accessToken;
      await subscribe({ ...dana, token });
      const kept = await subscribe(dana);

      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-out',
        headers: {
          authorization: `Bearer ${token}`,
          cookie: browser.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
        },
      });

      expect(response.statusCode).toBe(204);
      expect((await stored(dana.id)).map((row) => row.id)).toEqual([kept.id]);
    });

    it('signing a browser out from Security ends its subscription', async () => {
      const dana = await agent();
      const elsewhere = await signIn(dana.email, PASSWORD);
      await subscribe({ ...dana, token: elsewhere });

      const response = await call('DELETE', `/api/me/sessions/${familyOf(elsewhere)}`, dana);

      expect(response.status).toBe(204);
      expect(await stored(dana.id)).toEqual([]);
    });

    it.each([
      [
        'sign out everywhere',
        (dana: Person) => call('POST', '/api/auth/sign-out-everywhere', dana),
      ],
      [
        'deactivation',
        (dana: Person) => call('POST', `${brandPath()}/staff/${dana.id}/deactivate`, ada),
      ],
    ])('%s ends every subscription, those with no session too', async (_name, end) => {
      const dana = await agent();
      await subscribe(dana);
      await addLegacyRow(dana.id);

      expect((await end(dana)).status).toBeLessThan(300);

      expect(await stored(dana.id)).toEqual([]);
    });

    it.each(Object.entries(PUSH_EFFECT_OF_REVOCATION))('%s: %s', async (reason, effect) => {
      const dana = await agent();
      await subscribe(dana);
      await addLegacyRow(dana.id);

      await app.get(SessionService).revokeEverything(dana.id, reason as RevocationReason);

      expect(await stored(dana.id)).toHaveLength(effect === 'end' ? 0 : 2);
    });

    it('a password change keeps the browser it was made in and ends the others', async () => {
      const dana = await agent();
      const kept = await subscribe(dana);
      await addLegacyRow(dana.id);
      const elsewhere = await signIn(dana.email, PASSWORD);
      await subscribe({ ...dana, token: elsewhere });

      await app
        .get(SessionService)
        .revokeEverythingExcept(dana.id, familyOf(dana.token), 'password-change');

      expect((await stored(dana.id)).map((row) => row.id)).toEqual([kept.id]);
    });

    it('a password change that names no browser to keep ends them all', async () => {
      const dana = await agent();
      await subscribe(dana);
      await addLegacyRow(dana.id);

      await app.get(SessionService).revokeEverythingExcept(dana.id, null, 'password-change');

      expect(await stored(dana.id)).toEqual([]);
    });

    it('a push carries the recipient’s unread count of its own brand', async () => {
      const dana = await agent();
      const { id: subscriptionId } = await subscribe(dana);
      // A second brand with a ticket of its own, which must not be counted in the first.
      const otherBrand = uuidv7();
      await runtime.db.insert(brands).values({ id: otherBrand, name: 'Other', prefix: 'OTH' });
      const otherDepartment = await withSystem(runtime.db, otherBrand, async (tx) => {
        await seedBrandStatuses(tx, otherBrand);
        await tx.insert(userBrandRoles).values([
          { userId: ada.id, brandId: otherBrand, role: 'admin' },
          { userId: dana.id, brandId: otherBrand, role: 'agent' },
        ]);
        const [row] = await tx
          .insert(departments)
          .values({ brandId: otherBrand, name: 'Sales' })
          .returning({ id: departments.id });
        return row?.id ?? '';
      });
      ada.token = await signIn(seeded.email, seeded.password);
      await createTicket({ assigneeId: dana.id });
      await createTicket({ assigneeId: dana.id });
      await drain();
      await call('POST', `/api/brands/${otherBrand}/tickets`, ada, {
        subject: 'A question',
        bodyHtml: '<p>Hello</p>',
        departmentId: otherDepartment,
        assigneeId: dana.id,
      });
      await drain(otherBrand);

      const badgeFor = async (brandId: string): Promise<number | undefined> => {
        const sent: (number | undefined)[] = [];
        await withSystem(runtime.db, brandId, async (tx) => {
          const [row] = await tx
            .update(notifications)
            .set({ push: true })
            .where(eq(notifications.userId, dana.id))
            .returning({ id: notifications.id });
          await createPushHandler({
            repository,
            settings: { vapidKeys: async () => ({ publicKey: 'p', privateKey: 's' }) },
            push: {
              send: async (_target, payload) => {
                sent.push(payload.badge);
                return 'sent';
              },
            },
          })({
            payload: { brandId, subscriptionId, notificationId: row?.id ?? '' },
            brandId,
            tx,
            job: {} as Job,
            log: silentLogger,
          });
        });
        return sent[0];
      };

      expect(await badgeFor(seeded.brandId)).toBe(2);
      expect(await badgeFor(otherBrand)).toBe(1);

      // A ticket that moved out of the recipient's departments leaves the count, as it leaves the bell.
      const [first] = (await panelOf(dana)).items;
      await call('PATCH', `${brandPath()}/tickets/${first?.ticketId}`, ada, {
        departmentId: billing,
      });
      expect((await panelOf(dana)).unreadCount).toBe(1);
      expect(await badgeFor(seeded.brandId)).toBe(1);
    });
  });
});
