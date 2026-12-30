import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertExactRatchet, walkFiles } from './helpers.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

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

function writeBaseline(key, value) {
  const all = loadBaselines();
  all[key] = value;
  const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
  fs.writeFileSync(BASELINES_PATH, `${JSON.stringify(sorted, null, 2)}\n`);
}

export function listRatchet(key, label, actual) {
  const sorted = [...new Set(actual)].sort();
  if (UPDATE) return writeBaseline(key, sorted);
  assertExactRatchet({ label, actual: sorted, baseline: loadBaselines()[key] ?? [] });
}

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

export function floorRatchet(name, actual, label) {
  const floors = loadBaselines().floors ?? {};
  if (UPDATE) return writeBaseline('floors', { ...floors, [name]: Math.max(actual, floors[name] ?? 0) });
  const floor = floors[name] ?? 0;
  assert.ok(actual >= floor, `${label} : ${actual} < plancher ${floor} (on ne retire pas de tests)`);
}
