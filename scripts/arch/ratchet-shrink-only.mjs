// Les listes d'exceptions de scripts/arch/baselines.json (ou d'un autre fichier de cliquets) ne peuvent que rétrécir.
// Usage : node scripts/arch/ratchet-shrink-only.mjs <ref-de-base> [<fichier de cliquets>]   (ex. origin/main)
//   ex. node scripts/arch/ratchet-shrink-only.mjs origin/main apps/native/config/baselines.json   (app native)
// Échoue si une entrée est ajoutée, si un plafond de taille monte, ou si un ratchet est supprimé.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { deadCodeTestAllowance, findRatchetLoosening } from './helpers.mjs';
import { isTestSide } from './repo.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const baseRef = process.argv[2];
const FILE = process.argv[3] ?? 'scripts/arch/baselines.json';
if (!baseRef) {
  console.error('usage: node scripts/arch/ratchet-shrink-only.mjs <ref-de-base> [<fichier de cliquets>]');
  process.exit(2);
}

let before;
try {
  before = JSON.parse(execFileSync('git', ['show', `${baseRef}:${FILE}`], { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
} catch {
  console.log(`${FILE} absent de ${baseRef} : première introduction, rien à comparer.`);
  process.exit(0);
}
const after = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, FILE), 'utf8'));
// Fichiers déplacés (git mv) : leurs exceptions et planchers suivent le nouveau chemin.
const renames = new Map(
  execFileSync('git', ['diff', '-M', '--name-status', '--diff-filter=R', `${baseRef}...HEAD`], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .map(([, from, to]) => [from, to]),
);
// Tests supprimés avec le code qu'ils testaient (pas de tests sur du code mort) : les planchers de tests baissent d'autant.
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const deleted = git('diff', '--name-only', '--diff-filter=D', `${baseRef}...HEAD`).split('\n').filter(Boolean);
const allowance = deadCodeTestAllowance(deleted, (f) => git('show', `${baseRef}:${f}`), isTestSide);
for (const [item, n] of Object.entries(allowance.floors)) console.log(`floors: ${item} peut baisser de ${n} (tests supprimés avec leur code).`);
const violations = findRatchetLoosening(before, after, renames, allowance);
if (violations.length > 0) {
  console.error(`::error::${FILE} ne peut que rétrécir. Corriger le code au lieu d'ajouter une exception :`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`${FILE} : aucune exception ajoutée par rapport à ${baseRef}.`);
