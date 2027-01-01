import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Env } from '@helpdock/config';
import { auditLog, createDb, type DbHandle, INSTALL_SCOPE_BRAND_ID } from '@helpdock/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_PRINCIPAL_ENV_KEY, DEV_PRINCIPAL_HEADER } from '../auth/principal-resolver.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { silentLogger } from '../testing/silent-logger.js';

/**
 * The installed app's own name over HTTP (M17-11): saved by an install admin,
 * then in both manifests and the page at once, on this replica and another,
 * and pinned by `HD_APP_NAME`.
 */

const APP_ROLE_PASSWORD = 'app-role-password';
const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the app name integration tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

const PUBLIC = path.resolve(import.meta.dirname, '../../../admin/public');
const MANIFESTS = ['manifest.webmanifest', 'manifest.ar.webmanifest'];

const adminDist = mkdtempSync(path.join(tmpdir(), 'helpdock-app-name-'));
mkdirSync(adminDist, { recursive: true });
writeFileSync(
  path.join(adminDist, 'index.html'),
  '<!doctype html><html><head>' +
    '<meta name="helpdock:app-name" content="Helpdock" />' +
    '<meta name="apple-mobile-web-app-title" content="Helpdock" />' +
    '<title>Helpdock</title>' +
    '</head><body></body></html>',
);
for (const file of MANIFESTS) {
  writeFileSync(path.join(adminDist, file), readFileSync(path.join(PUBLIC, file)));
}

describe.skipIf(!hasDocker)('the installed app’s name', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let secondRuntime: Runtime;
  let second: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;

  const envFor = (): Env =>
    ({
      APP_URL: 'https://support.example.com',
      APP_ROLE: 'api',
      APP_MASTER_KEY: Buffer.alloc(32, 19).toString('base64'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: 0,
      TRUST_PROXY: false,
      DATABASE_URL: `postgres://helpdock_app:${APP_ROLE_PASSWORD}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      DATABASE_MIGRATION_URL: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      REDIS_URL: redis.getConnectionUrl(),
      S3_ENDPOINT: 'http://minio:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'helpdock',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_FORCE_PATH_STYLE: true,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      CLAMAV_PORT: 3310,
      ADMIN_DIST_DIR: adminDist,
      OUTBOUND_ALLOW_CIDRS: [],
    }) as Env;

  const get = (url: string, server: ApiApp = app) => server.inject({ method: 'GET', url });

  const settings = (method: 'GET' | 'PUT', name?: string, installAdmin = true) =>
    app.inject({
      method,
      url: '/api/install/settings/app',
      headers: {
        'content-type': 'application/json',
        [DEV_PRINCIPAL_HEADER]: JSON.stringify({
          type: 'staff',
          id: seeded.userId,
          brands: {},
          installAdmin,
        }),
      },
      ...(name === undefined ? {} : { payload: JSON.stringify({ name }) }),
    });

  const namesServed = async (server: ApiApp = app): Promise<unknown> => {
    const manifests = await Promise.all(MANIFESTS.map((file) => get(`/${file}`, server)));

    return manifests.map((response) => {
      const { name, short_name, id } = response.json();
      return [name, short_name, id];
    });
  };

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([
      new PostgreSqlContainer('pgvector/pgvector:pg17').withDatabase('helpdock').start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    process.env[DEV_PRINCIPAL_ENV_KEY] = '1';

    runtime = await createRuntime({ env: envFor(), logger: silentLogger() });
    app = await createApiApp({ runtime });
    secondRuntime = await createRuntime({ env: envFor(), logger: silentLogger() });
    second = await createApiApp({ runtime: secondRuntime });
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });
    owner = createDb({ url: envFor().DATABASE_MIGRATION_URL as string });
  }, 300_000);

  afterAll(async () => {
    delete process.env[DEV_PRINCIPAL_ENV_KEY];
    await app?.close();
    await second?.close();
    await runtime?.close();
    await secondRuntime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  it('is Helpdock until somebody names it', async () => {
    expect((await settings('GET')).json()).toEqual({ name: '', locked: false });
    expect(await namesServed()).toEqual([
      ['Helpdock', 'Helpdock', '/'],
      ['Helpdock', 'Helpdock', '/'],
    ]);
  });

  it('refuses a person who is not an install admin, and a name of two lines', async () => {
    expect((await settings('GET', undefined, false)).statusCode).toBe(403);
    expect((await settings('PUT', 'Acme', false)).statusCode).toBe(403);
    expect((await settings('PUT', 'Acme\nSupport')).statusCode).toBe(400);
  });

  it('puts a saved name in both manifests and the page, on every replica, without a restart', async () => {
    // Read first, so the second replica holds the old value in its cache.
    await namesServed(second);

    const saved = await settings('PUT', '  Acme "Support"  ');

    expect(saved.json()).toEqual({ name: 'Acme "Support"', locked: false });
    const named = [
      ['Acme "Support"', 'Acme "Support"', '/'],
      ['Acme "Support"', 'Acme "Support"', '/'],
    ];
    expect(await namesServed()).toEqual(named);
    await expect.poll(() => namesServed(second)).toEqual(named);

    const page = (await get('/tickets')).body;
    expect(page).toContain('<meta name="helpdock:app-name" content="Acme &quot;Support&quot;" />');
    expect(page).toContain(
      '<meta name="apple-mobile-web-app-title" content="Acme &quot;Support&quot;" />',
    );

    expect(page).toContain('<title>Acme "Support"</title>');

    // The rating page is a customer's, who is not told what the staff call the app.
    const ratingPage = (await get('/csat/some-token')).body;
    expect(ratingPage).toContain('<title>Helpdock</title>');
    expect(ratingPage).not.toContain('Acme');

    const manifest = await get('/manifest.webmanifest');
    expect(manifest.headers['cache-control']).toBe('no-cache');
    expect(manifest.headers['content-type']).toMatch(/^application\/manifest\+json/);

    const audited = await owner.db
      .select()
      .from(auditLog)
      .where(sql`${auditLog.brandId} = ${INSTALL_SCOPE_BRAND_ID} and ${auditLog.targetId} = 'app'`);
    expect(audited.map((row) => row.meta)).toEqual([{ keys: ['app.name'] }]);
  });

  it('lets HD_APP_NAME win, and refuses to save over it', async () => {
    process.env.HD_APP_NAME = 'Pinned Desk';
    const pinnedRuntime = await createRuntime({ env: envFor(), logger: silentLogger() });
    const pinned = await createApiApp({ runtime: pinnedRuntime });
    delete process.env.HD_APP_NAME;

    try {
      expect(await namesServed(pinned)).toEqual([
        ['Pinned Desk', 'Pinned Desk', '/'],
        ['Pinned Desk', 'Pinned Desk', '/'],
      ]);
      const response = await pinned.inject({
        method: 'PUT',
        url: '/api/install/settings/app',
        headers: {
          'content-type': 'application/json',
          [DEV_PRINCIPAL_HEADER]: JSON.stringify({
            type: 'staff',
            id: seeded.userId,
            brands: {},
            installAdmin: true,
          }),
        },
        payload: JSON.stringify({ name: 'Other' }),
      });
      expect(response.statusCode).toBe(409);
    } finally {
      await pinned.close();
      await pinnedRuntime.close();
    }
  });
});
