// Concept 7 (Kotlin) — TDD : chaque source de production (commonMain, desktopMain, androidMain, jvmMain de :core, :player,
// :ui ; hors points d'entrée et hors fichiers purement déclaratifs) est référencée par au moins un test. Les fichiers sans
// test sont gelés dans baselines/concept-7.json (« untested-files ») : un nouveau fichier non testé échoue.
// Aucun @Ignore dans les tests Kotlin : la dette gelée est un compteur par fichier (« ignored-tests », ne peut que baisser).
// La couverture des lignes modifiées est mesurée par kt-diff-coverage.mjs (rapport Kover), pas ici.
import test from 'node:test';

import { assertKtCeilings, assertKtRatchet, loadKotlinSources, measureIgnoredTests, measureUntestedKotlinFiles } from './kt-helpers.mjs';

const sources = loadKotlinSources();

test('concept 7 (TDD) : chaque source de production a un test qui la référence (sinon dette gelée)', () => {
  assertKtRatchet({ file: 'concept-7.json', key: 'untested-files', actual: measureUntestedKotlinFiles(sources) });
});

test('concept 7 (TDD) : aucun @Ignore dans les tests Kotlin (dette gelée par fichier, ne peut que baisser)', () => {
  assertKtCeilings({ file: 'concept-7.json', key: 'ignored-tests', actual: measureIgnoredTests(sources) });
});
