import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (name: string): string =>
  fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

/** Run by run.sh alone: it needs the shop that script starts. */
export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: {
      '@helpdock/config': source('config'),
      '@helpdock/connections': source('connections'),
      '@helpdock/net': source('net'),
      '@helpdock/schemas': source('schemas'),
    },
  },
  test: {
    name: 'woocommerce',
    include: ['shop.live.ts'],
    // The tests share one shop, and one of them changes its permalinks.
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
