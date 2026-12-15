// Concept 3 — Design by Contract sur le Kotlin de apps/native : les types et les contrats sont explicites.
// Comptes par fichier, gelés dans baselines/concept-3.json : chaque compteur ne peut que baisser.
//   bang      : `!!` (assertion non nulle)
//   cast      : ` as ` (cast non sûr ; ni `as?`, ni alias d'import)
//   suppress  : `@Suppress(`
//   lateinit  : `lateinit var` hors module ui
//   any       : `: Any`, `<Any>`, `Any?` dans la signature d'une fonction publique
// Régénération (ne fait que baisser) : node scripts/arch/kt/update-baselines-2-3.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { REPO_ROOT, ceilingProblems, contractDebt, filterDebt, readBaseline } from './kt-metrics.mjs';

const actual = contractDebt(REPO_ROOT);
const baseline = readBaseline('concept-3');

const SMELLS = [
  ['bang', '`!!` (assertion non nulle)'],
  ['cast', '`as` (cast non sûr)'],
  ['suppress', '`@Suppress(`'],
  ['lateinit', '`lateinit var` hors module ui'],
  ['any', '`: Any` / `<Any>` / `Any?` dans une signature publique'],
];

for (const [metric, label] of SMELLS) {
  test(`concept 3 (contrats, Kotlin): ${label} par fichier ne monte pas (dette gelée)`, () => {
    const keep = () => true;
    const problems = ceilingProblems(filterDebt(actual, keep, metric), filterDebt(baseline, keep, metric));
    assert.equal(problems.length, 0, `${label} :\n${problems.join('\n')}`);
  });
}
