import { configDefaults, defineConfig } from 'vitest/config';

// Concept 9 : suite réduite aux tests du cœur pur (engine/, parse/), utilisée par Stryker pour les tests de mutation.
export default defineConfig({
  test: {
    setupFiles: ['tests/setup.ts'],
    include: ['tests/engine-*.test.ts', 'tests/parse-*.test.ts'],
    exclude: [...configDefaults.exclude, '.claude/**', '.stryker-tmp/**', 'tests-workers/**'],
  },
});
