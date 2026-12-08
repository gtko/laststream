// Concept 9 — tests de mutation (Stryker) : on modifie le code (mutants) et on vérifie que les tests le remarquent.
// Périmètre : le cœur pur (engine/, parse/). En CI sur PR, seuls les fichiers du cœur modifiés sont mutés
// (scripts/arch/mutation-pr.mjs) ; le score minimal par fichier est figé dans scripts/arch/baselines.json.
import fs from 'node:fs';

// Fichiers sortis du cœur (déplacés vers la coquille) qui gardent leur plancher de mutation : toujours mutés.
const floors = JSON.parse(fs.readFileSync(new URL('../../scripts/arch/baselines.json', import.meta.url), 'utf8'))['mutation-score-floors'] ?? {};
const floored = Object.keys(floors)
  .filter((f) => f.startsWith('services/core/src/') && !/\/src\/(engine|parse)\//.test(f))
  .map((f) => f.slice('services/core/'.length));

export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'vitest.mutation.config.ts' },
  coverageAnalysis: 'perTest',
  mutate: ['src/engine/**/*.ts', 'src/parse/**/*.ts', ...floored, '!src/**/*.test.ts', '!src/**/types.ts'],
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
