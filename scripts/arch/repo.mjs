// Outils communs aux gardes d'architecture : lecture du dépôt, périmètre du code source, cliquets.
// Mise à jour des listes d'exceptions (uniquement pour RETIRER des entrées obsolètes ou créer un nouveau cliquet) :
//   ARCH_UPDATE_BASELINES=1 node --test --test-concurrency=1 scripts/arch/*.test.mjs
// En PR, ratchet-shrink-only.mjs refuse toute entrée ajoutée ou tout plafond relevé.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertExactRatchet, walkFiles } from './helpers.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Lanceur d'un binaire de node_modules/.bin. Sous Windows, bun installe des .exe et npm des .cmd : on prend celui qui existe. */
export function nodeBin(dir, name) {
  const bin = path.join(dir, 'node_modules', '.bin', name);
  if (process.platform !== 'win32') return bin;
  return ['.exe', '.cmd'].map((ext) => bin + ext).find((p) => fs.existsSync(p)) ?? bin + '.cmd';
}
export const JS_TS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];
export const BASELINES_FILE = 'scripts/arch/baselines.json';
const BASELINES_PATH = path.join(REPO_ROOT, BASELINES_FILE);
const UPDATE = process.env.ARCH_UPDATE_BASELINES === '1';

const fileCache = new Map();

/** @param {string} relPath */
export function readRepoFile(relPath) {
  let content = fileCache.get(relPath);
  if (content === undefined) {
    content = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    fileCache.set(relPath, content);
  }
  return content;
}

export function loadBaselines() {
  return JSON.parse(fs.readFileSync(BASELINES_PATH, 'utf8'));
}

/** @param {string} key @param {unknown} value */
function writeBaseline(key, value) {
  const all = loadBaselines();
  all[key] = value;
  const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
  fs.writeFileSync(BASELINES_PATH, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * Cliquet exact sur une liste : aucune nouvelle entrée, et toute entrée qui ne se reproduit plus doit être retirée.
 * @param {string} key clé dans baselines.json
 * @param {string} label message d'erreur
 * @param {Iterable<string>} actual
 */
export function listRatchet(key, label, actual) {
  const sorted = [...new Set(actual)].sort();
  if (UPDATE) return writeBaseline(key, sorted);
  assertExactRatchet({ label, actual: sorted, baseline: loadBaselines()[key] ?? [] });
}

/**
 * Cliquet à plafonds : chaque entrée a une valeur (taille, nombre d'erreurs…) qui ne peut pas monter.
 * Une entrée absente de la base doit valoir au plus `max` ; une entrée revenue sous `max` doit être retirée.
 * @param {string} key
 * @param {string} label
 * @param {Record<string, number>} actual
 * @param {{ max?: number, hint?: string }} [opts]
 */
export function ceilingRatchet(key, label, actual, { max = 0, hint = '' } = {}) {
  const over = Object.fromEntries(Object.entries(actual).filter(([, v]) => v > max).sort(([a], [b]) => a.localeCompare(b)));
  if (UPDATE) return writeBaseline(key, over);
  const ceilings = loadBaselines()[key] ?? {};
  const problems = [];
  for (const [item, value] of Object.entries(over)) {
    const ceiling = ceilings[item];
    if (ceiling === undefined) problems.push(`+ ${item} : ${value} (max ${max})${hint ? ` — ${hint}` : ''}`);
    else if (value > ceiling) problems.push(`+ ${item} : ${value}, plafond ${ceiling} — ne doit plus augmenter${hint ? ` (${hint})` : ''}`);
  }
  for (const item of Object.keys(ceilings)) {
    if (!(item in over)) problems.push(`- ${item} : revenu à ${actual[item] ?? 0} (≤ ${max}), retirer l'entrée de ${BASELINES_FILE}`);
  }
  assert.deepEqual(problems, [], `${label} :\n${problems.join('\n')}`);
}

// Périmètre « code source » (hors tests, déclarations et code archivé).
export const SOURCE_ROOTS = ['apps/web/src', 'services/core/src', 'services/edge/src', 'packages/protocol/src', 'apps/site/src'];
export const TEST_ROOTS = ['apps/web', 'services/core', 'services/edge', 'packages/protocol', 'apps/site'];
const TEST_FILE_RE = /\.(test|spec)\.[cm]?[jt]sx?$/;
export const isTestSide = (file) => TEST_FILE_RE.test(file) || /(^|\/)(tests?|tests-workers|__tests__|__mocks__)\//.test(file);
export const isDeclaration = (file) => /\.d\.[cm]?ts$/.test(file);

let sourceCache = null;
export function sourceFiles() {
  sourceCache ??= SOURCE_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS })).filter(
    (f) => !isTestSide(f) && !isDeclaration(f),
  );
  return sourceCache;
}

let testCache = null;
export function testFiles() {
  testCache ??= TEST_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS })).filter(isTestSide);
  return testCache;
}

/**
 * Plancher : une mesure (nombre de scénarios e2e, de tests de propriétés…) ne peut pas descendre sous sa valeur
 * enregistrée dans baselines.json (« floors »). En mode mise à jour, le plancher monte à la valeur actuelle.
 * @param {string} name
 * @param {number} actual
 * @param {string} label
 */
export function floorRatchet(name, actual, label) {
  const floors = loadBaselines().floors ?? {};
  if (UPDATE) return writeBaseline('floors', { ...floors, [name]: Math.max(actual, floors[name] ?? 0) });
  const floor = floors[name] ?? 0;
  assert.ok(actual >= floor, `${label} : ${actual} < plancher ${floor} (on ne retire pas de tests)`);
}
