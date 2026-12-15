// Concept 2 — SOLID (responsabilité unique) sur le Kotlin de apps/native : des fichiers et des fonctions courts.
// Règles : fichier ≤ 800 lignes ; fonction ≤ 80 lignes ; ≤ 4 paramètres (8 pour @Composable) ; complexité ≤ 15.
// La dette existante est gelée dans baselines/concept-2.json : chaque plafond ne peut que baisser, et une entrée
// revenue sous la limite doit être retirée. Régénération (ne fait que baisser) : node scripts/arch/kt/update-baselines-2-3.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { LIMITS, REPO_ROOT, ceilingProblems, filterDebt, isFileKey, isFunctionKey, readBaseline, solidDebt } from './kt-metrics.mjs';

const actual = solidDebt(REPO_ROOT);
const baseline = readBaseline('concept-2');

function expectNoProblems(label, keep, metric) {
  const problems = ceilingProblems(filterDebt(actual, keep, metric), filterDebt(baseline, keep, metric));
  assert.equal(problems.length, 0, `${label} :\n${problems.join('\n')}`);
}

test(`concept 2 (SOLID, Kotlin): fichiers ≤ ${LIMITS.fichierLignes} lignes (dette gelée, ne peut que baisser)`, () => {
  expectNoProblems('Taille des fichiers Kotlin', isFileKey, 'lignes');
});

test(`concept 2 (SOLID, Kotlin): fonctions ≤ ${LIMITS.lignes} lignes (dette gelée, ne peut que baisser)`, () => {
  expectNoProblems('Fonctions Kotlin trop longues', isFunctionKey, 'lignes');
});

test(`concept 2 (SOLID, Kotlin): fonctions ≤ ${LIMITS.parametres} paramètres, ${LIMITS.parametresCompose} pour @Composable (dette gelée)`, () => {
  expectNoProblems('Fonctions Kotlin à trop de paramètres', isFunctionKey, 'parametres');
});

test(`concept 2 (SOLID, Kotlin): complexité cyclomatique des fonctions ≤ ${LIMITS.complexite} (dette gelée)`, () => {
  expectNoProblems('Fonctions Kotlin trop complexes', isFunctionKey, 'complexite');
});
