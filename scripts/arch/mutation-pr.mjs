// Concept 9 — tests de mutation sur le cœur pur de services/core (engine/, parse/) et sur tout fichier qui a un plancher.
// Usage :
//   node scripts/arch/mutation-pr.mjs <ref-de-base>   PR : mute seulement les fichiers du cœur modifiés ; chaque fichier
//                                                     doit garder au moins son score enregistré (nouveau fichier : 80 %).
//   node scripts/arch/mutation-pr.mjs --all --update  mute tout le cœur et remonte les planchers (jamais à la baisse).
// Planchers : scripts/arch/baselines.json, clé « mutation-score-floors » (ne peut que monter, voir ratchet-shrink-only.mjs).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { mutationScores } from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CORE = 'services/core';
const ZONES = [`${CORE}/src/engine/`, `${CORE}/src/parse/`];
const NEW_FILE_MIN = 80;
const KEY = 'mutation-score-floors';
const BASELINES = path.join(REPO_ROOT, 'scripts/arch/baselines.json');

const args = process.argv.slice(2);
const all = args.includes('--all');
const update = args.includes('--update');
const baseRef = args.find((a) => !a.startsWith('--'));
if (!all && !baseRef) {
  console.error('usage: node scripts/arch/mutation-pr.mjs <ref-de-base> | --all [--update]');
  process.exit(2);
}

const baselines = JSON.parse(fs.readFileSync(BASELINES, 'utf8'));
const floors = baselines[KEY] ?? {};
// Un fichier qui a un plancher reste muté même s'il quitte engine/ ou parse/ (déplacement vers la coquille).
const inZone = (f) => (f in floors || ZONES.some((z) => f.startsWith(z))) && /\.ts$/.test(f) && !/\.test\.ts$|\/types\.ts$/.test(f);
let targets;
if (all) {
  targets = null;
} else {
  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', `${baseRef}...HEAD`], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter(inZone);
  if (changed.length === 0) {
    console.log('Aucun fichier du cœur (engine/, parse/) modifié : pas de test de mutation.');
    process.exit(0);
  }
  targets = changed.map((f) => f.slice(CORE.length + 1));
}

const cwd = path.join(REPO_ROOT, CORE);
const bin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'stryker.cmd' : 'stryker');
const strykerArgs = ['run', ...(targets ? ['--mutate', targets.join(',')] : [])];
console.log(`Stryker : ${targets ? targets.join(', ') : 'tout le cœur'}`);
const run = spawnSync(bin, strykerArgs, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
if (run.status !== 0) process.exit(run.status ?? 1);

const report = JSON.parse(fs.readFileSync(path.join(cwd, 'reports/mutation/mutation.json'), 'utf8'));
const scores = Object.fromEntries(Object.entries(mutationScores(report)).map(([f, s]) => [`${CORE}/${f}`, s]));
if (update) {
  const next = { ...floors };
  for (const [file, score] of Object.entries(scores)) next[file] = Math.max(score, floors[file] ?? 0);
  baselines[KEY] = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]));
  fs.writeFileSync(BASELINES, `${JSON.stringify(baselines, null, 2)}\n`);
  console.log(`Planchers de mutation mis à jour (${Object.keys(next).length} fichiers).`);
  process.exit(0);
}

const problems = [];
for (const [file, score] of Object.entries(scores)) {
  const floor = floors[file] ?? NEW_FILE_MIN;
  console.log(`${score >= floor ? 'OK  ' : 'FAIL'} ${file} : ${score} % (minimum ${floor} %)`);
  if (score < floor) problems.push(`${file} : ${score} % < ${floor} %`);
}
if (problems.length > 0) {
  console.error('::error::Score de mutation en baisse : ajouter des tests qui tuent les mutants survivants (voir le rapport ci-dessus).');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
