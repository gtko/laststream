// Les listes d'exceptions de scripts/arch/baselines.json ne peuvent que rétrécir.
// Usage : node scripts/arch/ratchet-shrink-only.mjs <ref-de-base>   (ex. origin/main)
// Échoue si une entrée est ajoutée, si un plafond de taille monte, ou si un ratchet est supprimé.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findRatchetLoosening } from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'scripts/arch/baselines.json';
const baseRef = process.argv[2];
if (!baseRef) {
  console.error('usage: node scripts/arch/ratchet-shrink-only.mjs <ref-de-base>');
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
const violations = findRatchetLoosening(before, after, renames);
if (violations.length > 0) {
  console.error(`::error::${FILE} ne peut que rétrécir. Corriger le code au lieu d'ajouter une exception :`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`${FILE} : aucune exception ajoutée par rapport à ${baseRef}.`);
