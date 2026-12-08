// Concept 9 — tests de mutation (Stryker) : on modifie le code (mutants) et on vérifie que les tests le remarquent.
// Périmètre : le cœur pur (engine/, parse/). En CI sur PR, seuls les fichiers du cœur modifiés sont mutés
// (scripts/arch/mutation-pr.mjs) ; le score minimal par fichier est figé dans scripts/arch/baselines.json.
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'vitest.mutation.config.ts' },
  coverageAnalysis: 'perTest',
  mutate: ['src/engine/**/*.ts', 'src/parse/**/*.ts', '!src/**/*.test.ts', '!src/**/types.ts'],
  reporters: ['clear-text', 'json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  thresholds: { high: 90, low: 70, break: null },
  // Mutants statiques (constantes de module) : très lents à tester, ignorés.
  ignoreStatic: true,
  concurrency: 4,
  timeoutMS: 10000,
  // TypeScript 7 n'a plus d'API JS : on désactive la réécriture du tsconfig par Stryker (fichier inexistant).
  tsconfigFile: 'tsconfig.stryker-absent.json',
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
};
