// Concept 6 — CQRS (app Kotlin) : heuristique. Une fonction nommée get, find, load, list, is ou has (préfixe) dont le
// corps écrit (.update, .put(, .set(, .remove(, .emit(, .save…(, this.x = ou _x.value =) est une lecture qui écrit.
// La dette existante est figée dans scripts/arch/kt/baselines/concept-6.json (ne peut que baisser).
import test from 'node:test';

import { assertKtRatchet, loadKotlinSources, measureCqrsDebt } from './kt-helpers.mjs';

test('concept 6 (CQRS): les lectures n’écrivent pas (heuristique, dette gelée)', () => {
  assertKtRatchet({ file: 'concept-6.json', key: 'cqrs-queries-that-write', actual: measureCqrsDebt(loadKotlinSources()) });
});
