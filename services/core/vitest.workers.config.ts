import { fileURLToPath } from 'node:url';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { configDefaults, defineConfig } from 'vitest/config';
import { SUITES_WORKERS } from './vitest.suites.ts';

const harness = fileURLToPath(new URL('./tests-workers/harness.ts', import.meta.url));
const adminBackend = fileURLToPath(new URL('./tests-workers/admin-backend.ts', import.meta.url));

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.test.jsonc' } })],
  resolve: {
    alias: [
      { find: /^\.\/lt-harness\.js$/, replacement: harness },
      { find: /^\.\/admin-backend\.js$/, replacement: adminBackend },
    ],
  },
  test: {
    include: [
      'tests-workers/**/*.test.ts',
      ...SUITES_WORKERS,
    ],
    forceRerunTriggers: ['**/package.json/**', '**/vite.config.*/**', '**/vitest.config.*/**', '**/vitest.workers.config.*/**', '**/vitest.suites.*/**'],
    setupFiles: ['tests-workers/setup.ts'],
    exclude: [
      ...configDefaults.exclude,
      'tests/social-evenings-*.test.ts',
    ],
    maxWorkers: 4,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
