import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Env } from '@helpdock/config';
import {
  accounts,
  attachments,
  blockedSenders,
  brandDomains,
  brands,
  contactIdentities,
  contacts,
  createDb,
  csatResponses,
  customerContext,
  type DbHandle,
  departments,
  outbox,
  ticketActivity,
  ticketMessages,
  ticketParticipants,
  ticketStatuses,
  tickets,
  uuidv7,
  withSystem,
  withTenant,
} from '@helpdock/db';
import { silentLogger } from '@helpdock/jobs';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { PRIVATE_CACHE_CONTROL } from '../help-center/site/site.js';
import { createLogger } from '../logging/logger.js';
import { createMediaProcessor } from '../media/process.job.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { FakeStorage, fakeTools } from '../testing/media.js';
import { asSystem, insertSession } from './portal-store.js';
import { hashToken, newToken } from './session-rules.js';

/**
 * M21-04 against a real Postgres, Redis and the api's own routes: a customer's
 * reply, new ticket, Mark as solved and rating, through the real row-level
 * security. Every write is asserted by what it left in the tables and the
 * outbox, and every refusal by what it did not.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 47).toString('base64');
const CONTAINER_STARTUP_MS = 120_000;
const HOST_A = 'help.acme.test';
const HOST_B = 'help.globex.test';
const DAY = 86_400_000;

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write('Skipping the M21-04 portal action tests: Docker is not available.\n');
}

interface Reply {
  readonly status: number;
  readonly body: string;
  readonly headers: Record<string, string | string[] | number | undefined>;
}

type Visibility = 'own' | 'managers' | 'all';

interface PostedFile {
  readonly name: string;
  readonly type: string;
  readonly content: Buffer;
}

/** One real pixel: the media job re-encodes it. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4 test');

const multipart = (
  fields: Record<string, string>,
  files: readonly PostedFile[],
): { payload: Buffer; contentType: string } => {
  const boundary = `----hd${uuidv7()}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  for (const file of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      ),
      file.content,
      Buffer.from('\r\n'),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
};

const csrfOf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';

describe.skipIf(!hasDocker)('the customer portal writes (M21-04)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;
  let storage: FakeStorage;
  let brandB: string;
  let supportId: string;
  let hrId: string;
  let supportB: string;
  const status: Record<string, string> = {};
  const statusB: Record<string, string> = {};
  const who: Record<string, string> = {};
  const t: Record<string, string> = {};
  const refs: Record<string, string> = {};
  let number = 500;
  let prefixA = '';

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

  const brandA = () => seeded.brandId;

  const get = async (
    host: string,
    url: string,
    cookies: Record<string, string> = {},
  ): Promise<Reply> => {
    const response = await app.inject({
      method: 'GET',
      url,
      headers: { host },
      remoteAddress: '203.0.113.9',
      cookies,
    });
    return { status: response.statusCode, body: response.body, headers: response.headers };
  };

  const post = async (
    url: string,
    cookies: Record<string, string>,
    fields: Record<string, string>,
    options: { files?: readonly PostedFile[]; host?: string; origin?: string; form?: boolean } = {},
  ): Promise<Reply> => {
    const host = options.host ?? HOST_A;
    const body =
      options.form === true
        ? {
            payload: new URLSearchParams(fields).toString(),
            contentType: 'application/x-www-form-urlencoded',
          }
        : multipart(fields, options.files ?? []);
    const response = await app.inject({
      method: 'POST',
      url,
      headers: {
        host,
        'content-type': body.contentType,
        ...(options.origin === undefined ? {} : { origin: options.origin }),
      },
      payload: body.payload,
      remoteAddress: '203.0.113.9',
      cookies,
    });
    return { status: response.statusCode, body: response.body, headers: response.headers };
  };

  /** What a browser does: GET the ticket page for its CSRF token and form key, then post. */
  const pageOf = async (
    cookies: Record<string, string>,
    reference: string,
  ): Promise<{ csrf: string; key: string; body: string }> => {
    const page = await get(HOST_A, `/tickets/${reference}`, cookies);
    return {
      csrf: csrfOf(page.body),
      key: /name="key" value="([^"]+)"/.exec(page.body)?.[1] ?? uuidv7(),
      body: page.body,
    };
  };

  const reply = async (
    cookies: Record<string, string>,
    ticketKey: string,
    text: string,
    options: { files?: readonly PostedFile[]; key?: string; csrf?: string } = {},
  ): Promise<Reply> => {
    const page = await pageOf(cookies, refs[ticketKey] ?? '');
    return post(
      `/tickets/${refs[ticketKey]}/reply`,
      cookies,
      {
        csrf: options.csrf ?? page.csrf,
        key: options.key ?? page.key,
        text,
        lang: 'en',
      },
      options.files === undefined ? {} : { files: options.files },
    );
  };

  const action = async (
    cookies: Record<string, string>,
    ticketKey: string,
    what: 'solve' | 'rating',
    extra: Record<string, string> = {},
  ): Promise<Reply> => {
    const page = await pageOf(cookies, refs[ticketKey] ?? '');
    return post(
      `/tickets/${refs[ticketKey]}/${what}`,
      cookies,
      { csrf: page.csrf, lang: 'en', ...extra },
      { form: true },
    );
  };

  const setPortal = (brandId: string, portal: Record<string, unknown>) =>
    owner.db.execute(
      sql`update brands set settings = coalesce(settings, '{}'::jsonb) || ${JSON.stringify({ portal })}::jsonb where id = ${brandId}`,
    );

  const setSettings = (settings: Record<string, unknown>) =>
    owner.db.execute(
      sql`update brands set settings = coalesce(settings, '{}'::jsonb) || ${JSON.stringify(settings)}::jsonb where id = ${brandA()}`,
    );

  const setVisibility = (visibility: Visibility) =>
    withSystem(runtime.db, brandA(), (tx) =>
      tx
        .update(accounts)
        .set({ portalVisibility: visibility })
        .where(eq(accounts.id, who.acme ?? '')),
    );

  const addContact = async (
    brandId: string,
    key: string,
    values: Partial<typeof contacts.$inferInsert> = {},
  ): Promise<void> => {
    const id = uuidv7();
    who[key] = id;
    await withSystem(runtime.db, brandId, async (tx) => {
      await tx.insert(contacts).values({ id, brandId, name: key, ...values });
      await tx.insert(contactIdentities).values({
        brandId,
        contactId: id,
        kind: 'email',
        value: `${key}@example.com`,
        verified: true,
        source: 'test',
      });
    });
  };

  const cookieFor = async (
    contact: string,
    brandId = brandA(),
    host = HOST_A,
  ): Promise<Record<string, string>> => {
    const token = newToken();
    const [identity] = await withSystem(runtime.db, brandId, (tx) =>
      tx
        .select()
        .from(contactIdentities)
        .where(eq(contactIdentities.contactId, who[contact] ?? '')),
    );
    await asSystem(runtime.db, brandId, (tx) =>
      insertSession(tx, {
        brandId,
        contactId: who[contact] ?? '',
        identityId: identity?.id ?? '',
        tokenHash: hashToken(token),
        host,
        userAgentFamily: null,
        now: new Date(),
      }),
    );
    return { '__Host-hd_cs': token };
  };

  const seedTicket = async (
    key: string,
    values: Partial<typeof tickets.$inferInsert> & { contactId: string | null },
    brandId = brandA(),
  ): Promise<void> => {
    const id = uuidv7();
    t[key] = id;
    number += 1;
    const isB = brandId === brandB;
    refs[key] = `${isB ? 'GLBX' : prefixA}-${String(number)}`;
    await withSystem(runtime.db, brandId, (tx) =>
      tx.insert(tickets).values({
        id,
        brandId,
        departmentId: isB ? supportB : supportId,
        number,
        prefix: isB ? 'GLBX' : prefixA,
        subject: `Subject ${key}`,
        statusId: isB ? (statusB.open ?? '') : (status.open ?? ''),
        channel: 'email',
        ...values,
      }),
    );
  };

  let seq = 0;
  const seedMessage = async (ticketKey: string, text: string): Promise<void> => {
    seq += 1;
    await withSystem(runtime.db, brandA(), (tx) =>
      tx.insert(ticketMessages).values({
        brandId: brandA(),
        ticketId: t[ticketKey] ?? '',
        departmentId: supportId,
        seq,
        kind: 'public',
        authorType: 'contact',
        authorId: null,
        bodyHtml: `<p>${text}</p>`,
        bodyText: text,
        channel: 'email',
      }),
    );
  };

  const messagesOf = (ticketKey: string) =>
    withSystem(runtime.db, brandA(), (tx) =>
      tx
        .select()
        .from(ticketMessages)
        .where(
          and(
            eq(ticketMessages.ticketId, t[ticketKey] ?? ''),
            eq(ticketMessages.channel, 'portal'),
          ),
        )
        .orderBy(asc(ticketMessages.seq)),
    );

  const ticketRow = async (ticketKey: string) =>
    withSystem(runtime.db, brandA(), async (tx) => {
      const [row] = await tx
        .select()
        .from(tickets)
        .where(eq(tickets.id, t[ticketKey] ?? ''));
      return row;
    });

  const eventsOf = async (ticketId: string, event: string) =>
    (
      await withSystem(runtime.db, brandA(), (tx) =>
        tx.select().from(outbox).where(eq(outbox.event, event)),
      )
    ).filter((row) => (row.payload as { ticketId?: string }).ticketId === ticketId);

  const activityOf = (ticketKey: string, actionName: string) =>
    withSystem(runtime.db, brandA(), (tx) =>
      tx
        .select()
        .from(ticketActivity)
        .where(
          and(
            eq(ticketActivity.ticketId, t[ticketKey] ?? ''),
            eq(ticketActivity.action, actionName),
          ),
        ),
    );

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
      new RedisContainer(REDIS_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
    ]);
    owner = createDb({ url: postgres.getConnectionUri(), max: 2 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));
    await owner.close();
    owner = createDb({
      url: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      max: 2,
    });
    runtime = await createRuntime({
      env: envFor(),
      logger: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
    });
    storage = new FakeStorage(mkdtempSync(path.join(tmpdir(), 'helpdock-portal-actions-')));
    app = await createApiApp({ runtime, objectStorage: storage });
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });

    brandB = uuidv7();
    supportB = uuidv7();
    await owner.db.insert(brands).values({ id: brandB, name: 'Globex', prefix: 'GLBX' });
    await owner.db.insert(brandDomains).values([
      {
        brandId: brandA(),
        domain: HOST_A,
        kind: 'helpcenter',
        verifiedAt: new Date(),
        isPrimary: true,
        txtToken: 'helpdock-verify=a',
      },
      {
        brandId: brandB,
        domain: HOST_B,
        kind: 'helpcenter',
        verifiedAt: new Date(),
        isPrimary: true,
        txtToken: 'helpdock-verify=b',
      },
    ]);
    await withSystem(runtime.db, brandA(), async (tx) => {
      const [brand] = await tx
        .select({ prefix: brands.prefix })
        .from(brands)
        .where(eq(brands.id, brandA()));
      prefixA = brand?.prefix ?? 'HD';
      const [support] = await tx
        .select()
        .from(departments)
        .where(eq(departments.brandId, brandA()));
      supportId = support?.id ?? '';
      hrId = uuidv7();
      await tx.insert(departments).values({ id: hrId, brandId: brandA(), name: 'HR' });
      for (const row of await tx
        .select()
        .from(ticketStatuses)
        .where(eq(ticketStatuses.brandId, brandA()))) {
        status[row.systemKey ?? row.name] = row.id;
      }
    });
    await withSystem(runtime.db, brandB, async (tx) => {
      await tx.insert(departments).values({ id: supportB, brandId: brandB, name: 'Support' });
      await tx.insert(ticketStatuses).values({
        brandId: brandB,
        name: 'Open',
        systemState: 'open',
        isDefault: true,
        color: 'info',
      });
      for (const row of await tx
        .select()
        .from(ticketStatuses)
        .where(eq(ticketStatuses.brandId, brandB))) {
        statusB[row.systemKey ?? 'open'] = row.id;
      }
    });
    await setPortal(brandA(), { enabled: true, departmentIds: [supportId] });
    await setPortal(brandB, { enabled: true });
    await setSettings({ csatEnabled: true, reopenPolicy: { kind: 'within_days', days: 7 } });

    who.acme = uuidv7();
    await withSystem(runtime.db, brandA(), (tx) =>
      tx.insert(accounts).values({
        id: who.acme ?? '',
        brandId: brandA(),
        name: 'Acme Trading',
        portalVisibility: 'all',
      }),
    );
    await addContact(brandA(), 'mona', { accountId: who.acme ?? null });
    await addContact(brandA(), 'omar', { accountId: who.acme ?? null });
    await addContact(brandA(), 'lena');
    await addContact(brandA(), 'stranger');
    await addContact(brandB, 'monaB');
    await seedTicket('lenaOwn', { contactId: who.lena ?? null });
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('a reply', () => {
    it('stores one public inbound portal message by the contact, and tells the queue like any customer reply', async () => {
      await seedTicket('open', { contactId: who.mona ?? null });
      await seedMessage('open', 'first message');
      const cookies = await cookieFor('mona');

      const sent = await reply(cookies, 'open', '  Thanks, still waiting.  ');

      expect(sent.status).toBe(303);
      expect(sent.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
      const [message] = await messagesOf('open');
      expect(message).toMatchObject({
        kind: 'public',
        authorType: 'contact',
        authorId: who.mona,
        channel: 'portal',
        bodyText: 'Thanks, still waiting.',
      });
      expect(String(sent.headers.location)).toContain(`#m-${message?.id}`);

      // The same rows an emailed reply leaves: the `ticket.replied` event the rules, notifications,
      // webhooks and the assistant subscribe to, the webhook's own `message.created`, the activity.
      const replied = await eventsOf(t.open ?? '', 'ticket.replied');
      expect(replied).toHaveLength(1);
      expect(replied[0]?.payload).toMatchObject({
        messageId: message?.id,
        kind: 'public',
        departmentId: supportId,
      });
      const created = (
        await withSystem(runtime.db, brandA(), (tx) =>
          tx.select().from(outbox).where(eq(outbox.event, 'message.created')),
        )
      ).filter((row) => (row.payload as { messageId?: string }).messageId === message?.id);
      expect(created).toHaveLength(1);
      const [activity] = await activityOf('open', 'ticket.replied');
      expect(activity).toMatchObject({ actorType: 'customer', actorId: who.mona, via: 'portal' });

      // Agents and the customer both read it.
      const page = await get(HOST_A, `/tickets/${refs.open}`, cookies);
      expect(page.body).toContain('Thanks, still waiting.');
    });

    it('stores one message for a double submit', async () => {
      await seedTicket('double', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const key = uuidv7();

      const first = await reply(cookies, 'double', 'Once only', { key });
      const second = await reply(cookies, 'double', 'Once only', { key });

      expect(first.status).toBe(303);
      expect(second.status).toBe(303);
      expect(first.headers.location).toBe(second.headers.location);
      expect(await messagesOf('double')).toHaveLength(1);
    });

    it('moves an awaiting-customer ticket back to the default open status', async () => {
      await seedTicket('waiting', {
        contactId: who.mona ?? null,
        statusId: status.awaiting_customer ?? '',
      });
      await reply(await cookieFor('mona'), 'waiting', 'Here is the answer');
      expect((await ticketRow('waiting'))?.statusId).toBe(status.open);
    });

    it('reopens a ticket closed inside the window, as an emailed reply does', async () => {
      await seedTicket('closedRecent', {
        contactId: who.mona ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - DAY),
      });
      const cookies = await cookieFor('mona');
      const page = await get(HOST_A, `/tickets/${refs.closedRecent}`, cookies);
      expect(page.body).toContain('This ticket is solved');

      await reply(cookies, 'closedRecent', 'It broke again');

      const row = await ticketRow('closedRecent');
      expect(row?.statusId).toBe(status.open);
      expect(row?.closedAt).toBeNull();
      expect(await activityOf('closedRecent', 'ticket.reopened')).toHaveLength(1);
      expect(await eventsOf(t.closedRecent ?? '', 'ticket.reopened')).toHaveLength(1);
      expect(await messagesOf('closedRecent')).toHaveLength(1);
    });

    it('refuses a reply past the reopen window, with the closed card and a link to a new ticket', async () => {
      await seedTicket('closedOld', {
        contactId: who.mona ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - 30 * DAY),
      });
      const cookies = await cookieFor('mona');
      const page = await get(HOST_A, `/tickets/${refs.closedOld}`, cookies);
      expect(page.body).toContain('This ticket is closed');
      expect(page.body).toContain('more than 7 days ago');
      expect(page.body).toContain(`/tickets/new?lang=en&amp;about=${refs.closedOld}`);
      expect(page.body).not.toContain('name="text"');

      const refused = await post(`/tickets/${refs.closedOld}/reply`, cookies, {
        csrf: csrfOf(page.body),
        key: uuidv7(),
        text: 'Too late',
        lang: 'en',
      });

      expect(refused.status).toBe(303);
      expect(await messagesOf('closedOld')).toHaveLength(0);
      expect((await ticketRow('closedOld'))?.statusId).toBe(status.closed);
    });

    it('lets a coworker reply under "all", as a participant who still reaches the ticket through the account only', async () => {
      await setVisibility('all');
      await seedTicket('omarOpen', { contactId: who.omar ?? null });
      const cookies = await cookieFor('mona');
      const page = await get(HOST_A, `/tickets/${refs.omarOpen}`, cookies);
      expect(page.body).toContain('You are replying on <bdi>omar</bdi>’s ticket');
      expect(page.body).not.toContain('Mark as solved');

      const sent = await reply(cookies, 'omarOpen', 'I can add detail');

      expect(sent.status).toBe(303);
      const [participant] = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(ticketParticipants)
          .where(eq(ticketParticipants.ticketId, t.omarOpen ?? '')),
      );
      expect(participant).toMatchObject({ contactId: who.mona, source: 'portal' });
      const row = await ticketRow('omarOpen');
      expect(row?.portalContactIds).toEqual([who.omar]);

      // The account is narrowed: the coworker loses the ticket, replies included.
      await setVisibility('own');
      expect((await get(HOST_A, `/tickets/${refs.omarOpen}`, cookies)).status).toBe(404);
      const after = await post(`/tickets/${refs.omarOpen}/reply`, cookies, {
        csrf: csrfOf(page.body),
        key: uuidv7(),
        text: 'Still here?',
        lang: 'en',
      });
      expect(after.status).toBe(404);
      expect((await messagesOf('omarOpen')).map((message) => message.bodyText)).toEqual([
        'I can add detail',
      ]);
      await setVisibility('all');
    });

    it('answers 404 and stores nothing for a ticket that is not the customer’s, whatever the reason', async () => {
      await setVisibility('own');
      await seedTicket('omarOwn', { contactId: who.omar ?? null });
      await seedTicket('hrTicket', { contactId: who.lena ?? null, departmentId: hrId });
      await seedTicket('deleted', { contactId: who.lena ?? null, deletedAt: new Date() });
      await seedTicket('mergedAway', {
        contactId: who.lena ?? null,
        mergedIntoId: t.omarOwn ?? null,
        statusId: status.merged ?? '',
      });
      await seedTicket('mailCc', { contactId: who.omar ?? null });
      await withSystem(runtime.db, brandA(), (tx) =>
        tx.insert(ticketParticipants).values({
          brandId: brandA(),
          ticketId: t.mailCc ?? '',
          departmentId: supportId,
          contactId: who.lena ?? '',
          address: 'lena@example.com',
          source: 'email',
        }),
      );
      await seedTicket('foreign', { contactId: who.monaB ?? null }, brandB);
      const lena = await cookieFor('lena');
      const page = await pageOf(lena, refs.lenaOwn ?? 'HD-1');
      const csrf = page.csrf;

      for (const key of ['omarOwn', 'hrTicket', 'mailCc']) {
        const attempt = await post(`/tickets/${refs[key]}/reply`, lena, {
          csrf,
          key: uuidv7(),
          text: 'let me in',
          lang: 'en',
        });
        expect(attempt.status, key).toBe(404);
      }
      // hrTicket and deleted belong to lena herself: hidden by department and by deletion.
      for (const key of ['deleted', 'mergedAway', 'foreign']) {
        const attempt = await post(`/tickets/${refs[key]}/reply`, lena, {
          csrf,
          key: uuidv7(),
          text: 'let me in',
          lang: 'en',
        });
        expect(attempt.status, key).toBe(404);
      }
      for (const key of ['omarOwn', 'hrTicket', 'mailCc', 'deleted', 'mergedAway']) {
        expect(await messagesOf(key), key).toHaveLength(0);
      }
      await setVisibility('all');
    });

    it('refuses a sender on the block list as it refuses a stranger', async () => {
      await seedTicket('blocked', { contactId: who.stranger ?? null });
      await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .insert(blockedSenders)
          .values({ brandId: brandA(), kind: 'email', value: 'stranger@example.com' }),
      );
      const sent = await reply(await cookieFor('stranger'), 'blocked', 'hello');
      expect(sent.status).toBe(404);
      expect(await messagesOf('blocked')).toHaveLength(0);
    });

    it('refuses an empty reply with a field error and keeps the text it was given', async () => {
      await seedTicket('empty', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');

      const empty = await reply(cookies, 'empty', '   ');
      expect(empty.status).toBe(422);
      expect(empty.body).toContain('Write a message before sending.');
      expect(empty.body).toContain('aria-invalid="true"');
      expect(await messagesOf('empty')).toHaveLength(0);

      const long = await reply(cookies, 'empty', 'x'.repeat(20_001));
      expect(long.status).toBe(422);
      expect(long.body).toContain('This message is too long.');
      expect(long.body).toContain('x'.repeat(20_001));
    });
  });

  describe('attachments', () => {
    it('stores an accepted file with the message and queues it for the media pipeline', async () => {
      await seedTicket('files', { contactId: who.mona ?? null });
      const sent = await reply(await cookieFor('mona'), 'files', 'See attached', {
        files: [
          { name: 'photo.png', type: 'image/png', content: PNG },
          { name: 'bill.pdf', type: 'application/pdf', content: PDF },
        ],
      });

      expect(sent.status).toBe(303);
      const [message] = await messagesOf('files');
      const rows = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(attachments)
          .where(eq(attachments.messageId, message?.id ?? '')),
      );
      expect(rows.map((row) => row.originalName).sort()).toEqual(['bill.pdf', 'photo.png']);
      expect(
        rows.every((row) => row.status === 'processing' && row.uploaderType === 'contact'),
      ).toBe(true);
      // Images are re-encoded and every file sniffed and scanned by `media.process`, queued here.
      const queued = (
        await withSystem(runtime.db, brandA(), (tx) =>
          tx.select().from(outbox).where(eq(outbox.event, 'attachment.uploaded')),
        )
      ).filter((row) =>
        rows.some((file) => file.id === (row.payload as { attachmentId?: string }).attachmentId),
      );
      expect(queued).toHaveLength(2);

      // The media job settles what was stored, and only then does the page offer it.
      const photo = rows.find((row) => row.originalName === 'photo.png');
      const outcome = await withSystem(runtime.db, brandA(), (tx) =>
        createMediaProcessor({ storage, tools: fakeTools(), scanner: undefined }).run({
          tx,
          payload: { brandId: brandA(), attachmentId: photo?.id ?? '' },
          log: silentLogger,
        }),
      );
      expect(outcome).toEqual({ status: 'ready' });
    });

    it('refuses bytes that are not the declared type, an unsupported type and too many files, naming the file, and stores nothing', async () => {
      await seedTicket('badFiles', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const before = await withSystem(runtime.db, brandA(), (tx) => tx.select().from(attachments));

      const fake = await reply(cookies, 'badFiles', 'text kept', {
        files: [
          { name: 'evil.png', type: 'image/png', content: Buffer.from('<script>x</script>') },
        ],
      });
      expect(fake.status).toBe(422);
      expect(fake.body).toContain('evil.png');
      expect(fake.body).toContain('is a type we cannot accept');
      expect(fake.body).toContain('text kept');

      const exe = await reply(cookies, 'badFiles', 'again', {
        files: [{ name: 'run.exe', type: 'application/x-msdownload', content: Buffer.from('MZ') }],
      });
      expect(exe.status).toBe(422);
      expect(exe.body).toContain('run.exe');

      const many = await reply(cookies, 'badFiles', 'many', {
        files: Array.from({ length: 6 }, (_, index) => ({
          name: `f${String(index)}.pdf`,
          type: 'application/pdf',
          content: PDF,
        })),
      });
      expect(many.status).toBe(422);
      expect(many.body).toContain('Attach no more than 5 files.');

      expect(await messagesOf('badFiles')).toHaveLength(0);
      expect(
        (await withSystem(runtime.db, brandA(), (tx) => tx.select().from(attachments))).length,
      ).toBe(before.length);
    });
  });

  describe('Mark as solved and the rating', () => {
    it('closes the requester’s ticket, attributes it to them in the activity and schedules the survey', async () => {
      await seedTicket('toSolve', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');

      const solved = await action(cookies, 'toSolve', 'solve');

      expect(solved.status).toBe(303);
      const row = await ticketRow('toSolve');
      expect(row?.statusId).toBe(status.closed);
      expect(row?.closedAt).not.toBeNull();
      const [closed] = await activityOf('toSolve', 'ticket.closed');
      expect(closed).toMatchObject({ actorType: 'customer', actorId: who.mona, via: 'portal' });
      expect(await eventsOf(t.toSolve ?? '', 'ticket.closed')).toHaveLength(1);
      expect(await eventsOf(t.toSolve ?? '', 'csat.requested')).toHaveLength(1);
      const page = await get(HOST_A, `/tickets/${refs.toSolve}`, cookies);
      expect(page.body).toContain('This ticket is solved');
      expect(page.body).not.toContain('Mark as solved');
    });

    it('does not let a coworker or a stranger solve it', async () => {
      await setVisibility('all');
      await seedTicket('omarSolve', { contactId: who.omar ?? null });
      const mona = await cookieFor('mona');
      const page = await pageOf(mona, refs.omarSolve ?? '');

      const coworker = await post(
        `/tickets/${refs.omarSolve}/solve`,
        mona,
        { csrf: page.csrf, lang: 'en' },
        { form: true },
      );
      const stranger = await action(await cookieFor('stranger'), 'omarSolve', 'solve');

      expect(coworker.status).toBe(404);
      expect(stranger.status).toBe(404);
      expect((await ticketRow('omarSolve'))?.closedAt).toBeNull();
    });

    it('records one rating of the survey of this close, from the requester, between 1 and 5', async () => {
      await seedTicket('rated', {
        contactId: who.mona ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - DAY),
      });
      const closedAt = (await ticketRow('rated'))?.closedAt ?? new Date();
      await withSystem(runtime.db, brandA(), (tx) =>
        tx.insert(csatResponses).values({
          brandId: brandA(),
          ticketId: t.rated ?? '',
          departmentId: supportId,
          closedAt,
          tokenHash: uuidv7(),
          expiresAt: new Date(Date.now() + 30 * DAY),
        }),
      );
      const cookies = await cookieFor('mona');
      expect((await get(HOST_A, `/tickets/${refs.rated}`, cookies)).body).toContain(
        'How did we do?',
      );

      expect((await action(cookies, 'rated', 'rating', { rating: '6' })).status).toBe(400);
      expect((await action(cookies, 'rated', 'rating', { rating: '0' })).status).toBe(400);
      expect((await action(cookies, 'rated', 'rating', { rating: '4' })).status).toBe(303);
      expect((await action(cookies, 'rated', 'rating', { rating: '1' })).status).toBe(303);

      const [survey] = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(csatResponses)
          .where(eq(csatResponses.ticketId, t.rated ?? '')),
      );
      expect(survey).toMatchObject({ rating: 4, ratedVia: 'portal' });
      expect(await eventsOf(t.rated ?? '', 'csat.received')).toHaveLength(1);
      const page = await get(HOST_A, `/tickets/${refs.rated}`, cookies);
      expect(page.body).toContain('You rated this 4 out of 5.');
      expect(page.body).not.toContain('How did we do?');
    });

    it('does not let a coworker rate', async () => {
      await setVisibility('all');
      await seedTicket('omarRated', {
        contactId: who.omar ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - DAY),
      });
      const attempt = await action(await cookieFor('mona'), 'omarRated', 'rating', { rating: '5' });
      expect(attempt.status).toBe(404);
    });
  });

  describe('a new ticket', () => {
    const newPage = async (cookies: Record<string, string>, query = '') =>
      get(HOST_A, `/tickets/new${query}`, cookies);

    const create = async (
      cookies: Record<string, string>,
      fields: Record<string, string>,
      files: readonly PostedFile[] = [],
    ) => {
      const page = await newPage(cookies);
      return post(
        '/tickets/new',
        cookies,
        {
          csrf: csrfOf(page.body),
          key: /name="key" value="([^"]+)"/.exec(page.body)?.[1] ?? uuidv7(),
          lang: 'en',
          ...fields,
        },
        { files },
      );
    };

    const lastTicket = (subject: string) =>
      withSystem(runtime.db, brandA(), async (tx) => {
        const [row] = await tx.select().from(tickets).where(eq(tickets.subject, subject));
        return row;
      });

    it('files the customer’s own portal ticket through the web form’s path and redirects to it', async () => {
      const cookies = await cookieFor('lena');
      const page = await newPage(cookies);
      expect(page.status).toBe(200);
      expect(page.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
      expect(page.body).not.toContain('name="email"');
      expect(page.body).not.toContain('Only I should see this ticket');

      const sent = await create(cookies, {
        subject: 'Where is order 55?',
        message: 'It has not arrived.',
      });

      expect(sent.status).toBe(303);
      const row = await lastTicket('Where is order 55?');
      expect(row).toMatchObject({
        channel: 'portal',
        contactId: who.lena,
        departmentId: supportId,
        portalPrivate: false,
      });
      expect(String(sent.headers.location)).toContain(`/tickets/${prefixA}-${String(row?.number)}`);
      const [message] = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(ticketMessages)
          .where(eq(ticketMessages.ticketId, row?.id ?? '')),
      );
      expect(message).toMatchObject({ channel: 'portal', authorId: who.lena, kind: 'public' });
      expect(await eventsOf(row?.id ?? '', 'ticket.created')).toHaveLength(1);
      const [created] = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(ticketActivity)
          .where(
            and(
              eq(ticketActivity.ticketId, row?.id ?? ''),
              eq(ticketActivity.action, 'ticket.created'),
            ),
          ),
      );
      expect(created).toMatchObject({ actorType: 'customer', actorId: who.lena, via: 'portal' });
      expect(created?.to).toMatchObject({
        arrival: { entry: 'portal', reason: 'chosen_by_customer' },
      });
    });

    it('shows the fields in error with the text kept, and files nothing', async () => {
      const cookies = await cookieFor('lena');
      // The brand's web form makes the subject required: the portal's form follows it.
      await owner.db.execute(
        sql`insert into web_form_settings (brand_id, enabled, fields) values (${brandA()}, false, ${JSON.stringify(
          [{ field: 'subject', shown: true, required: true }],
        )}::jsonb) on conflict (brand_id) do update set fields = excluded.fields`,
      );
      try {
        const bad = await create(cookies, { subject: '', message: '' });
        expect(bad.status).toBe(422);
        expect(bad.body).toContain('Add a subject, a few words are enough.');
        expect(bad.body).toContain('Tell us what you need.');
        expect(bad.body).toContain('aria-invalid="true"');
        expect(bad.body).toContain('aria-describedby="hd-nt-subject-error"');
      } finally {
        await owner.db.execute(
          sql`update web_form_settings set fields = '[]'::jsonb where brand_id = ${brandA()}`,
        );
      }
    });

    it('stores a double submit once', async () => {
      const cookies = await cookieFor('lena');
      const key = uuidv7();
      const page = await newPage(cookies);
      const fields = {
        csrf: csrfOf(page.body),
        key,
        lang: 'en',
        subject: 'Only once',
        message: 'm',
      };
      await post('/tickets/new', cookies, fields);
      await post('/tickets/new', cookies, fields);
      const rows = await withSystem(runtime.db, brandA(), (tx) =>
        tx.select().from(tickets).where(eq(tickets.subject, 'Only once')),
      );
      expect(rows).toHaveLength(1);
    });

    it('files only into a department the portal shows, whatever id was posted by hand', async () => {
      const cookies = await cookieFor('lena');
      const refused = await create(cookies, {
        subject: 'Sneaky',
        message: 'm',
        department: hrId,
      });
      expect(refused.status).toBe(422);
      expect(await lastTicket('Sneaky')).toBeUndefined();
    });

    it('offers the private mark only where the company can see tickets, and ignores a forged one', async () => {
      await setVisibility('all');
      const mona = await cookieFor('mona');
      const page = await newPage(mona);
      expect(page.body).toContain('Only I should see this ticket');
      expect(page.body).toContain('People at <bdi>Acme Trading</bdi> will not see it.');
      await create(mona, { subject: 'Mona private', message: 'm', private: 'on' });
      expect((await lastTicket('Mona private'))?.portalPrivate).toBe(true);

      // A customer with no account: the box is not drawn and a forged value changes nothing.
      await create(await cookieFor('lena'), {
        subject: 'Lena forged',
        message: 'm',
        private: 'on',
      });
      expect((await lastTicket('Lena forged'))?.portalPrivate).toBe(false);

      // An account that shows no tickets to coworkers: the same.
      await setVisibility('own');
      expect((await newPage(mona)).body).not.toContain('Only I should see this ticket');
      await create(mona, { subject: 'Mona own forged', message: 'm', private: 'on' });
      expect((await lastTicket('Mona own forged'))?.portalPrivate).toBe(false);
      await setVisibility('all');
    });

    it('links "New ticket about this" to the closed one it follows, and drops a link to anybody else’s', async () => {
      await seedTicket('followed', {
        contactId: who.mona ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - 30 * DAY),
      });
      await seedTicket('othersClosed', {
        contactId: who.omar ?? null,
        statusId: status.closed ?? '',
        closedAt: new Date(Date.now() - 30 * DAY),
      });
      const mona = await cookieFor('mona');
      const page = await newPage(mona, `?about=${refs.followed}`);
      expect(page.body).toContain(`will be linked to <bdi>${refs.followed}</bdi>`);

      await create(mona, {
        subject: 'Follow-up',
        message: 'Still broken',
        about: refs.followed ?? '',
      });
      const follow = await lastTicket('Follow-up');
      expect(follow?.parentId).toBe(t.followed);
      const continued = await activityOf('followed', 'ticket.continued');
      expect(continued).toHaveLength(1);
      const notes = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(ticketMessages)
          .where(
            and(eq(ticketMessages.ticketId, t.followed ?? ''), eq(ticketMessages.kind, 'system')),
          ),
      );
      expect(notes.map((note) => note.bodyText).join(' ')).toContain(
        `Continued in ${prefixA}-${String(follow?.number)}`,
      );

      // A coworker's closed ticket cannot be linked to: the ticket is filed, without the link.
      await create(mona, {
        subject: 'Nosy follow-up',
        message: 'm',
        about: refs.othersClosed ?? '',
      });
      expect((await lastTicket('Nosy follow-up'))?.parentId).toBeNull();
    });

    it('takes files through the same checks as a reply', async () => {
      const cookies = await cookieFor('lena');
      const withFile = await create(cookies, { subject: 'With a file', message: 'm' }, [
        { name: 'a.pdf', type: 'application/pdf', content: PDF },
      ]);
      expect(withFile.status).toBe(303);
      const row = await lastTicket('With a file');
      const rows = await withSystem(runtime.db, brandA(), (tx) =>
        tx
          .select()
          .from(attachments)
          .where(eq(attachments.ticketId, row?.id ?? '')),
      );
      expect(rows).toHaveLength(1);

      const fake = await create(cookies, { subject: 'Fake file', message: 'm' }, [
        { name: 'x.png', type: 'image/png', content: Buffer.from('nope') },
      ]);
      expect(fake.status).toBe(422);
      expect(fake.body).toContain('x.png');
      expect(await lastTicket('Fake file')).toBeUndefined();
    });
  });

  describe('the guard around every write', () => {
    it('refuses a missing or wrong CSRF token with 403 and stores nothing', async () => {
      await seedTicket('csrf', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const key = uuidv7();
      const none = await post(`/tickets/${refs.csrf}/reply`, cookies, {
        key,
        text: 'x',
        lang: 'en',
      });
      const wrong = await post(`/tickets/${refs.csrf}/reply`, cookies, {
        csrf: 'nope',
        key,
        text: 'x',
        lang: 'en',
      });
      const solve = await post(
        `/tickets/${refs.csrf}/solve`,
        cookies,
        { lang: 'en' },
        { form: true },
      );
      const created = await post('/tickets/new', cookies, { subject: 'No csrf', message: 'm' });

      expect([none.status, wrong.status, solve.status, created.status]).toEqual([
        403, 403, 403, 403,
      ]);
      expect(await messagesOf('csrf')).toHaveLength(0);
      expect((await ticketRow('csrf'))?.closedAt).toBeNull();
    });

    it('refuses a token from another session', async () => {
      const mona = await cookieFor('mona');
      const lena = await cookieFor('lena');
      await seedTicket('crossToken', { contactId: who.mona ?? null });
      const other = await pageOf(lena, refs.lenaOwn ?? 'HD-1');
      const attempt = await post(`/tickets/${refs.crossToken}/reply`, mona, {
        csrf: other.csrf,
        key: uuidv7(),
        text: 'x',
        lang: 'en',
      });
      expect(attempt.status).toBe(403);
    });

    it('refuses a cross-origin post with 403', async () => {
      await seedTicket('origin', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const page = await pageOf(cookies, refs.origin ?? '');
      const attempt = await post(
        `/tickets/${refs.origin}/reply`,
        cookies,
        { csrf: page.csrf, key: uuidv7(), text: 'x', lang: 'en' },
        { origin: 'https://evil.example' },
      );
      expect(attempt.status).toBe(403);
      expect(await messagesOf('origin')).toHaveLength(0);
    });

    it('sends a signed-out post to sign in, and refuses another brand’s session', async () => {
      await seedTicket('anon', { contactId: who.mona ?? null });
      const anon = await post(`/tickets/${refs.anon}/reply`, {}, { text: 'x' });
      expect(anon.status).toBe(303);
      expect(String(anon.headers.location)).toContain('/sign-in');
      const foreign = await post(
        `/tickets/${refs.anon}/reply`,
        await cookieFor('mona'),
        { csrf: 'x', text: 'x' },
        { host: HOST_B },
      );
      expect([303, 403, 404]).toContain(foreign.status);
      expect(await messagesOf('anon')).toHaveLength(0);
    });

    it('answers every write with private, no-store, never a GET', async () => {
      await seedTicket('headers', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const sent = await reply(cookies, 'headers', 'ok');
      const solved = await action(cookies, 'headers', 'solve');
      const refused = await post(`/tickets/${refs.headers}/reply`, cookies, { text: 'x' });
      for (const answer of [sent, solved, refused]) {
        expect(answer.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
      }
      // No state-changing GET: the same paths answer a GET with the page, and change nothing.
      const before = await ticketRow('headers');
      await get(HOST_A, `/tickets/${refs.headers}/solve`, cookies);
      await get(HOST_A, `/tickets/${refs.headers}/reply`, cookies);
      expect((await ticketRow('headers'))?.updatedAt).toEqual(before?.updatedAt);
    });

    it('limits replies per session and says how long is left', async () => {
      await seedTicket('flood', { contactId: who.mona ?? null });
      const cookies = await cookieFor('mona');
      const page = await pageOf(cookies, refs.flood ?? '');
      let last: Reply | undefined;
      for (let index = 0; index < 21; index += 1) {
        last = await post(`/tickets/${refs.flood}/reply`, cookies, {
          csrf: page.csrf,
          key: uuidv7(),
          text: `m${String(index)}`,
          lang: 'en',
        });
      }
      expect(last?.status).toBe(429);
      const wait = Number(last?.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(3600);
      expect(await messagesOf('flood')).toHaveLength(20);
    });

    it('leaves the customer policies write-free: a customer principal cannot insert anything itself', async () => {
      await seedTicket('direct', { contactId: who.mona ?? null });
      const context = customerContext({
        brandId: brandA(),
        contactId: who.mona ?? '',
        accountId: who.acme ?? null,
        sees: 'account',
        departmentIds: 'all',
      });
      await expect(
        withTenant(runtime.db, context, (tx) =>
          tx.insert(ticketMessages).values({
            brandId: brandA(),
            ticketId: t.direct ?? '',
            departmentId: supportId,
            seq: 999,
            kind: 'public',
            authorType: 'contact',
            authorId: who.mona ?? null,
            bodyHtml: '<p>x</p>',
            bodyText: 'x',
            channel: 'portal',
          }),
        ),
      ).rejects.toThrow();
      await expect(
        withTenant(runtime.db, context, (tx) =>
          tx
            .update(tickets)
            .set({ closedAt: new Date() })
            .where(eq(tickets.id, t.direct ?? '')),
        ),
      ).resolves.toBeDefined();
      expect((await ticketRow('direct'))?.closedAt).toBeNull();
    });
  });
});
