// Concept 7 (Kotlin) — couverture des lignes modifiées : sur une PR, au moins 90 % des lignes exécutables ajoutées ou
// modifiées dans les sources de production de apps/native doivent être exécutées par les tests (rapport Kover, JaCoCo XML).
// Une ligne est exécutable si le rapport la mentionne ; elle est couverte si son attribut ci (instructions couvertes) > 0.
// Les sources qui exigent libmpv natif sont exclues par motif, avec une raison, dans coverage-exclusions.json : leurs
// lignes sortent du calcul et sont listées à part dans la sortie.
// Usage : node scripts/arch/kt/kt-diff-coverage.mjs <ref-de-base> <rapport-kover.xml>
//   ex. node scripts/arch/kt/kt-diff-coverage.mjs origin/main apps/native/build/reports/kover/report.xml
// Rapport : cd apps/native ; ./gradlew.bat koverXmlReport. diff-coverage.mjs reste dédié au TypeScript (lcov, chemins TS).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseAddedLines } from '../helpers.mjs';
import { KT_APP_DIR, REPO_ROOT, parseKotlinPath } from './kt-helpers.mjs';

export const MIN_KT_DIFF_COVERAGE = 0.9;
export const COVERAGE_EXCLUSIONS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'coverage-exclusions.json');

/**
 * Rapport Kover (JaCoCo XML) : { « paquet/Fichier.kt » -> Map(ligne -> instructions couvertes) }.
 * Un fichier présent deux fois (modules fusionnés) garde le plus grand compte par ligne.
 * @param {string} xml
 * @returns {Map<string, Map<number, number>>}
 */
export function parseKoverXml(xml) {
  const files = new Map();
  const TOKEN_RE = /<(package|sourcefile)\s+name="([^"]*)"\s*>|<\/sourcefile\s*>|<line\s+([^>]*?)\/>/g;
  let pkg = '';
  let current = null;
  for (const m of xml.matchAll(TOKEN_RE)) {
    if (m[1] === 'package') {
      pkg = m[2];
    } else if (m[1] === 'sourcefile') {
      const key = `${pkg}/${m[2]}`;
      current = files.get(key) ?? new Map();
      files.set(key, current);
    } else if (m[3] !== undefined) {
      if (!current) continue;
      const attrs = Object.fromEntries([...m[3].matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
      const nr = Number(attrs.nr);
      current.set(nr, Math.max(current.get(nr) ?? 0, Number(attrs.ci ?? 0)));
    } else {
      current = null; // fin de </sourcefile>
    }
  }
  return files;
}

/**
 * Lignes ajoutées ou modifiées des sources de production, par clé du rapport (« paquet/Fichier.kt »). Les tests, les
 * chemins hors `<module>/src/<sourceSet>/kotlin` et les fichiers non Kotlin sont exclus.
 * @param {string} diff sortie de `git diff --unified=0`
 * @returns {Map<string, { path: string, lines: number[] }>}
 */
export function addedKotlinLines(diff) {
  const out = new Map();
  for (const [file, lines] of parseAddedLines(diff)) {
    const where = parseKotlinPath(file);
    if (!where || where.isTest) continue;
    const key = `${where.pathPackage.replaceAll('.', '/')}/${path.posix.basename(file)}`;
    const entry = out.get(key) ?? { path: file, lines: [] };
    entry.lines.push(...lines);
    out.set(key, entry);
  }
  return out;
}

/**
 * Motif de chemin -> expression régulière ancrée. `*` : un segment (pas de `/`), `**` : plusieurs segments, `?` : un
 * caractère sans `/` ; tout le reste est littéral.
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * Exclusions du calcul, lues depuis coverage-exclusions.json. Une exclusion sans motif, sans raison non vide ou qui ne
 * vise pas un fichier .kt est refusée : on n'exclut rien sans le dire.
 * @param {unknown} data contenu du fichier, JSON déjà lu
 * @returns {{ pattern: string, reason: string, regexp: RegExp }[]}
 */
export function parseCoverageExclusions(data) {
  const entries = data?.exclusions;
  if (!Array.isArray(entries)) throw new Error('coverage-exclusions.json : tableau « exclusions » attendu');
  return entries.map((entry, i) => {
    const pattern = typeof entry?.pattern === 'string' ? entry.pattern.trim() : '';
    const reason = typeof entry?.reason === 'string' ? entry.reason.trim() : '';
    if (!pattern) throw new Error(`exclusion ${i} : « pattern » manquant`);
    if (!pattern.endsWith('.kt')) throw new Error(`exclusion ${i} (${pattern}) : le motif doit viser un fichier .kt`);
    if (!reason) throw new Error(`exclusion ${i} (${pattern}) : raison vide, une exclusion exige une raison`);
    return { pattern, reason, regexp: globToRegExp(pattern) };
  });
}

/**
 * Couverture des lignes ajoutées. Seules les lignes présentes dans le rapport sont exécutables ; un fichier absent du
 * rapport n'a aucune ligne exécutable (interfaces, commentaires…) et n'est pas compté. Les lignes d'un fichier exclu
 * ne comptent ni couvertes ni manquées : elles sont rendues à part dans `excluded`.
 * @param {ReturnType<typeof addedKotlinLines>} added
 * @param {ReturnType<typeof parseKoverXml>} report
 * @param {ReturnType<typeof parseCoverageExclusions>} [exclusions]
 * @returns {{ covered: number, total: number, ratio: number, missed: string[], excluded: { file: string, reason: string, lines: number[] }[] }}
 */
export function measureKtDiffCoverage(added, report, exclusions = []) {
  let total = 0;
  let covered = 0;
  const missed = [];
  const excluded = new Map();
  for (const [key, { path: file, lines }] of added) {
    const hits = report.get(key);
    if (!hits) continue;
    const exclusion = exclusions.find((x) => x.regexp.test(file));
    for (const ln of new Set(lines)) {
      if (!hits.has(ln)) continue;
      if (exclusion) {
        const entry = excluded.get(file) ?? { file, reason: exclusion.reason, lines: [] };
        entry.lines.push(ln);
        excluded.set(file, entry);
        continue;
      }
      total++;
      if (hits.get(ln) > 0) covered++;
      else missed.push(`${file}:${ln}`);
    }
  }
  const excludedList = [...excluded.keys()].sort().map((file) => {
    const entry = excluded.get(file);
    return { ...entry, lines: entry.lines.sort((a, b) => a - b) };
  });
  return { covered, total, ratio: total === 0 ? 1 : covered / total, missed: missed.sort(), excluded: excludedList };
}

/**
 * Vérifie le seuil : exitCode 1 si la couverture des lignes ajoutées est inférieure à MIN_KT_DIFF_COVERAGE.
 * @param {{ diff: string, reportXml: string, exclusions?: ReturnType<typeof parseCoverageExclusions> }} params
 * @returns {{ covered: number, total: number, ratio: number, missed: string[], excluded: { file: string, reason: string, lines: number[] }[], exitCode: 0 | 1 }}
 */
export function checkKtDiffCoverage({ diff, reportXml, exclusions = [] }) {
  const result = measureKtDiffCoverage(addedKotlinLines(diff), parseKoverXml(reportXml), exclusions);
  return { ...result, exitCode: result.ratio < MIN_KT_DIFF_COVERAGE ? 1 : 0 };
}

function runCli(argv) {
  const [baseRef, reportArg] = argv;
  if (!baseRef || !reportArg) {
    console.error('usage: node scripts/arch/kt/kt-diff-coverage.mjs <ref-de-base> <rapport-kover.xml>');
    return 2;
  }
  let diff;
  let reportXml;
  let exclusions;
  try {
    diff = execFileSync('git', ['diff', '--unified=0', '--no-color', `${baseRef}...HEAD`, '--', KT_APP_DIR], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    reportXml = fs.readFileSync(path.resolve(REPO_ROOT, reportArg), 'utf8');
  } catch (err) {
    console.error(`Lecture impossible (diff ${baseRef}...HEAD ou rapport ${reportArg}) : ${err.message}`);
    return 2;
  }
  try {
    exclusions = parseCoverageExclusions(JSON.parse(fs.readFileSync(COVERAGE_EXCLUSIONS_PATH, 'utf8')));
  } catch (err) {
    console.error(`Exclusions illisibles (${COVERAGE_EXCLUSIONS_PATH}) : ${err.message}`);
    return 2;
  }
  const r = checkKtDiffCoverage({ diff, reportXml, exclusions });
  const pct = (r.ratio * 100).toFixed(1);
  const minPct = Math.round(MIN_KT_DIFF_COVERAGE * 100);
  console.log(`Couverture des lignes Kotlin modifiées : ${r.covered}/${r.total} (${pct} %), minimum ${minPct} %.`);
  if (r.excluded.length > 0) {
    console.log('Lignes exclues du calcul (natif requis, voir coverage-exclusions.json) :');
    for (const e of r.excluded) console.log(`  ${e.file} : lignes ${e.lines.join(', ')} (${e.reason})`);
  }
  if (r.exitCode !== 0) {
    console.error(`::error::Couverture des lignes Kotlin modifiées ${pct} % < ${minPct} %. Lignes non testées :`);
    for (const m of r.missed) console.error(`  ${m}`);
  }
  return r.exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = runCli(process.argv.slice(2));
}
