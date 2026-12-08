// Concept 7 — TDD : tout fichier source qui contient de la logique est importé directement par au moins un test,
// aucun test n'est désactivé, et sur PR 90 % des lignes modifiées sont couvertes (diff-coverage.mjs, CI web et core).
import test from 'node:test';

import { extractTestTargets, hasRuntimeLogic, resolveRelativeImport, stripJsComments, walkFiles } from './helpers.mjs';
import { JS_TS_EXTS, REPO_ROOT, TEST_ROOTS, ceilingRatchet, listRatchet, readRepoFile, sourceFiles, testFiles } from './repo.mjs';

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

// Un test désactivé ne protège rien : aucun nouveau .skip / .only / .todo / skipIf / runIf.
test('concept 7 (TDD): no new skipped, focused or todo test', () => {
  const re = /\b(?:it|test|describe|suite|bench)\.(?:skip|only|todo|skipIf|runIf|fails)\b|\bx(?:it|describe)\s*\(/g;
  const perFile = {};
  for (const file of testFiles()) {
    const n = stripJsComments(readRepoFile(file)).match(re)?.length ?? 0;
    if (n > 0) perFile[file] = n;
  }
  ceilingRatchet('disabled-tests', 'Tests désactivés (skip/only/todo)', perFile, { hint: 'réparer le test au lieu de le désactiver' });
});
