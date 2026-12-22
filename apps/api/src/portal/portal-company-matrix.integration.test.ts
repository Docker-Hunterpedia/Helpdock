import type { Env } from '@helpdock/config';
import {
  accounts,
  attachments,
  brandDomains,
  brands,
  contactIdentities,
  contacts,
  createDb,
  type DbHandle,
  departments,
  ticketMessages,
  ticketParticipants,
  ticketStatuses,
  tickets,
  uuidv7,
  withSystem,
} from '@helpdock/db';
import type { AccountRole, PortalVisibility } from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { FakeStorage } from '../testing/media.js';
import { asSystem, insertSession } from './portal-store.js';
import { hashToken, newToken } from './session-rules.js';

/**
 * M21-05, ADR 0060, exit criterion 2: every setting and role against every
 * kind of ticket, on every surface of the portal, through the api's own routes
 * and the real row-level-security policies.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 50).toString('base64');
const CONTAINER_STARTUP_MS = 120_000;
const HOST_A = 'help.acme.test';

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write('Skipping the M21-05 company view matrix: Docker is not available.\n');
}

const KINDS = [
  'own',
  'ownHidden',
  'coworker',
  'coworkerPrivate',
  'coworkerHidden',
  'privateCc',
] as const;
type Kind = (typeof KINDS)[number];

/**
 * How far a ticket opens: `none` is nowhere (not listed, 404 on the page, the
 * file, a reply and Mark as solved); `write` is listed, read, its file served
 * and a reply taken, and Mark as solved refused; `all` adds Mark as solved.
 */
type Reach = 'none' | 'write' | 'all';

type Row = readonly [PortalVisibility, AccountRole, Readonly<Record<Kind, Reach>>];

const reach = (coworker: Reach): Row[2] => ({
  own: 'all',
  ownHidden: 'none',
  coworker,
  coworkerPrivate: 'none',
  coworkerHidden: 'none',
  privateCc: 'write',
});

const MATRIX: readonly Row[] = [
  ['own', 'member', reach('none')],
  ['own', 'manager', reach('none')],
  ['managers', 'member', reach('none')],
  ['managers', 'manager', reach('write')],
  ['all', 'member', reach('write')],
  ['all', 'manager', reach('write')],
];

const SURFACES: Readonly<Record<Reach, readonly (string | boolean | number)[]>> = {
  // listed, page, file, reply, solve
  none: [false, 404, 404, 404, 404],
  write: [true, 200, 303, 303, 404],
  all: [true, 200, 303, 303, 303],
};

describe.skipIf(!hasDocker)('the company view, cell by cell (M21-05)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;
  let supportId = '';
  let hrId = '';
  let openStatus = '';
  let prefixA = '';
  let number = 700;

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

  const addPerson = async (accountId: string, accountRole: AccountRole) => {
    const id = uuidv7();
    const identityId = uuidv7();
    await withSystem(runtime.db, brandA(), async (tx) => {
      await tx
        .insert(contacts)
        .values({ id, brandId: brandA(), name: `P ${id}`, accountId, accountRole });
      await tx.insert(contactIdentities).values({
        id: identityId,
        brandId: brandA(),
        contactId: id,
        kind: 'email',
        value: `p-${id}@example.com`,
        verified: true,
        source: 'test',
      });
    });
    return { id, identityId, email: `p-${id}@example.com` };
  };

  /** A ticket with one public message and one file on it. */
  const addTicket = async (values: {
    readonly contactId: string;
    readonly departmentId?: string;
    readonly portalPrivate?: boolean;
  }) => {
    const id = uuidv7();
    const messageId = uuidv7();
    const fileId = uuidv7();
    number += 1;
    const departmentId = values.departmentId ?? supportId;
    await withSystem(runtime.db, brandA(), async (tx) => {
      await tx.insert(tickets).values({
        id,
        brandId: brandA(),
        number,
        prefix: prefixA,
        subject: `Subject ${String(number)}`,
        statusId: openStatus,
        channel: 'email',
        ...values,
        departmentId,
      });
      await tx.insert(ticketMessages).values({
        id: messageId,
        brandId: brandA(),
        ticketId: id,
        departmentId,
        seq: 1,
        kind: 'public',
        authorType: 'contact',
        authorId: values.contactId,
        bodyHtml: '<p>hello</p>',
        bodyText: 'hello',
        channel: 'email',
      });
      await tx.insert(attachments).values({
        id: fileId,
        brandId: brandA(),
        ticketId: id,
        departmentId,
        messageId,
        uploaderType: 'contact',
        uploaderId: values.contactId,
        s3Key: `brands/${brandA()}/tickets/${id}/${fileId}/original`,
        originalName: 'file.pdf',
        mime: 'application/pdf',
        size: 10,
        kind: 'file',
        status: 'ready',
        variants: { original: { mime: 'application/pdf', size: 10 } },
      });
    });
    return { id, fileId, reference: `${prefixA}-${String(number)}` };
  };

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
    app = await createApiApp({
      runtime,
      objectStorage: new FakeStorage('/tmp/helpdock-portal-matrix'),
    });
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });

    await owner.db.insert(brandDomains).values({
      brandId: brandA(),
      domain: HOST_A,
      kind: 'helpcenter',
      verifiedAt: new Date(),
      isPrimary: true,
      txtToken: 'helpdock-verify=a',
    });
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
      const [open] = await tx
        .select()
        .from(ticketStatuses)
        .where(and(eq(ticketStatuses.brandId, brandA()), eq(ticketStatuses.isDefault, true)));
      openStatus = open?.id ?? '';
    });
    const portal = JSON.stringify({ portal: { enabled: true, departmentIds: [supportId] } });
    await owner.db.execute(
      sql`update brands set settings = coalesce(settings, '{}'::jsonb) || ${portal}::jsonb where id = ${brandA()}`,
    );
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it.each(MATRIX)('under %s, a %s', async (visibility, role, expected) => {
    const accountId = uuidv7();
    await withSystem(runtime.db, brandA(), (tx) =>
      tx.insert(accounts).values({
        id: accountId,
        brandId: brandA(),
        name: `Co ${accountId}`,
        portalVisibility: visibility,
      }),
    );
    const viewer = await addPerson(accountId, role);
    const coworker = await addPerson(accountId, 'member');
    const seed: Readonly<Record<Kind, Parameters<typeof addTicket>[0]>> = {
      own: { contactId: viewer.id },
      ownHidden: { contactId: viewer.id, departmentId: hrId },
      coworker: { contactId: coworker.id },
      coworkerPrivate: { contactId: coworker.id, portalPrivate: true },
      coworkerHidden: { contactId: coworker.id, departmentId: hrId },
      privateCc: { contactId: coworker.id, portalPrivate: true },
    };
    const seededTickets = {} as Record<Kind, Awaited<ReturnType<typeof addTicket>>>;
    for (const kind of KINDS) {
      seededTickets[kind] = await addTicket(seed[kind]);
    }
    await withSystem(runtime.db, brandA(), (tx) =>
      tx.insert(ticketParticipants).values({
        brandId: brandA(),
        ticketId: seededTickets.privateCc.id,
        departmentId: supportId,
        contactId: viewer.id,
        address: viewer.email,
        source: 'agent',
      }),
    );

    const session = newToken();
    await asSystem(runtime.db, brandA(), (tx) =>
      insertSession(tx, {
        brandId: brandA(),
        contactId: viewer.id,
        identityId: viewer.identityId,
        tokenHash: hashToken(session),
        host: HOST_A,
        userAgentFamily: null,
        now: new Date(),
      }),
    );
    const cookies = { '__Host-hd_cs': session };
    const get = (url: string) =>
      app.inject({
        method: 'GET',
        url,
        headers: { host: HOST_A },
        remoteAddress: '203.0.113.9',
        cookies,
      });
    const post = (url: string, fields: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url,
        headers: { host: HOST_A, 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams(fields).toString(),
        remoteAddress: '203.0.113.9',
        cookies,
      });

    const lists = [(await get('/tickets')).body, (await get('/tickets?scope=company')).body];
    const csrf =
      /name="csrf" value="([^"]+)"/.exec(
        (await get(`/tickets/${seededTickets.own.reference}`)).body,
      )?.[1] ?? '';
    const actual = {} as Record<Kind, readonly (string | boolean | number)[]>;
    for (const kind of KINDS) {
      const { reference, fileId } = seededTickets[kind];
      const path = `/tickets/${reference}`;
      const listed = lists.some((body) => body.includes(`dir="ltr">${reference}<`));
      const page = (await get(path)).statusCode;
      const file = (await get(`${path}/attachments/${fileId}`)).statusCode;
      const sent = await post(`${path}/reply`, { csrf, key: uuidv7(), text: 'hi', lang: 'en' });
      const solved = await post(`${path}/solve`, { csrf, lang: 'en' });
      actual[kind] = [listed, page, file, sent.statusCode, solved.statusCode];
    }

    expect(actual).toEqual(
      Object.fromEntries(KINDS.map((kind) => [kind, SURFACES[expected[kind]]])),
    );
  });
});
