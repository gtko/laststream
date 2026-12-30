import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['tests/setup.ts'],
    exclude: [...configDefaults.exclude, '.claude/**', 'tests-workers/**'],
    coverage: { provider: 'v8', reporter: ['lcov', 'text-summary'], include: ['src/**'], exclude: ['src/**/*.test.*'], reportsDirectory: 'coverage' },
    forceRerunTriggers: ['**/package.json/**', '**/vite.config.*/**', '**/vitest.config.*/**', '**/vitest.workers.config.*/**', '**/vitest.suites.*/**'],
  },
});
