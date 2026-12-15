// Les listes d'exceptions de scripts/arch/baselines.json ne peuvent que rétrécir, et de même les baselines Kotlin
// (scripts/arch/kt/baselines/*.json : un tableau ne perd que des entrées, un compteur ne peut que baisser).
// Usage : node scripts/arch/ratchet-shrink-only.mjs <ref-de-base>   (ex. origin/main)
// Échoue si une entrée est ajoutée, si un plafond de taille monte, ou si un ratchet est supprimé.
// Un fichier absent de la base (première introduction) n'est pas comparé.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { deadCodeTestAllowance, findRatchetLoosening } from './helpers.mjs';
import { KT_BASELINES_DIR, findKtBaselinesLoosening, listKtBaselinesAt } from './kt/kt-helpers.mjs';
import { isTestSide } from './repo.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'scripts/arch/baselines.json';
const baseRef = process.argv[2];
if (!baseRef) {
  console.error('usage: node scripts/arch/ratchet-shrink-only.mjs <ref-de-base>');
  process.exit(2);
}

const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const violations = [];

// Fichiers déplacés (git mv) : exceptions, planchers et baselines Kotlin suivent le nouveau chemin.
const renames = new Map(
  execFileSync('git', ['diff', '-M', '--name-status', '--diff-filter=R', `${baseRef}...HEAD`], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .map(([, from, to]) => [from, to]),
);

let before;
try {
  before = JSON.parse(git('show', `${baseRef}:${FILE}`));
} catch {
  console.log(`${FILE} absent de ${baseRef} : première introduction, rien à comparer.`);
}
if (before !== undefined) {
  const after = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, FILE), 'utf8'));
  // Tests supprimés avec le code qu'ils testaient (pas de tests sur du code mort) : les planchers de tests baissent d'autant.
  const deleted = git('diff', '--name-only', '--diff-filter=D', `${baseRef}...HEAD`).split('\n').filter(Boolean);
  const allowance = deadCodeTestAllowance(deleted, (f) => git('show', `${baseRef}:${f}`), isTestSide);
  for (const [item, n] of Object.entries(allowance.floors)) console.log(`floors: ${item} peut baisser de ${n} (tests supprimés avec leur code).`);
  violations.push(...findRatchetLoosening(before, after, renames, allowance));
}

// Baselines Kotlin : celles qui existent à la base sont comparées à leur version de travail.
const ktBefore = new Map();
const ktAfter = new Map();
for (const file of listKtBaselinesAt(baseRef)) {
  ktBefore.set(file, JSON.parse(git('show', `${baseRef}:${file}`)));
  const current = path.join(REPO_ROOT, file);
  if (fs.existsSync(current)) ktAfter.set(file, JSON.parse(fs.readFileSync(current, 'utf8')));
}
violations.push(...findKtBaselinesLoosening(ktBefore, ktAfter, renames));

if (violations.length > 0) {
  console.error(`::error::${FILE} et ${KT_BASELINES_DIR} ne peuvent que rétrécir. Corriger le code au lieu d'ajouter une exception :`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`${FILE} et ${KT_BASELINES_DIR} : aucune exception ajoutée par rapport à ${baseRef}.`);
