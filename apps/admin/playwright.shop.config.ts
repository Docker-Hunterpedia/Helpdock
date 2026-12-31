import { defineConfig, devices } from '@playwright/test';

/**
 * The WordPress plugin and WooCommerce orders together. Run by
 * `scripts/woocommerce/e2e.sh` alone, which starts the shop and its Caddy
 * first; the spec starts Helpdock. One project: the screens have their own
 * suites in both languages, so the spec drives Helpdock in English and only
 * the customer's walk in Arabic too.
 */
export default defineConfig({
  testDir: './e2e/shop',
  testMatch: /.*\.shop\.spec\.ts/,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  timeout: 240_000,
  expect: { timeout: 30_000 },
  use: {
    ...devices['Desktop Chrome'],
    locale: 'en-GB',
    // The certificate is from the run's own authority.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    launchOptions: {
      // `helpdock.test` is Caddy's published port; no other name resolves, so
      // neither page can reach anything outside this machine.
      args: [
        '--host-resolver-rules=MAP helpdock.test 127.0.0.1:8444, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    },
  },
});
