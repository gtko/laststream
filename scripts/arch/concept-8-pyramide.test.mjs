// Concept 8 — Pyramide de tests : beaucoup d'unitaires, des tests d'intégration, quelques parcours e2e.
// - forme : unitaires > intégration > étapes e2e ;
// - planchers (baselines.json « floors ») : aucun des trois étages ne peut perdre de tests.
// Intégration : services/core/tests-workers (runtime Workers réel). E2e : étapes check() de apps/web/scripts/smoke-e2e
// (journeys.mjs lance le vrai serveur et parcourt inscription, profil, déconnexion, reconnexion).
import assert from 'node:assert/strict';
import test from 'node:test';

import { walkFiles } from './helpers.mjs';
import { REPO_ROOT, floorRatchet, readRepoFile, testFiles } from './repo.mjs';

function pyramid() {
  const tests = testFiles().filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f));
  const integration = tests.filter((f) => f.startsWith('services/core/tests-workers/')).length;
  const unit = tests.length - integration;
  const e2e = walkFiles(REPO_ROOT, 'apps/web/scripts/smoke-e2e', { extensions: ['.mjs'] })
    .map((f) => readRepoFile(f).match(/\bcheck\(\s*["'`]/g)?.length ?? 0)
    .reduce((a, b) => a + b, 0);
  return { unit, integration, e2e };
}

test('concept 8 (pyramide): unit > integration > e2e, and no level loses tests', () => {
  const { unit, integration, e2e } = pyramid();
  assert.ok(e2e > 0 && integration > e2e && unit > integration, `pyramide inversée : ${unit} unitaires, ${integration} intégration, ${e2e} e2e`);
  floorRatchet('unit-test-files', unit, 'Fichiers de tests unitaires');
  floorRatchet('integration-test-files', integration, "Fichiers de tests d'intégration");
  floorRatchet('e2e-steps', e2e, 'Étapes e2e');
});
