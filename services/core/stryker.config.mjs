import fs from 'node:fs';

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
  ignoreStatic: true,
  concurrency: 4,
  timeoutMS: 10000,
  tsconfigFile: 'tsconfig.stryker-absent.json',
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
};
