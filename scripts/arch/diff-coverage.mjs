// Concept 7 — couverture des lignes modifiées : sur une PR, au moins 90 % des lignes exécutables ajoutées ou modifiées
// dans le code source doivent être exécutées par les tests.
// Usage : node scripts/arch/diff-coverage.mjs <ref-de-base> <projet> <lcov.info> [<projet> <lcov.info>…]
//   ex. node scripts/arch/diff-coverage.mjs origin/main apps/web apps/web/coverage/lcov.info
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseAddedLines, parseLcov } from './helpers.mjs';
import { isDeclaration, isTestSide } from './repo.mjs';

export const MIN_DIFF_COVERAGE = 0.9;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [baseRef, ...pairs] = process.argv.slice(2);
if (!baseRef || pairs.length === 0 || pairs.length % 2 !== 0) {
  console.error('usage: node scripts/arch/diff-coverage.mjs <ref-de-base> <projet> <lcov.info> [...]');
  process.exit(2);
}

let total = 0;
let covered = 0;
const missed = [];
for (let i = 0; i < pairs.length; i += 2) {
  const project = pairs[i].replace(/\/$/, '');
  const lcov = parseLcov(fs.readFileSync(path.resolve(REPO_ROOT, pairs[i + 1]), 'utf8'));
  const diff = execFileSync('git', ['diff', '--unified=0', '--no-color', `${baseRef}...HEAD`, '--', `${project}/src`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  for (const [file, lines] of parseAddedLines(diff)) {
    if (isTestSide(file) || isDeclaration(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    const hits = lcov.get(file.slice(project.length + 1));
    if (!hits) {
      missed.push(`${file} : absent du rapport de couverture (aucun test ne le charge)`);
      total += lines.length;
      continue;
    }
    for (const ln of lines) {
      if (!hits.has(ln)) continue; // ligne non exécutable (type, commentaire, accolade)
      total++;
      if (hits.get(ln) > 0) covered++;
      else missed.push(`${file}:${ln}`);
    }
  }
}

const ratio = total === 0 ? 1 : covered / total;
const pct = (ratio * 100).toFixed(1);
console.log(`Couverture des lignes modifiées : ${covered}/${total} (${pct} %), minimum ${MIN_DIFF_COVERAGE * 100} %.`);
if (ratio < MIN_DIFF_COVERAGE) {
  console.error(`::error::Couverture des lignes modifiées ${pct} % < ${MIN_DIFF_COVERAGE * 100} %. Lignes non testées :`);
  for (const m of missed) console.error(`  ${m}`);
  process.exit(1);
}
