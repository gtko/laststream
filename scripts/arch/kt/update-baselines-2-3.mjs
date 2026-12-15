// Régénère les plafonds gelés des concepts 2 (SOLID) et 3 (contrats) pour le Kotlin de apps/native.
// Usage : node scripts/arch/kt/update-baselines-2-3.mjs
// Première exécution (base absente) : on fige la dette actuelle. Ensuite les plafonds ne peuvent que baisser :
// si une mesure monte ou apparaît hors plafond, la base n'est pas réécrite et le script échoue.
import fs from 'node:fs';
import path from 'node:path';

import { BASELINES_DIR, REPO_ROOT, ceilingProblems, contractDebt, ktSourceFiles, readBaseline, solidDebt, sortDeep } from './kt-metrics.mjs';

const files = ktSourceFiles(REPO_ROOT);
const targets = [
  { name: 'concept-2', measure: () => solidDebt(REPO_ROOT, files) },
  { name: 'concept-3', measure: () => contractDebt(REPO_ROOT, files) },
];

let status = 0;
fs.mkdirSync(BASELINES_DIR, { recursive: true });
for (const { name, measure } of targets) {
  const file = path.join(BASELINES_DIR, `${name}.json`);
  const current = measure();
  if (fs.existsSync(file)) {
    const raised = ceilingProblems(current, readBaseline(name)).filter((p) => p.startsWith('+'));
    if (raised.length > 0) {
      console.error(`${name} : ${raised.length} plafond(s) relevé(s) ou entrée(s) nouvelle(s), base non réécrite :`);
      for (const problem of raised) console.error(`  ${problem}`);
      status = 1;
      continue;
    }
  }
  fs.writeFileSync(file, `${JSON.stringify(sortDeep(current), null, 2)}\n`);
  console.log(`${name} : ${Object.keys(current).length} entrée(s) gelée(s) → ${path.relative(REPO_ROOT, file).replace(/\\/g, '/')}`);
}
process.exitCode = status;
