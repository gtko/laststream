// Concept 7 (app native) — couverture des lignes modifiées : sur une PR, au moins 90 % des lignes exécutables ajoutées
// ou modifiées dans le code Kotlin commun et bureau de core, player et ui doivent être exécutées par les tests.
// Lit les rapports XML de Kover (format JaCoCo) produits par `./gradlew koverXmlReport`.
// Usage : node scripts/arch/native-diff-coverage.mjs <ref-de-base>
// Hors mesure : androidMain (testé par les tests hôtes Android, sans Kover), points d'entrée androidApp / desktopApp.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseAddedLines, parseKoverXml } from './helpers.mjs';

export const MIN_DIFF_COVERAGE = 0.9;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NATIVE = 'apps/native';
const MODULES = ['core', 'player', 'ui'];
const MEASURED = /^apps\/native\/(core|player|ui)\/src\/(commonMain|desktopMain)\/kotlin\/(.+\.kt)$/;
const baseRef = process.argv[2];
if (!baseRef) {
  console.error('usage: node scripts/arch/native-diff-coverage.mjs <ref-de-base>');
  process.exit(2);
}

/** Un fichier sans code exécutable (interfaces, types) n'apparaît pas dans le rapport : ce n'est pas un oubli de test. */
const hasExecutableCode = (src) => /\bfun\s[^\n]*[{=]|\b(val|var)\s[^\n]*=|\binit\s*\{|\bobject\s/.test(src);

const reports = new Map(
  MODULES.map((m) => {
    const file = path.join(REPO_ROOT, NATIVE, m, 'build/reports/kover/report.xml');
    if (!fs.existsSync(file)) {
      console.error(`::error::Rapport Kover absent : ${path.relative(REPO_ROOT, file)} (lancer ./gradlew koverXmlReport).`);
      process.exit(2);
    }
    return [m, parseKoverXml(fs.readFileSync(file, 'utf8'))];
  }),
);

const diff = execFileSync('git', ['diff', '--unified=0', '--no-color', `${baseRef}...HEAD`, '--', ...MODULES.map((m) => `${NATIVE}/${m}/src`)], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});

let total = 0;
let covered = 0;
const missed = [];
for (const [file, lines] of parseAddedLines(diff)) {
  const m = MEASURED.exec(file);
  if (!m) continue;
  const [, module, , key] = m;
  const hits = reports.get(module).get(key);
  if (!hits) {
    const abs = path.join(REPO_ROOT, file);
    if (fs.existsSync(abs) && !hasExecutableCode(fs.readFileSync(abs, 'utf8'))) continue;
    missed.push(`${file} : absent du rapport de couverture (aucun test ne le charge)`);
    total += lines.length;
    continue;
  }
  for (const ln of lines) {
    if (!hits.has(ln)) continue; // ligne non exécutable (déclaration, commentaire, accolade)
    total++;
    if (hits.get(ln) > 0) covered++;
    else missed.push(`${file}:${ln}`);
  }
}

const ratio = total === 0 ? 1 : covered / total;
const pct = (ratio * 100).toFixed(1);
console.log(`Couverture des lignes Kotlin modifiées : ${covered}/${total} (${pct} %), minimum ${MIN_DIFF_COVERAGE * 100} %.`);
if (ratio < MIN_DIFF_COVERAGE) {
  console.error(`::error::Couverture des lignes modifiées ${pct} % < ${MIN_DIFF_COVERAGE * 100} %. Lignes non testées :`);
  for (const line of missed) console.error(`  ${line}`);
  process.exit(1);
}
