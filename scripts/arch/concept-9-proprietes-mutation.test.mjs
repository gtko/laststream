// Concept 9 — Property-based & mutation : des tests qui attrapent vraiment les bugs.
// - chaque fichier du cœur pur (voir concept 5) avec de la logique a un test de propriétés (fast-check) qui l'importe ;
// - le nombre de propriétés (fc.property / fc.asyncProperty) ne peut pas baisser ;
// - tests de mutation : scripts/arch/mutation-pr.mjs (Stryker, CI core sur PR), planchers par fichier dans baselines.json.
import test from 'node:test';

import { extractTestTargets, hasRuntimeLogic, resolveRelativeImport, walkFiles } from './helpers.mjs';
import { JS_TS_EXTS, REPO_ROOT, TEST_ROOTS, floorRatchet, listRatchet, readRepoFile, sourceFiles, testFiles } from './repo.mjs';

const CORE_DIRS = ['services/core/src/engine/', 'services/core/src/parse/', 'packages/protocol/src/'];
const isCoreFile = (f) => CORE_DIRS.some((d) => f.startsWith(d)) || /(^|\/|-)core\.ts$|Core\.ts$/.test(f);
const usesFastCheck = (src) => /from\s+['"]fast-check['"]/.test(src);

test('concept 9 (property-based): every pure core file has a fast-check property test', () => {
  const fileSet = new Set(TEST_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS })));
  const covered = new Set();
  for (const file of testFiles()) {
    const src = readRepoFile(file);
    if (!usesFastCheck(src)) continue;
    for (const spec of extractTestTargets(src)) {
      const resolved = resolveRelativeImport(file, spec, fileSet);
      if (resolved) covered.add(resolved);
    }
  }
  const missing = sourceFiles().filter((f) => isCoreFile(f) && !covered.has(f) && hasRuntimeLogic(readRepoFile(f)));
  listRatchet('core-without-property-tests', 'Fichiers du cœur pur sans test de propriétés (fast-check)', missing);
});

test('concept 9 (property-based): the number of properties never goes down', () => {
  const count = testFiles()
    .map((f) => readRepoFile(f))
    .filter(usesFastCheck)
    .map((src) => src.match(/\bfc\.(?:property|asyncProperty)\s*\(/g)?.length ?? 0)
    .reduce((a, b) => a + b, 0);
  floorRatchet('fast-check-properties', count, 'Propriétés fast-check');
});
