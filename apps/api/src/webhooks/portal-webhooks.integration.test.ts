import type { Env } from '@helpdock/config';
import {
  brandDomains,
  brands,
  contactIdentities,
  contacts,
  createDb,
  csatResponses,
  type Db,
  departments,
  outbox,
  ticketMessages,
  ticketStatuses,
  tickets,
  uuidv7,
  withSystem,
} from '@helpdock/db';
import { silentLogger } from '@helpdock/jobs';
import type { WebhookEnvelope } from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { asSystem, insertSession } from '../portal/portal-store.js';
import { hashToken, newToken } from '../portal/session-rules.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { createWebhookSourceHandler, WEBHOOK_SOURCE_EVENTS } from './webhook-events.js';
import { WebhooksRepository } from './webhooks.repository.js';

/**
 * M21-09: what a webhook receiver gets when a customer acts in the portal. The
 * customer's writes go through the portal's own routes, and the outbox rows they
 * leave are handed to the webhooks subscriber as the worker would.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 91).toString('base64');
const CONTAINER_STARTUP_MS = 120_000;
const HOST = 'help.acme.test';
const EVENTS = [
  'ticket.created',
  'message.created',
  'ticket.status_changed',
  'ticket.replied',
  'ticket.closed',
  'ticket.updated',
  'csat.received',
];

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write('Skipping the M21-09 portal webhook tests: Docker is not available.\n');
}

/** Every property name in a JSON value, at any depth. */
const keysOf = (value: unknown): string[] =>
  typeof value !== 'object' || value === null
    ? []
    : Object.entries(value).flatMap(([key, child]) => [
        ...(Array.isArray(value) ? [] : [key]),
        ...keysOf(child),
      ]);

describe.skipIf(!hasDocker)('webhooks for what a customer does in the portal (M21-09)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let seeded: SeededInstall;
  let departmentId: string;
  let openStatusId: string;
  let closedStatusId: string;
  let cookies: Record<string, string>;
  let webhookId: string;
  const contactId = uuidv7();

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
      S3_ENDPOINT: 'http://bucket.test',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'helpdock',
      S3_ACCESS_KEY_ID: 'unused',
      S3_SECRET_ACCESS_KEY: 'unused',
      S3_FORCE_PATH_STYLE: true,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      CLAMAV_PORT: 3310,
      ADMIN_DIST_DIR: '/nonexistent',
      OUTBOUND_ALLOW_CIDRS: [],
    }) as Env;

  const db = (): Db => runtime.db;

  /** GETs `formPath` for its CSRF token and form key, then posts, as a browser does. */
  const submit = async (formPath: string, action: string, fields: Record<string, string>) => {
    const page = await app.inject({
      method: 'GET',
      url: formPath,
      headers: { host: HOST },
      cookies,
    });
    const values = {
      csrf: /name="csrf" value="([^"]+)"/.exec(page.body)?.[1] ?? '',
      key: /name="key" value="([^"]+)"/.exec(page.body)?.[1] ?? uuidv7(),
      lang: 'en',
      ...fields,
    };
    const multipart = action.endsWith('/reply') || action === '/tickets/new';
    const boundary = `----hd${uuidv7()}`;
    const payload = multipart
      ? `${Object.entries(values)
          .map(
            ([name, value]) =>
              `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
          )
          .join('')}--${boundary}--\r\n`
      : new URLSearchParams(values).toString();
    const response = await app.inject({
      method: 'POST',
      url: action,
      headers: {
        host: HOST,
        'content-type': multipart
          ? `multipart/form-data; boundary=${boundary}`
          : 'application/x-www-form-urlencoded',
      },
      payload,
      cookies,
    });
    expect(response.statusCode, action).toBe(303);
  };

  const repository = new WebhooksRepository();
  const handle = createWebhookSourceHandler(repository);

  /** Hands the subscriber one event, as the worker does. */
  const run = (event: string, payload: Record<string, unknown>, outboxId = uuidv7()) =>
    withSystem(db(), seeded.brandId, (tx) =>
      handle({ outboxId, brandId: seeded.brandId, event, payload, tx, log: silentLogger }),
    );

  /** Runs every event the portal's writes left in the outbox. */
  const runOutbox = async (): Promise<void> => {
    const rows = await withSystem(db(), seeded.brandId, (tx) =>
      tx
        .select()
        .from(outbox)
        .where(inArray(outbox.event, [...WEBHOOK_SOURCE_EVENTS]))
        .orderBy(asc(outbox.id)),
    );
    for (const row of rows) {
      await run(row.event, row.payload, row.id);
    }
  };

  const received = async (): Promise<WebhookEnvelope[]> =>
    (
      await withSystem(db(), seeded.brandId, (tx) =>
        repository.deliveries(tx, webhookId, { before: undefined, limit: 50 }),
      )
    ).map((delivery) => delivery.payload as unknown as WebhookEnvelope);

  /** A ticket and its first message as the email channel files them. */
  const emailedTicket = () =>
    withSystem(db(), seeded.brandId, async (tx) => {
      const ticketId = uuidv7();
      await tx.insert(tickets).values({
        id: ticketId,
        brandId: seeded.brandId,
        departmentId,
        number: 9_001,
        prefix: 'WH',
        subject: 'Emailed',
        statusId: openStatusId,
        channel: 'email',
        contactId,
      });
      const [message] = await tx
        .insert(ticketMessages)
        .values({
          brandId: seeded.brandId,
          ticketId,
          departmentId,
          seq: 1,
          kind: 'public',
          authorType: 'contact',
          authorId: contactId,
          bodyHtml: '<p>Hello</p>',
          bodyText: 'Hello',
          channel: 'email',
        })
        .returning({ id: ticketMessages.id });
      return { ticketId, messageId: message?.id ?? '' };
    });

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
      new RedisContainer(REDIS_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
    ]);
    const owner = createDb({ url: postgres.getConnectionUri(), max: 1 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));
    await owner.close();

    runtime = await createRuntime({
      env: envFor(),
      logger: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
    });
    app = await createApiApp({ runtime });
    seeded = await seedDevInstall({ db: db(), env: envFor() });

    const token = newToken();
    await withSystem(db(), seeded.brandId, async (tx) => {
      await tx
        .update(brands)
        .set({
          settings: sql`coalesce(${brands.settings}, '{}'::jsonb) || '{"portal":{"enabled":true},"csatEnabled":true}'::jsonb`,
        })
        .where(eq(brands.id, seeded.brandId));
      await tx.insert(brandDomains).values({
        brandId: seeded.brandId,
        domain: HOST,
        kind: 'helpcenter',
        verifiedAt: new Date(),
        isPrimary: true,
        txtToken: 'helpdock-verify=a',
      });
      const [department] = await tx.select({ id: departments.id }).from(departments).limit(1);
      departmentId = department?.id ?? '';
      const [open] = await tx
        .select({ id: ticketStatuses.id })
        .from(ticketStatuses)
        .where(eq(ticketStatuses.name, 'Open'))
        .limit(1);
      openStatusId = open?.id ?? '';
      const [closed] = await tx
        .select({ id: ticketStatuses.id })
        .from(ticketStatuses)
        .where(eq(ticketStatuses.name, 'Closed'))
        .limit(1);
      closedStatusId = closed?.id ?? '';
      await tx.insert(contacts).values({ id: contactId, brandId: seeded.brandId, name: 'Mona' });
    });
    await asSystem(db(), seeded.brandId, async (tx) => {
      const [identity] = await tx
        .insert(contactIdentities)
        .values({
          brandId: seeded.brandId,
          contactId,
          kind: 'email',
          value: 'mona@example.com',
          verified: true,
          source: 'test',
        })
        .returning({ id: contactIdentities.id });
      await insertSession(tx, {
        brandId: seeded.brandId,
        contactId,
        identityId: identity?.id ?? '',
        tokenHash: hashToken(token),
        host: HOST,
        userAgentFamily: null,
        now: new Date(),
      });
    });
    cookies = { '__Host-hd_cs': token };
    webhookId = await withSystem(db(), seeded.brandId, async (tx) => {
      const webhook = await repository.insert(tx, {
        brandId: seeded.brandId,
        url: 'https://hooks.example.com/portal',
        description: '',
        events: EVENTS,
        secret: 'v1.test.sealed',
      });
      return webhook.id;
    });
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('sends each event in the emailed shape, on the portal channel, by the contact, with nothing of the session', async () => {
    await submit('/tickets/new', '/tickets/new', {
      subject: 'Where is order 55?',
      message: 'It has not arrived.',
    });
    const [ticket] = await withSystem(db(), seeded.brandId, (tx) =>
      tx.select().from(tickets).where(eq(tickets.subject, 'Where is order 55?')),
    );
    const ticketId = ticket?.id ?? '';
    const page = `/tickets/${ticket?.prefix ?? ''}-${String(ticket?.number)}`;
    await submit(page, `${page}/reply`, { text: 'Still waiting.' });
    await submit(page, `${page}/solve`, {});
    const [closed] = await withSystem(db(), seeded.brandId, (tx) =>
      tx.select().from(tickets).where(eq(tickets.id, ticketId)),
    );
    await withSystem(db(), seeded.brandId, (tx) =>
      tx.insert(csatResponses).values({
        brandId: seeded.brandId,
        ticketId,
        departmentId,
        closedAt: closed?.closedAt ?? new Date(),
        tokenHash: uuidv7(),
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    );
    await submit(page, `${page}/rating`, { rating: '4' });
    await runOutbox();
    const fromPortal = await received();

    const emailed = await emailedTicket();
    await run('ticket.created', { ticketId: emailed.ticketId });
    await run('message.created', { ...emailed, departmentId });
    const portalIds = new Set(fromPortal.map((body) => body.id));
    const fromEmail = (await received()).filter((body) => !portalIds.has(body.id));

    const bodies = (all: WebhookEnvelope[], event: string) =>
      all.filter((body) => body.event === event).map((body) => body.data as Record<string, object>);
    const emailCreated = bodies(fromEmail, 'ticket.created')[0];
    const emailMessage = bodies(fromEmail, 'message.created')[0];

    const [created] = bodies(fromPortal, 'ticket.created');
    expect(created?.ticket).toMatchObject({ id: ticketId, channel: 'portal', contactId });
    expect(keysOf(created).sort()).toEqual(keysOf(emailCreated).sort());

    const messages = bodies(fromPortal, 'message.created').map((data) => data.message);
    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message).toMatchObject({
        channel: 'portal',
        authorType: 'contact',
        authorId: contactId,
        public: true,
      });
      expect(keysOf(message).sort()).toEqual(keysOf(emailMessage?.message).sort());
    }

    expect(bodies(fromPortal, 'ticket.replied')).toHaveLength(1);
    expect(bodies(fromPortal, 'ticket.closed')).toHaveLength(1);

    const changes = bodies(fromPortal, 'ticket.status_changed');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      previousStatusId: openStatusId,
      statusId: closedStatusId,
      ticket: { channel: 'portal', contactId },
    });

    expect(bodies(fromPortal, 'csat.received')[0]?.survey).toMatchObject({ ticketId, rating: 4 });

    expect(
      keysOf(fromPortal).filter((key) =>
        /portal|session|sign_?in|token|account_?role|private/i.test(key),
      ),
    ).toEqual([]);
  });
});
