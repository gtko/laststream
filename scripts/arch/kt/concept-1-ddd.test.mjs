// Concept 1 — DDD (app Kotlin apps/native) : la carte des dépendances entre paquets de :core et entre modules gradle
// est figée dans scripts/arch/kt/baselines/concept-1.json : une nouvelle flèche échoue, une flèche disparue se retire.
// Sans dette : aucun cycle entre modules ; core n'importe jamais ui, player ni androidx.compose.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MODULE_PACKAGE,
  assertKtRatchet,
  findCoreForbiddenImports,
  findModuleCycles,
  loadKotlinSources,
  measureCorePackageDependencies,
  measureModuleDependencies,
} from './kt-helpers.mjs';

const sources = loadKotlinSources();

test('concept 1 (DDD): la carte des paquets de :core suit la baseline figée', () => {
  assertKtRatchet({ file: 'concept-1.json', key: 'core-package-dependencies', actual: measureCorePackageDependencies(sources) });
});

test('concept 1 (DDD): la carte des modules gradle suit la baseline figée', () => {
  assertKtRatchet({ file: 'concept-1.json', key: 'module-dependencies', actual: measureModuleDependencies(sources) });
});

test('concept 1 (DDD): aucun cycle entre modules gradle', () => {
  assert.deepEqual(findModuleCycles(sources), []);
});

test('concept 1 (DDD): core n’importe jamais ui, player ni androidx.compose', () => {
  assert.deepEqual(findCoreForbiddenImports(sources), []);
});

test('concept 1 (DDD): chaque source est dans le paquet app.laststream.<segment> de son module', () => {
  for (const s of sources) {
    assert.ok(s.module in MODULE_PACKAGE, `${s.path} : module « ${s.module} » absent de MODULE_PACKAGE (scripts/arch/kt/kt-helpers.mjs)`);
    const expected = `app.laststream.${MODULE_PACKAGE[s.module]}`;
    assert.ok(s.packageName === expected || s.packageName.startsWith(`${expected}.`), `${s.path} : paquet « ${s.packageName} », attendu ${expected}`);
  }
});
