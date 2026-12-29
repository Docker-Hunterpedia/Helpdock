import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Integration tests need Docker, so they belong to the root `integration`
// project and are kept out of the unit run. `vitest.coverage.config.ts` runs
// both and reports one number.
export default defineConfig({
  resolve: {
    // One copy of zod and of its Nest bindings, whatever a workspace package
    // resolves for itself. Two copies make `error instanceof ZodError` false,
    // and a failed input schema would answer 500 instead of 400 — in the test
    // run only, which is the worst place for a difference to live.
    dedupe: ['zod', 'nestjs-zod'],
    alias: {
      '@helpdock/ai': fileURLToPath(new URL('../../packages/ai/src/index.ts', import.meta.url)),
      // Workspace packages resolve to `dist/` through their `exports` map, which
      // would make a test run against the last build instead of the source.
      '@helpdock/config': fileURLToPath(
        new URL('../../packages/config/src/index.ts', import.meta.url),
      ),
      '@helpdock/connections': fileURLToPath(
        new URL('../../packages/connections/src/index.ts', import.meta.url),
      ),
      '@helpdock/db': fileURLToPath(new URL('../../packages/db/src/index.ts', import.meta.url)),
      '@helpdock/importers/testing': fileURLToPath(
        new URL('../../packages/importers/src/testing.ts', import.meta.url),
      ),
      '@helpdock/importers': fileURLToPath(
        new URL('../../packages/importers/src/index.ts', import.meta.url),
      ),
      '@helpdock/jobs': fileURLToPath(new URL('../../packages/jobs/src/index.ts', import.meta.url)),
      '@helpdock/schemas': fileURLToPath(
        new URL('../../packages/schemas/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    name: '@helpdock/api',
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.integration.test.ts'],
  },
});
