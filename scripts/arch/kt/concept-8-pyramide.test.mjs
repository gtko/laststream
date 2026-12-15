// Concept 8 (Kotlin) — pyramide de tests : unitaires > intégration > e2e, et aucun étage ne perd de tests.
// - unitaires : tests de :core, et tests de :player et :ui qui n'exécutent ni Compose UI ni fenêtre (fonctions pures) ;
// - intégration : tests de :player et :ui qui exécutent Compose UI (androidx.compose.ui.test) ou une fenêtre (ui.awt) ;
// - e2e : 1 si le smoke desktop (Smoke.kt, `--smoke`) existe.
// Planchers gelés dans baselines/concept-8.json (« floors ») : ils ne peuvent que monter (ratchet-shrink-only.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { KT_BASELINES_DIR, REPO_ROOT, loadKotlinSources, measurePyramid } from './kt-helpers.mjs';

const sources = loadKotlinSources();
const { unit, integration, e2e } = measurePyramid(sources);
const floors = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, KT_BASELINES_DIR, 'concept-8.json'), 'utf8')).floors;

test('concept 8 (pyramide Kotlin) : unitaires > intégration > e2e', () => {
  assert.ok(integration > e2e && unit > integration, `pyramide inversée : ${unit} unitaires, ${integration} intégration, ${e2e} e2e`);
});

test('concept 8 (pyramide Kotlin) : aucun étage ne perd de tests (planchers gelés)', () => {
  for (const [level, count] of Object.entries({ unit, integration, e2e })) {
    assert.ok(count >= floors[level], `${level} : ${count} < plancher ${floors[level]} (on ne retire pas de tests)`);
  }
});
