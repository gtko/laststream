import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['tests/setup.ts'],
    include: ['tests/engine-*.test.ts', 'tests/parse-*.test.ts'],
    exclude: [...configDefaults.exclude, '.claude/**', '.stryker-tmp/**', 'tests-workers/**'],
  },
});
