// Concept 4 — Architecture hexagonale (app Kotlin) : dans core/src/commonMain, io.ktor.*, java.io.*, java.nio.* et
// System.getenv ne sont utilisés que par les paquets adaptateurs api, data, sources, tmdb.
// La dette hors adaptateurs est figée dans scripts/arch/kt/baselines/concept-4.json (ne peut que baisser).
import test from 'node:test';

import { assertKtRatchet, loadKotlinSources, measureHexagonalDebt } from './kt-helpers.mjs';

test('concept 4 (hexagonal): infrastructure dans core/commonMain réservée aux adaptateurs (dette gelée)', () => {
  assertKtRatchet({ file: 'concept-4.json', key: 'hexa-core-infra-outside-adapters', actual: measureHexagonalDebt(loadKotlinSources()) });
});
