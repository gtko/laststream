// Les seuils de config/perf-budget.json ne peuvent que se resserrer (même principe que
// scripts/arch/ratchet-shrink-only.mjs pour scripts/arch/baselines.json).
// Usage : node scripts/perf/budget-ratchet.mjs <ref-de-base>   (ex. origin/main)
// Relâcher un seuil demande un accord explicite : étiquette `perf-budget-relax` sur la PR (le job pose alors
// PERF_BUDGET_RELAX=true) ; les relâchements sont listés en avertissement au lieu d'échouer.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findBudgetLoosening } from './budget.mjs';

const NATIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'apps/native/config/perf-budget.json';
const baseRef = process.argv[2];
if (!baseRef) {
  console.error('usage: node scripts/perf/budget-ratchet.mjs <ref-de-base>');
  process.exit(2);
}

let before;
try {
  before = JSON.parse(execFileSync('git', ['show', `${baseRef}:${FILE}`], { cwd: NATIVE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
} catch {
  console.log(`${FILE} absent de ${baseRef} : première introduction, rien à comparer.`);
  process.exit(0);
}
const after = JSON.parse(fs.readFileSync(path.join(NATIVE, 'config/perf-budget.json'), 'utf8'));
const violations = findBudgetLoosening(before, after);
if (violations.length === 0) {
  console.log(`${FILE} : aucun seuil relâché par rapport à ${baseRef}.`);
  process.exit(0);
}
const relax = process.env.PERF_BUDGET_RELAX === 'true';
const level = relax ? 'warning' : 'error';
console.error(`::${level}::${FILE} : seuils relâchés${relax ? ' (accord donné par l’étiquette perf-budget-relax)' : ' ; corriger la régression, ou poser l’étiquette perf-budget-relax sur la PR si elle est voulue'} :`);
for (const v of violations) console.error(`  ${v}`);
process.exit(relax ? 0 : 1);
