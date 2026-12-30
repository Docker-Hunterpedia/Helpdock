import { spawn } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import {
  ACCOUNT_EMAIL_ENV,
  ACCOUNT_PASSWORD_ENV,
  adminDist,
  apiRoot,
  POSTGRES_IMAGE,
  REDIS_IMAGE,
  run,
  TOTP_SECRET_ENV,
  waitForHealth,
  widgetDist,
} from '../api/install.js';

/**
 * Helpdock as the shop and the browser see it: the built api and worker, in
 * production's topology (the api serves the admin and the widget) behind the
 * Caddy of `scripts/woocommerce/`, which is `https://helpdock.test`.
 */

const PORT = 18999;
export const HELPDOCK = 'https://helpdock.test';

/** The mail catcher's own API. */
export const MAIL_API = 'http://127.0.0.1:18026';

export interface ShopHelpdock {
  readonly brandId: string;
  stop(): Promise<void>;
}

export const startHelpdock = async (): Promise<ShopHelpdock> => {
  const postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const redis = await new RedisContainer(REDIS_IMAGE).start();
  const host = `${postgres.getHost()}:${String(postgres.getPort())}/${postgres.getDatabase()}`;
  const env: NodeJS.ProcessEnv = {
    APP_URL: HELPDOCK,
    APP_ROLE: 'api',
    APP_MASTER_KEY: Buffer.alloc(32, 5).toString('base64'),
    NODE_ENV: 'test',
    PORT: String(PORT),
    DATABASE_URL: `postgres://helpdock_app:app-role-password@${host}`,
    DATABASE_MIGRATION_URL: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${host}`,
    REDIS_URL: redis.getConnectionUrl(),
    S3_ENDPOINT: 'http://minio:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'helpdock',
    S3_ACCESS_KEY_ID: 'access',
    S3_SECRET_ACCESS_KEY: 'secret',
    ADMIN_DIST_DIR: adminDist,
    WIDGET_DIST_DIR: widgetDist,
    TRUST_PROXY: 'loopback,uniquelocal',
    // The shop and the model are both on loopback.
    OUTBOUND_ALLOW_CIDRS: '127.0.0.0/8',
    // The mail catcher of `compose.e2e.yml`: the emailed code goes there.
    HD_SMTP_HOST: '127.0.0.1',
    HD_SMTP_PORT: '18025',
    HD_SMTP_TLS: 'none',
    HD_SMTP_FROM: 'help@example.com',
  };

  const stopContainers = () => Promise.all([postgres.stop(), redis.stop()]);
  // A seed that fails (an api nobody built) must not leave the containers running.
  const seedOutput = await run(path.join(apiRoot, 'dist/seed/seed-dev.js'), env, [
    '--with-totp',
    '--json',
  ]).catch(async (error: unknown) => {
    await stopContainers();
    throw error;
  });
  const seeded = JSON.parse(seedOutput) as {
    brandId: string;
    email: string;
    password: string;
    totpSecret: string;
  };
  process.env[ACCOUNT_EMAIL_ENV] = seeded.email;
  process.env[ACCOUNT_PASSWORD_ENV] = seeded.password;
  process.env[TOTP_SECRET_ENV] = seeded.totpSecret;

  const processes = [env, { ...env, APP_ROLE: 'worker' }].map((processEnv) =>
    spawn(process.execPath, [path.join(apiRoot, 'dist/main.js')], {
      cwd: apiRoot,
      env: { ...process.env, ...processEnv },
      stdio: ['ignore', 'ignore', 'inherit'],
    }),
  );
  const stop = async (): Promise<void> => {
    await Promise.all(
      processes.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              resolve();
              return;
            }
            const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
            child.once('exit', () => {
              clearTimeout(force);
              resolve();
            });
            child.kill('SIGTERM');
          }),
      ),
    );
    await stopContainers();
  };
  try {
    await waitForHealth(`http://127.0.0.1:${String(PORT)}`);
  } catch (error) {
    await stop();
    throw error;
  }

  return { brandId: seeded.brandId, stop };
};
