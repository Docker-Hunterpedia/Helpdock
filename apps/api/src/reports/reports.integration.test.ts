import { createHash } from 'node:crypto';
import type { Env } from '@helpdock/config';
import {
  aiCalls,
  brands,
  csatResponses,
  type Db,
  departments,
  hcArticles,
  hcArticleViews,
  hcCategories,
  hcSearchLog,
  hcSections,
  reportDaily,
  seedBrandStatuses,
  tags,
  ticketMessages,
  ticketSlaClocks,
  ticketStatuses,
  tickets,
  ticketTags,
  users,
  uuidv7,
  widgetVisitors,
  withSystem,
} from '@helpdock/db';
import type { Principal, ProductMetrics, ReportSummary, TicketChannel } from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_PRINCIPAL_ENV_KEY, DEV_PRINCIPAL_HEADER } from '../auth/principal-resolver.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { runBrandRollup } from './rollup.job.js';
import { REPORT_ROLLUP_VERSION } from './rollup.repository.js';

/**
 * M8-04's exit criterion: "Reports match seeded data in an integration test."
 *
 * Tickets, replies, SLA clocks, CSAT ratings, help center searches and
 * article views are seeded with known times over three days; `stats.rollup`
 * runs against a real Postgres; and every number the report serves is the
 * one worked out by hand below. Around that: spam, merged and deleted tickets
 * count nowhere, a Team Leader sees only their departments, brand B's tickets
 * never reach brand A's report, "count reopens" changes what it should, a
 * second rollup changes nothing, and the CSV export is safe to open.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 41).toString('base64');
const DAY_MS = 86_400_000;

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the reports integration tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

const BRAND_A = uuidv7();
const BRAND_B = uuidv7();
const SUPPORT = uuidv7();
const BILLING = uuidv7();
const OTHER_DEPARTMENT = uuidv7();
const ADMIN = uuidv7();
const AGENT_ONE = uuidv7();
const VISITOR = uuidv7();
const ARTICLE = uuidv7();

/** Three days that end the day before yesterday, all in UTC, the brand's zone. */
const BASE = Math.floor((Date.now() - 5 * DAY_MS) / DAY_MS) * DAY_MS;
const DAY = [0, 1, 2].map((offset) => new Date(BASE + offset * DAY_MS).toISOString().slice(0, 10));
const at = (day: 0 | 1 | 2, time: string): Date => new Date(`${DAY[day]}T${time}:00.000Z`);
const isoWeekday = (day: 0 | 1 | 2): number => ((at(day, '00:00').getUTCDay() + 6) % 7) + 1;
const FROM = DAY[0] ?? '';
const TO = DAY[2] ?? '';

const principal = (
  role: 'admin' | 'team_leader' | 'viewer' | 'agent',
  departmentIds: string[] | 'all' = 'all',
): Principal => ({
  type: 'staff',
  id: ADMIN,
  brands: { [BRAND_A]: { role, departmentIds } },
  installAdmin: true,
});

describe.skipIf(!hasDocker)('reports', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let number = 0;
  /** The seeded tickets the tag and backlog tests point at. */
  const seeded: Record<
    't1' | 't2' | 't3' | 'spam' | 'merged' | 'deleted' | 't7' | 'brandB',
    string
  > = {
    t1: '',
    t2: '',
    t3: '',
    spam: '',
    merged: '',
    deleted: '',
    t7: '',
    brandB: '',
  };

  const db = (): Db => runtime.db;

  const get = (url: string, as: Principal = principal('admin')) =>
    app.inject({ method: 'GET', url, headers: { [DEV_PRINCIPAL_HEADER]: JSON.stringify(as) } });

  const report = async (query = '', as?: Principal): Promise<ReportSummary> => {
    const response = await get(`/api/brands/${BRAND_A}/reports?from=${FROM}&to=${TO}${query}`, as);
    expect(response.statusCode).toBe(200);
    return response.json<ReportSummary>();
  };

  const rollUp = (brandId: string) =>
    runBrandRollup({ db: db(), brandId, jobId: 'stats.rollup.test', now: new Date() });

  const statusIds = async (brandId: string): Promise<Record<string, string>> =>
    withSystem(db(), brandId, async (tx) => {
      const rows = await tx
        .select({ id: ticketStatuses.id, name: ticketStatuses.name })
        .from(ticketStatuses);
      return Object.fromEntries(rows.map((row) => [row.name, row.id]));
    });

  interface TicketSeed {
    readonly brandId?: string;
    readonly departmentId: string;
    readonly channel: TicketChannel;
    readonly priority: 'low' | 'medium' | 'high' | 'urgent';
    readonly status: 'Open' | 'Awaiting customer' | 'Closed' | 'Spam';
    readonly createdAt: Date;
    readonly closedAt?: Date;
    readonly assigneeId?: string;
    readonly deletedAt?: Date;
    readonly mergedIntoId?: string;
    readonly visitorId?: string;
  }

  const seedTicket = async (seed: TicketSeed): Promise<string> => {
    const brandId = seed.brandId ?? BRAND_A;
    const id = uuidv7();
    number += 1;
    const statuses = await statusIds(brandId);
    await withSystem(db(), brandId, (tx) =>
      tx.insert(tickets).values({
        id,
        brandId,
        departmentId: seed.departmentId,
        number,
        prefix: 'RP',
        subject: `Ticket ${number}`,
        statusId: statuses[seed.status] ?? '',
        priority: seed.priority,
        channel: seed.channel,
        createdAt: seed.createdAt,
        closedAt: seed.closedAt ?? null,
        assigneeId: seed.assigneeId ?? null,
        deletedAt: seed.deletedAt ?? null,
        mergedIntoId: seed.mergedIntoId ?? null,
        visitorId: seed.visitorId ?? null,
      }),
    );
    return id;
  };

  const reply = (ticketId: string, authorId: string, createdAt: Date) =>
    withSystem(db(), BRAND_A, (tx) =>
      tx.insert(ticketMessages).values({
        brandId: BRAND_A,
        ticketId,
        departmentId: SUPPORT,
        seq: 1,
        kind: 'public',
        authorType: 'staff',
        authorId,
        bodyHtml: '<p>On it.</p>',
        bodyText: 'On it.',
        channel: 'email',
        createdAt,
      }),
    );

  const rate = (ticketId: string, departmentId: string, rating: number, ratedAt: Date) =>
    withSystem(db(), BRAND_A, (tx) =>
      tx.insert(csatResponses).values({
        brandId: BRAND_A,
        ticketId,
        departmentId,
        closedAt: ratedAt,
        tokenHash: `token-${ticketId}`,
        expiresAt: new Date(ratedAt.getTime() + DAY_MS),
        rating,
        ratedAt,
      }),
    );

  const clock = (
    ticketId: string,
    values: {
      kind: 'first_response' | 'next_response' | 'resolution';
      cycle: number;
      startedAt: Date;
      satisfiedAt?: Date;
      breachedAt?: Date;
      pausedTotalMs?: number;
    },
  ) =>
    withSystem(db(), BRAND_A, (tx) =>
      tx.insert(ticketSlaClocks).values({
        brandId: BRAND_A,
        ticketId,
        departmentId: SUPPORT,
        kind: values.kind,
        cycle: values.cycle,
        isCurrent: true,
        targetMinutes: 60,
        timeMode: 'calendar',
        startedAt: values.startedAt,
        checkpointAt: values.startedAt,
        satisfiedAt: values.satisfiedAt ?? null,
        breachedAt: values.breachedAt ?? null,
        pausedTotalMs: values.pausedTotalMs ?? 0,
      }),
    );

  const seed = async (): Promise<void> => {
    await db()
      .insert(brands)
      .values([
        { id: BRAND_A, name: 'Acme', prefix: 'ACME', timezone: 'UTC' },
        { id: BRAND_B, name: 'Globex', prefix: 'GLOBEX', timezone: 'UTC' },
      ]);
    await db()
      .insert(users)
      .values([
        {
          id: ADMIN,
          email: 'admin@acme.example',
          name: 'Ada Admin',
          status: 'active',
          installAdmin: true,
        },
        { id: AGENT_ONE, email: 'one@acme.example', name: 'Omar One', status: 'active' },
      ]);
    await withSystem(db(), BRAND_A, async (tx) => {
      await seedBrandStatuses(tx, BRAND_A);
      await tx.insert(departments).values([
        { id: SUPPORT, brandId: BRAND_A, name: 'Support' },
        // A name a spreadsheet would run as a formula, for the export.
        { id: BILLING, brandId: BRAND_A, name: '=SUM(1+1)' },
      ]);
      await tx
        .insert(widgetVisitors)
        .values({ id: VISITOR, brandId: BRAND_A, secretHash: 'visitor' });
      const category = uuidv7();
      const section = uuidv7();
      await tx.insert(hcCategories).values({
        id: category,
        brandId: BRAND_A,
        slug: 'returns',
        names: { en: 'Returns', ar: '' },
      });
      await tx.insert(hcSections).values({
        id: section,
        brandId: BRAND_A,
        categoryId: category,
        slug: 'refunds',
        names: { en: 'Refunds', ar: '' },
      });
      await tx
        .insert(hcArticles)
        .values({ id: ARTICLE, brandId: BRAND_A, sectionId: section, slug: 'refund-timelines' });
    });
    await withSystem(db(), BRAND_B, async (tx) => {
      await seedBrandStatuses(tx, BRAND_B);
      await tx
        .insert(departments)
        .values({ id: OTHER_DEPARTMENT, brandId: BRAND_B, name: 'Support' });
    });

    // T1: email, answered by agent one after 30 minutes, closed a day later, rated 5.
    const t1 = await seedTicket({
      departmentId: SUPPORT,
      channel: 'email',
      priority: 'high',
      status: 'Closed',
      createdAt: at(0, '09:15'),
      closedAt: at(1, '09:15'),
      assigneeId: AGENT_ONE,
    });
    await reply(t1, AGENT_ONE, at(0, '09:45'));
    await rate(t1, SUPPORT, 5, at(1, '12:00'));
    seeded.t1 = t1;

    // T2: chat, under SLA clocks — answered in an hour with ten minutes paused
    // waiting on the customer, resolution breached a day later, then reopened
    // and answered again on day 2. Still open, with agent one.
    const t2 = await seedTicket({
      departmentId: SUPPORT,
      channel: 'chat',
      priority: 'medium',
      status: 'Open',
      createdAt: at(0, '14:00'),
      assigneeId: AGENT_ONE,
    });
    await reply(t2, AGENT_ONE, at(0, '15:00'));
    await clock(t2, {
      kind: 'first_response',
      cycle: 0,
      startedAt: at(0, '14:00'),
      satisfiedAt: at(0, '15:00'),
      pausedTotalMs: 600_000,
    });
    seeded.t2 = t2;
    await clock(t2, {
      kind: 'resolution',
      cycle: 0,
      startedAt: at(0, '14:00'),
      breachedAt: at(1, '14:00'),
    });
    await clock(t2, {
      kind: 'next_response',
      cycle: 1,
      startedAt: at(2, '09:00'),
      satisfiedAt: at(2, '10:00'),
    });

    // T3: email in Billing, filed by the widget visitor half an hour after they read an article.
    const t3 = await seedTicket({
      departmentId: BILLING,
      channel: 'email',
      priority: 'low',
      status: 'Open',
      createdAt: at(1, '08:00'),
      visitorId: VISITOR,
    });
    seeded.t3 = t3;

    // Spam, merged and deleted tickets count nowhere.
    seeded.spam = await seedTicket({
      departmentId: SUPPORT,
      channel: 'email',
      priority: 'medium',
      status: 'Spam',
      createdAt: at(1, '10:00'),
      closedAt: at(1, '10:05'),
    });
    seeded.merged = await seedTicket({
      departmentId: BILLING,
      channel: 'email',
      priority: 'medium',
      status: 'Open',
      createdAt: at(1, '11:00'),
      mergedIntoId: t3,
    });
    seeded.deleted = await seedTicket({
      departmentId: BILLING,
      channel: 'email',
      priority: 'medium',
      status: 'Open',
      createdAt: at(2, '10:30'),
      deletedAt: at(2, '11:00'),
    });

    // T7: a form ticket in Billing, answered by the admin in two hours, closed after eight, rated 2.
    const t7 = await seedTicket({
      departmentId: BILLING,
      channel: 'form',
      priority: 'urgent',
      status: 'Closed',
      createdAt: at(2, '10:00'),
      closedAt: at(2, '18:00'),
      assigneeId: ADMIN,
    });
    await reply(t7, ADMIN, at(2, '12:00'));
    await rate(t7, BILLING, 2, at(2, '19:00'));
    seeded.t7 = t7;

    // Brand B: one API ticket, which must never reach brand A's report.
    seeded.brandB = await seedTicket({
      brandId: BRAND_B,
      departmentId: OTHER_DEPARTMENT,
      channel: 'api',
      priority: 'high',
      status: 'Open',
      createdAt: at(0, '05:00'),
    });

    await withSystem(db(), BRAND_A, async (tx) => {
      const search = (query: string, hits: number, opened: boolean) => ({
        brandId: BRAND_A,
        query,
        locale: 'en' as const,
        source: 'help_center' as const,
        hits,
        openedAt: opened ? at(1, '07:01') : null,
        createdAt: at(1, '07:00'),
      });
      await tx
        .insert(hcSearchLog)
        .values([
          search('refund', 2, true),
          search('refund', 2, false),
          search('refund', 2, false),
          search('warranty', 0, false),
          search('warranty', 0, false),
        ]);
      const viewHash = (key: string) =>
        createHash('sha256').update(`${BRAND_A}:${key}`).digest('hex');
      await tx.insert(hcArticleViews).values([
        {
          brandId: BRAND_A,
          articleId: ARTICLE,
          visitorHash: viewHash(`widget:${VISITOR}`),
          day: DAY[1] ?? '',
          locale: 'en',
          createdAt: at(1, '07:30'),
        },
        {
          brandId: BRAND_A,
          articleId: ARTICLE,
          visitorHash: viewHash('cookie-visitor'),
          day: DAY[1] ?? '',
          locale: 'en',
          createdAt: at(1, '09:00'),
        },
      ]);
    });

    await rollUp(BRAND_A);
    await rollUp(BRAND_B);
  };

  beforeAll(async () => {
    process.env[DEV_PRINCIPAL_ENV_KEY] = '1';
    [postgres, redis] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer(REDIS_IMAGE).start(),
    ]);
    const env = {
      APP_URL: 'https://support.example.com',
      APP_ROLE: 'api',
      APP_MASTER_KEY: MASTER_KEY,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: 0,
      TRUST_PROXY: false,
      DATABASE_URL: `postgres://helpdock_app:${APP_ROLE_PASSWORD}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`,
      DATABASE_MIGRATION_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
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
    } as Env;
    runtime = await createRuntime({
      env,
      logger: createLogger({
        env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
        level: 'silent',
      }),
    });
    app = await createApiApp({ runtime });
    await seed();
  }, 400_000);

  afterAll(async () => {
    delete process.env[DEV_PRINCIPAL_ENV_KEY];
    await app?.close();
    await runtime?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  describe('the summary matches the seeded tickets', () => {
    it('counts volume by day, channel, priority and status, leaving spam, merged and deleted out', async () => {
      const { volume } = await report();

      expect(volume.created).toBe(4);
      expect(volume.resolved).toBe(2);
      expect(volume.byDay).toEqual([
        { day: DAY[0], created: 2, resolved: 0 },
        { day: DAY[1], created: 1, resolved: 1 },
        { day: DAY[2], created: 1, resolved: 1 },
      ]);
      expect(volume.byChannel).toEqual([
        { channel: 'email', created: 2, resolved: 1 },
        { channel: 'chat', created: 1, resolved: 0 },
        { channel: 'form', created: 1, resolved: 1 },
      ]);
      expect(volume.byPriority).toEqual(
        expect.arrayContaining([
          { priority: 'high', created: 1, resolved: 1 },
          { priority: 'medium', created: 1, resolved: 0 },
          { priority: 'low', created: 1, resolved: 0 },
          { priority: 'urgent', created: 1, resolved: 1 },
        ]),
      );
      expect(volume.byStatus.map(({ name, tickets: n }) => [name, n])).toEqual([
        ['Open', 2],
        ['Closed', 2],
      ]);
    });

    it('stacks each day by channel, priority and status, leaving empty cells out', async () => {
      const { volume } = await report();
      const statusName = new Map(volume.byStatus.map((row) => [row.statusId, row.name]));

      expect(volume.byDayAndChannel).toEqual([
        { day: DAY[0], channel: 'email', created: 1 },
        { day: DAY[0], channel: 'chat', created: 1 },
        { day: DAY[1], channel: 'email', created: 1 },
        { day: DAY[2], channel: 'form', created: 1 },
      ]);
      expect(volume.byDayAndPriority).toEqual([
        { day: DAY[0], priority: 'medium', created: 1 },
        { day: DAY[0], priority: 'high', created: 1 },
        { day: DAY[1], priority: 'low', created: 1 },
        { day: DAY[2], priority: 'urgent', created: 1 },
      ]);
      expect(
        volume.byDayAndStatus.map((row) => [row.day, statusName.get(row.statusId), row.tickets]),
      ).toEqual([
        [DAY[0], 'Open', 1],
        [DAY[0], 'Closed', 1],
        [DAY[1], 'Open', 1],
        [DAY[2], 'Closed', 1],
      ]);
    });

    it('takes first-response and resolution percentiles over every sample, less paused time', async () => {
      const summary = await report();

      // 30 min (T1, no clock), 50 min (T2's clock: an hour less ten minutes paused), 2 h (T7).
      expect(summary.firstResponse).toEqual({ count: 3, medianMs: 3_000_000, p90Ms: 6_360_000 });
      // 24 h (T1) and 8 h (T7); T2's resolution clock breached and never satisfied.
      expect(summary.resolution).toEqual({ count: 2, medianMs: 57_600_000, p90Ms: 80_640_000 });
    });

    it('reports SLA compliance from the initial clocks', async () => {
      const { sla } = await report();

      expect(sla).toEqual({
        response: { met: 1, breached: 0, compliance: 1 },
        resolution: { met: 0, breached: 1, compliance: 0 },
        // Both of T2's clocks; no other ticket has any.
        byPriority: [{ priority: 'medium', met: 1, breached: 1, compliance: 0.5 }],
        countsReopens: false,
      });
    });

    it('draws the backlog as the tickets open at the end of each day', async () => {
      expect((await report()).backlog).toEqual([
        { day: DAY[0], open: 2 },
        { day: DAY[1], open: 2 },
        { day: DAY[2], open: 2 },
      ]);
    });

    it('summarises CSAT', async () => {
      const { csat } = await report();

      expect(csat).toMatchObject({ responses: 2, average: 3.5, satisfied: 0.5 });
      expect(csat.distribution.map((row) => row.responses)).toEqual([0, 1, 0, 0, 1]);
    });

    it("counts each agent's work, with the times, SLA and ratings of their tickets", async () => {
      const summary = await report();

      expect(summary.agents).toEqual([
        {
          agentId: AGENT_ONE,
          name: 'Omar One',
          replies: 2,
          resolved: 1,
          assignedOpen: 1,
          // T1's 30 minutes and T2's 50; T1's day to close (T2's resolution breached).
          firstResponse: { count: 2, medianMs: 2_400_000 },
          resolution: { count: 1, medianMs: 86_400_000 },
          sla: { met: 1, breached: 1, compliance: 0.5 },
          csat: { responses: 1, average: 5 },
        },
        {
          agentId: ADMIN,
          name: 'Ada Admin',
          replies: 1,
          resolved: 1,
          assignedOpen: 0,
          firstResponse: { count: 1, medianMs: 7_200_000 },
          resolution: { count: 1, medianMs: 28_800_000 },
          sla: { met: 0, breached: 0, compliance: null },
          csat: { responses: 1, average: 2 },
        },
      ]);
      // T3, open in Billing with nobody on it.
      expect(summary.unassignedOpen).toBe(1);
      expect(summary.agentChoices).toEqual([
        { agentId: ADMIN, name: 'Ada Admin' },
        { agentId: AGENT_ONE, name: 'Omar One' },
      ]);
    });

    it('puts every created ticket in its weekday and hour', async () => {
      expect((await report()).busiestHours).toEqual(
        [
          { weekday: isoWeekday(0), hour: 9, created: 1 },
          { weekday: isoWeekday(0), hour: 14, created: 1 },
          { weekday: isoWeekday(1), hour: 8, created: 1 },
          { weekday: isoWeekday(2), hour: 10, created: 1 },
        ].sort((a, b) => a.weekday - b.weekday || a.hour - b.hour),
      );
    });

    it('lists the top and the zero-result searches', async () => {
      expect((await report()).searches).toEqual({
        top: [
          { query: 'refund', locale: 'en', searches: 3, openedRate: 1 / 3 },
          { query: 'warranty', locale: 'en', searches: 2, openedRate: 0 },
        ],
        zeroResult: [{ query: 'warranty', locale: 'en', searches: 2 }],
      });
    });

    it('reports AI cost from ai_calls in the range, and no deflection before auto-reply exists', async () => {
      const call = (brandId: string, createdAt: Date, costUsd: number) => ({
        brandId,
        feature: 'assist.summarize',
        provider: 'openai',
        model: 'gpt-4o-mini',
        status: 'ok' as const,
        tokensIn: 100,
        tokensOut: 20,
        costUsd,
        createdAt,
      });
      await withSystem(db(), BRAND_A, (tx) =>
        tx.insert(aiCalls).values([
          call(BRAND_A, at(0, '09:00'), 0.01),
          call(BRAND_A, at(2, '23:00'), 0.02),
          // The day after the range.
          call(BRAND_A, new Date(at(2, '23:00').getTime() + 2 * 3_600_000), 5),
        ]),
      );
      await withSystem(db(), BRAND_B, (tx) =>
        tx.insert(aiCalls).values(call(BRAND_B, at(1, '12:00'), 7)),
      );

      const { ai } = await report();

      expect(ai).toMatchObject({
        available: true,
        deflection: { eligible: 0, deflected: 0, rate: null },
        cost: { calls: 2, tokensIn: 200, tokensOut: 40 },
      });
      expect(ai.available && ai.cost.costUsd).toBeCloseTo(0.03, 6);
    });

    it('never shows another brand’s tickets', async () => {
      const { volume } = await report();

      expect(volume.byChannel.map((row) => row.channel)).not.toContain('api');
    });
  });

  describe('filters and department scope', () => {
    it('narrows to a department and to a channel', async () => {
      expect((await report(`&departmentId=${BILLING}`)).volume.created).toBe(2);
      expect((await report('&channel=email')).volume.created).toBe(2);
      expect((await report(`&departmentId=${BILLING}&channel=form`)).volume.created).toBe(1);
    });

    it("narrows to an agent's tickets and work, and still offers every agent", async () => {
      const summary = await report(`&agentId=${AGENT_ONE}`);

      expect(summary.filters.agentId).toBe(AGENT_ONE);
      expect(summary.volume.created).toBe(2);
      expect(summary.volume.byStatus.map(({ name, tickets: n }) => [name, n])).toEqual([
        ['Open', 1],
        ['Closed', 1],
      ]);
      expect(summary.backlog.map((day) => day.open)).toEqual([2, 1, 1]);
      expect(summary.agents.map((agent) => agent.agentId)).toEqual([AGENT_ONE]);
      expect(summary.unassignedOpen).toBe(0);
      expect(summary.agentChoices).toHaveLength(2);
    });

    it("gives a Team Leader their departments' numbers, and zeroes for another's", async () => {
      const lead = principal('team_leader', [SUPPORT]);

      expect((await report('', lead)).volume.created).toBe(2);
      expect((await report('', lead)).agents.map((agent) => agent.agentId)).toEqual([AGENT_ONE]);
      expect((await report(`&departmentId=${BILLING}`, lead)).volume.created).toBe(0);
    });

    it('serves a Viewer and refuses an Agent', async () => {
      await report('', principal('viewer'));
      const refused = await get(
        `/api/brands/${BRAND_A}/reports?from=${FROM}&to=${TO}`,
        principal('agent'),
      );
      expect(refused.statusCode).toBe(403);
    });

    it('refuses a range that ends before it starts', async () => {
      const response = await get(`/api/brands/${BRAND_A}/reports?from=${TO}&to=${FROM}`);
      expect(response.statusCode).toBe(400);
    });
  });

  describe('volume by tag and backlog by status (M14-29)', () => {
    const REFUND = uuidv7();
    const VIP = uuidv7();
    const UNUSED = uuidv7();
    const B_REFUND = uuidv7();

    const tagTickets = (
      brandId: string,
      rows: readonly { ticketId: string; tagId: string; departmentId: string }[],
    ) =>
      withSystem(db(), brandId, (tx) =>
        tx.insert(ticketTags).values(rows.map((row) => ({ ...row, brandId }))),
      );

    beforeAll(async () => {
      await withSystem(db(), BRAND_A, (tx) =>
        tx.insert(tags).values([
          { id: REFUND, brandId: BRAND_A, name: 'refund', nameAr: 'استرداد' },
          { id: VIP, brandId: BRAND_A, name: '=vip' },
          { id: UNUSED, brandId: BRAND_A, name: 'unused' },
        ]),
      );
      await withSystem(db(), BRAND_B, (tx) =>
        tx.insert(tags).values({ id: B_REFUND, brandId: BRAND_B, name: 'refund' }),
      );
      // Waiting on the customer in Billing with nobody on it, created today:
      // after the range, so in the backlog now and in no tag count.
      const waiting = await seedTicket({
        departmentId: BILLING,
        channel: 'chat',
        priority: 'low',
        status: 'Awaiting customer',
        createdAt: new Date(),
      });
      await tagTickets(BRAND_A, [
        { ticketId: seeded.t1, tagId: REFUND, departmentId: SUPPORT },
        { ticketId: seeded.t1, tagId: VIP, departmentId: SUPPORT },
        { ticketId: seeded.t2, tagId: REFUND, departmentId: SUPPORT },
        { ticketId: seeded.t3, tagId: REFUND, departmentId: BILLING },
        { ticketId: seeded.t7, tagId: VIP, departmentId: BILLING },
        { ticketId: seeded.spam, tagId: REFUND, departmentId: SUPPORT },
        { ticketId: seeded.merged, tagId: REFUND, departmentId: BILLING },
        { ticketId: seeded.deleted, tagId: VIP, departmentId: BILLING },
        { ticketId: waiting, tagId: REFUND, departmentId: BILLING },
      ]);
      await tagTickets(BRAND_B, [
        { ticketId: seeded.brandB, tagId: B_REFUND, departmentId: OTHER_DEPARTMENT },
      ]);
      // Today's rollup takes today's ticket in, as the hourly run would.
      await rollUp(BRAND_A);
    });

    const tagCounts = (summary: ReportSummary) =>
      summary.volume.byTag.map((row) => [row.name, row.tickets]);
    const backlogRows = (summary: ReportSummary) =>
      summary.backlogByStatus.byStatus.map((row) => [row.name, row.open, row.unassigned]);

    it('counts the tickets created in the range per tag, a ticket under each of its tags', async () => {
      const summary = await report();

      // T1, T2 and T3 carry refund; T1 and T7 carry =vip. The spam, merged and
      // deleted tickets and today's ticket carry one too and count in neither;
      // a tag on no ticket has no row.
      expect(tagCounts(summary)).toEqual([
        ['refund', 3],
        ['=vip', 2],
      ]);
      expect(summary.volume.byTag[0]).toMatchObject({ tagId: REFUND, nameAr: 'استرداد' });
    });

    it('counts the tickets open now by status, with the unassigned ones', async () => {
      const summary = await report();
      const { backlogByStatus } = summary;

      // T2 (agent one) and T3 (nobody) are Open; today's ticket waits, unassigned.
      expect(backlogRows(summary)).toEqual([
        ['Open', 2, 1],
        ['Awaiting customer', 1, 1],
      ]);
      expect(backlogByStatus).toMatchObject({ open: 3, unassigned: 2 });
      expect(backlogByStatus.unassignedShare).toBeCloseTo(2 / 3, 10);
    });

    it('narrows both to a department, a channel and an agent', async () => {
      const billing = await report(`&departmentId=${BILLING}`);
      const agentOne = await report(`&agentId=${AGENT_ONE}`);

      expect(tagCounts(billing)).toEqual([
        ['=vip', 1],
        ['refund', 1],
      ]);
      expect(backlogRows(billing)).toEqual([
        ['Open', 1, 1],
        ['Awaiting customer', 1, 1],
      ]);
      expect(backlogRows(await report('&channel=chat'))).toEqual([
        ['Open', 1, 0],
        ['Awaiting customer', 1, 1],
      ]);
      expect(tagCounts(agentOne)).toEqual([
        ['refund', 2],
        ['=vip', 1],
      ]);
      expect(agentOne.backlogByStatus).toMatchObject({ open: 1, unassigned: 0 });
    });

    it("gives a Team Leader in Support Support's tickets only, and nothing of Billing's", async () => {
      const lead = principal('team_leader', [SUPPORT]);
      const support = await report('', lead);
      const billing = await report(`&departmentId=${BILLING}`, lead);

      expect(tagCounts(support)).toEqual([
        ['refund', 2],
        ['=vip', 1],
      ]);
      expect(backlogRows(support)).toEqual([['Open', 1, 0]]);
      expect(support.backlogByStatus.unassignedShare).toBe(0);
      expect(billing.volume.byTag).toEqual([]);
      expect(billing.backlogByStatus).toEqual({
        open: 0,
        unassigned: 0,
        unassignedShare: null,
        byStatus: [],
      });
    });

    it("never counts brand B's tags or tickets", async () => {
      const summary = await report();

      expect(summary.volume.byTag.map((row) => row.tagId)).not.toContain(B_REFUND);
      expect(summary.backlogByStatus.open).toBe(3);
    });

    it('exports every tag with tickets as CSV under the reader’s scope, a formula-like name as text', async () => {
      const exportOf = (as?: Principal) =>
        get(`/api/brands/${BRAND_A}/reports/exports/volume_by_tag?from=${FROM}&to=${TO}`, as);

      const response = await exportOf();
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="helpdock-volume-by-tag-${FROM}-${TO}.csv"`,
      );
      expect(response.body.trimEnd().split('\r\n')).toEqual([
        'tag_id,tag,tag_ar,created',
        `${REFUND},refund,استرداد,3`,
        `${VIP},'=vip,,2`,
      ]);
      expect(
        (await exportOf(principal('team_leader', [SUPPORT]))).body.trimEnd().split('\r\n'),
      ).toEqual(['tag_id,tag,tag_ar,created', `${REFUND},refund,استرداد,2`, `${VIP},'=vip,,1`]);
      expect((await exportOf(principal('agent'))).statusCode).toBe(403);
    });
  });

  describe('the rollup', () => {
    it('leaves the same rows behind when it runs again', async () => {
      const rows = () =>
        withSystem(db(), BRAND_A, async (tx) => {
          const [row] = await tx.select({ n: count() }).from(reportDaily);
          return row?.n ?? 0;
        });
      const before = await report();
      const counted = await rows();

      await rollUp(BRAND_A);

      expect(await rows()).toBe(counted);
      expect({ ...(await report()), computedAt: null }).toEqual({ ...before, computedAt: null });
    });

    it('counts reopened clocks once the brand chooses to', async () => {
      const [brand] = await db()
        .select({ settings: brands.settings })
        .from(brands)
        .where(eq(brands.id, BRAND_A));
      await db()
        .update(brands)
        .set({ settings: { ...(brand?.settings ?? {}), slaCountReopens: true } })
        .where(eq(brands.id, BRAND_A));
      await rollUp(BRAND_A);

      const summary = await report();
      expect(summary.firstResponse.count).toBe(4);
      expect(summary.sla.response).toEqual({ met: 2, breached: 0, compliance: 1 });
      expect(summary.sla.countsReopens).toBe(true);

      await db()
        .update(brands)
        .set({ settings: brand?.settings ?? {} })
        .where(eq(brands.id, BRAND_A));
      await rollUp(BRAND_A);
    });

    describe('rows built before the assignee joined the grain', () => {
      // Three weeks on, the seeded days are out of the trailing week, so only
      // a full rebuild reaches them.
      const later = () => new Date(Date.now() + 21 * DAY_MS);
      const rollUpLater = () =>
        runBrandRollup({ db: db(), brandId: BRAND_A, jobId: 'stats.rollup.test', now: later() });
      /** What a row written before migration 0044 looks like. */
      const makePre0044 = (version: number) =>
        withSystem(db(), BRAND_A, (tx) =>
          tx.update(reportDaily).set({ assigneeId: null, rollupVersion: version }),
        );
      const versions = () =>
        withSystem(db(), BRAND_A, async (tx) =>
          (await tx.selectDistinct({ v: reportDaily.rollupVersion }).from(reportDaily)).map(
            (row) => row.v,
          ),
        );

      it('leaves the history alone while it is at the current grain', async () => {
        await makePre0044(REPORT_ROLLUP_VERSION);

        const { range } = await rollUpLater();

        expect(range?.from).not.toBe(FROM);
        expect((await report()).agents[0]?.firstResponse.count).toBe(0);
      });

      it("rebuilds a brand's whole history once its rows are of an older grain", async () => {
        await makePre0044(1);

        const { range } = await rollUpLater();

        expect(range?.from).toBe(FROM);
        expect(await versions()).toEqual([REPORT_ROLLUP_VERSION]);
        expect((await report()).agents[0]).toMatchObject({
          agentId: AGENT_ONE,
          firstResponse: { count: 2, medianMs: 2_400_000 },
        });
        expect((await rollUpLater()).range?.from).not.toBe(FROM);
      });
    });
  });

  describe('CSV export', () => {
    const exportOf = (name: string, as?: Principal) =>
      get(`/api/brands/${BRAND_A}/reports/exports/${name}?from=${FROM}&to=${TO}`, as);

    it('streams a CSV file with a row per slice', async () => {
      const response = await exportOf('volume');

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="helpdock-volume-${FROM}-${TO}.csv"`,
      );
      const lines = response.body.trimEnd().split('\r\n');
      expect(lines[0]).toBe(
        'day,department,channel,priority,agent_id,agent,created,resolved,backlog',
      );
      expect(lines).toContain(`${DAY[0]},Support,email,high,${AGENT_ONE},Omar One,1,0,1`);
      expect(lines).toContain(`${DAY[1]},'=SUM(1+1),email,low,,,1,0,1`);
    });

    it('exports volume by status per day, and agents with their times and the unassigned row', async () => {
      const statuses = new Map(
        (await report()).volume.byStatus.map((row) => [row.name, row.statusId]),
      );
      const byStatus = (await exportOf('volume_by_status')).body.trimEnd().split('\r\n');
      const agents = (await exportOf('agents')).body.trimEnd().split('\r\n');

      expect(byStatus[0]).toBe('day,status_id,status,created');
      expect(byStatus).toContain(`${DAY[2]},${statuses.get('Closed')},Closed,1`);
      expect(agents[0]).toBe(
        'agent_id,agent,replies,resolved,assigned_open,first_responses,first_response_median_ms,resolutions,resolution_median_ms,sla_met,sla_breached,csat_responses,csat_average',
      );
      expect(agents).toContain(`${AGENT_ONE},Omar One,2,1,1,2,2400000,1,86400000,1,1,1,5`);
      expect(agents.at(-1)).toBe(',,,,1,,,,,,,,');
    });

    it('writes a cell that would be a formula as text', async () => {
      const response = await exportOf('volume');

      expect(response.body).toContain(`,'=SUM(1+1),`);
      expect(response.body).not.toContain(',=SUM');
    });

    it('exports every report it names and refuses one it does not', async () => {
      for (const name of [
        'response_times',
        'sla',
        'backlog',
        'csat',
        'agents',
        'busiest_hours',
        'searches',
      ]) {
        expect((await exportOf(name)).statusCode, name).toBe(200);
      }
      expect((await exportOf('everything')).statusCode).toBe(400);
      expect((await exportOf('volume', principal('agent'))).statusCode).toBe(403);
    });
  });

  describe('product metrics (DOMAIN-RULES §15)', () => {
    it('counts widget views followed by a ticket within the hour, and the first channel ticket', async () => {
      const response = await get('/api/install/system/metrics');
      expect(response.statusCode).toBe(200);
      const metrics = response.json<ProductMetrics>();

      expect(metrics.activation.firstChannelTicketAt).toBe(at(0, '05:00').toISOString());
      expect(metrics.brands.find((brand) => brand.brandId === BRAND_A)?.selfService).toEqual({
        articleViews: 2,
        widgetViews: 1,
        followedByTicket: 1,
        rate: 0,
      });
    });
  });

  // Last: it files a ticket of its own, which every total above would count.
  describe('the portal channel (M21-09)', () => {
    let ticketId: string;

    beforeAll(async () => {
      ticketId = await seedTicket({
        departmentId: SUPPORT,
        channel: 'portal',
        priority: 'urgent',
        status: 'Closed',
        createdAt: at(2, '08:00'),
        closedAt: at(2, '12:00'),
        assigneeId: AGENT_ONE,
      });
      // The customer's own reply first: it is not an answer to them.
      await withSystem(db(), BRAND_A, (tx) =>
        tx.insert(ticketMessages).values({
          brandId: BRAND_A,
          ticketId,
          departmentId: SUPPORT,
          seq: 2,
          kind: 'public',
          authorType: 'contact',
          bodyHtml: '<p>Any news?</p>',
          bodyText: 'Any news?',
          channel: 'portal',
          createdAt: at(2, '08:10'),
        }),
      );
      await reply(ticketId, AGENT_ONE, at(2, '08:30'));
      await rate(ticketId, SUPPORT, 4, at(2, '13:00'));
      await withSystem(db(), BRAND_A, (tx) =>
        tx
          .update(csatResponses)
          .set({ ratedVia: 'portal' })
          .where(eq(csatResponses.ticketId, ticketId)),
      );
      await rollUp(BRAND_A);
    });

    it('counts it in volume, first response and satisfaction under its own channel filter', async () => {
      const summary = await report('&channel=portal');

      expect(summary.volume.byChannel).toEqual([{ channel: 'portal', created: 1, resolved: 1 }]);
      expect(summary.volume.byDayAndChannel).toEqual([
        { day: DAY[2], channel: 'portal', created: 1 },
      ]);
      expect(summary.firstResponse).toMatchObject({ count: 1, medianMs: 1_800_000 });
      expect(summary.csat).toMatchObject({ responses: 1, average: 4 });
    });

    it('names the channel in the volume and satisfaction exports', async () => {
      const lines = async (name: string) =>
        (
          await get(
            `/api/brands/${BRAND_A}/reports/exports/${name}?from=${FROM}&to=${TO}&channel=portal`,
          )
        ).body
          .trimEnd()
          .split('\r\n')
          .slice(1);
      const slice = `${DAY[2]},Support,portal,urgent,${AGENT_ONE},Omar One`;

      expect(await lines('volume')).toEqual([`${slice},1,1,0`]);
      expect(await lines('csat')).toEqual([`${slice},0,0,0,1,0`]);
    });
  });
});
