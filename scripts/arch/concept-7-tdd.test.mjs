// Concept 7 — TDD : tout fichier source qui contient de la logique est importé directement par au moins un test.
import test from 'node:test';

import { extractTestTargets, hasRuntimeLogic, resolveRelativeImport, walkFiles } from './helpers.mjs';
import { JS_TS_EXTS, REPO_ROOT, TEST_ROOTS, listRatchet, readRepoFile, sourceFiles, testFiles } from './repo.mjs';

test('concept 7 (TDD): every source file with runtime logic is imported by at least one test', () => {
  const fileSet = new Set(TEST_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS })));
  const tested = new Set();
  for (const file of testFiles()) {
    for (const spec of extractTestTargets(readRepoFile(file))) {
      const resolved = resolveRelativeImport(file, spec, fileSet);
      if (resolved) tested.add(resolved);
    }
  }
  const untested = sourceFiles().filter((f) => !tested.has(f) && hasRuntimeLogic(readRepoFile(f)));
  listRatchet('untested-files', 'Fichiers source sans aucun test qui les importe (ajouter un test)', untested);
});
