// Concept 5 — Cœur pur (app Kotlin) : les paquets model et i18n de core n'importent ni ktor, ni java.io, ni java.nio,
// n'appellent ni kotlinx.coroutines.delay, ni Dispatchers, ni Clock.System, ni Random sans graine, ni println.
// La dette existante est figée dans scripts/arch/kt/baselines/concept-5.json (ne peut que baisser).
import test from 'node:test';

import { assertKtRatchet, loadKotlinSources, measureCoeurPurDebt } from './kt-helpers.mjs';

test('concept 5 (cœur pur): model et i18n de core sans effets de bord (dette gelée)', () => {
  assertKtRatchet({ file: 'concept-5.json', key: 'coeur-pur-violations', actual: measureCoeurPurDebt(loadKotlinSources()) });
});
