import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertExactRatchet,
  countLines,
  extractLocalStorageKeys,
  extractTestTargets,
  extractStaticImports,
  findForbiddenNodeImports,
  findInterDomainSCCs,
  findUnpinnedWorkflowActions,
  hasDebridReference,
  hasNpmCiUsage,
  hasProcessEnvUsage,
  hasRuntimeLogic,
  resolveRelativeImport,
  walkFiles,
} from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS_TS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];

// Listes d'exceptions (dette existante). Elles ne peuvent que rétrécir : voir ratchet-shrink-only.mjs (CI sur PR).
const BASELINES_FILE = 'scripts/arch/baselines.json';
const BASELINES = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, BASELINES_FILE), 'utf8'));

const fileCache = new Map();

/** @param {string} relPath */
function readRepoFile(relPath) {
  let content = fileCache.get(relPath);
  if (content === undefined) {
    content = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    fileCache.set(relPath, content);
  }
  return content;
}

// ============================================================================
// 1. services/core — Zéro process.env hors services/core/src/platform/node/env.ts
// ============================================================================
test('guard 1: services/core has zero process.env outside platform/node/env.ts', () => {
  const ALLOWED = new Set(['services/core/src/platform/node/env.ts']);
  const files = walkFiles(REPO_ROOT, 'services/core/src', { extensions: JS_TS_EXTS });

  const violations = [];
  for (const file of files) {
    if (ALLOWED.has(file)) continue;
    if (hasProcessEnvUsage(readRepoFile(file))) {
      violations.push(file);
    }
  }

  assertExactRatchet({
    label: 'services/core process.env outside platform/node/env.ts',
    actual: violations,
    baseline: [],
  });
});

// ============================================================================
// 2. services/core — Frontière node:fs / node:child_process / node:http hors src/platform/node/
// ============================================================================
const CORE_NODE_BUILTINS_BASELINE = BASELINES['core-node-builtins'];

test('guard 2: services/core node:fs / node:child_process / node:http ratchet outside platform/node/', () => {
  const FORBIDDEN_MODULES = ['fs', 'fs/promises', 'child_process', 'http'];
  const files = walkFiles(REPO_ROOT, 'services/core/src', { extensions: JS_TS_EXTS });

  const violations = [];
  for (const file of files) {
    if (file.startsWith('services/core/src/platform/node/')) continue;
    const hits = findForbiddenNodeImports(readRepoFile(file), FORBIDDEN_MODULES);
    if (hits.length > 0) {
      violations.push(file);
    }
  }

  assertExactRatchet({
    label: 'services/core node:fs/child_process/http outside platform/node/',
    actual: violations,
    baseline: CORE_NODE_BUILTINS_BASELINE,
  });
});

// ============================================================================
// 3. apps/web — Frontière src/ui/ et cycles statiques inter-domaines (Tarjan SCC)
// ============================================================================
const WEB_NON_UI_IMPORTING_UI_BASELINE = BASELINES['web-non-ui-importing-ui'];

const WEB_INTER_DOMAIN_SCC_BASELINE = BASELINES['web-inter-domain-scc'];

let cachedWebGraph = null;

function buildWebStaticImportGraph() {
  if (cachedWebGraph) return cachedWebGraph;
  const webRoot = 'apps/web/src';
  const allFiles = walkFiles(REPO_ROOT, webRoot, { extensions: JS_TS_EXTS });
  const fileSet = new Set(allFiles);

  /** @param {string} file */
  const getDomain = (file) => {
    const rel = file.slice(webRoot.length + 1);
    const parts = rel.split('/');
    return parts.length > 1 ? parts[0] : '<root>';
  };

  /** @type {Map<string, Set<string>>} */
  const graph = new Map();
  /** @type {string[]} */
  const nonUiImportingUi = [];

  for (const file of allFiles) {
    if (/\.test\.[cm]?[jt]sx?$/.test(file)) continue;
    const specs = extractStaticImports(readRepoFile(file));
    const targets = new Set();
    for (const spec of specs) {
      const resolved = resolveRelativeImport(file, spec, fileSet);
      if (resolved) targets.add(resolved);
    }
    graph.set(file, targets);

    if (getDomain(file) !== 'ui') {
      for (const target of targets) {
        if (getDomain(target) === 'ui') {
          nonUiImportingUi.push(file);
          break;
        }
      }
    }
  }

  cachedWebGraph = { graph, getDomain, nonUiImportingUi };
  return cachedWebGraph;
}

test('guard 3a: apps/web non-ui files statically importing src/ui/ ratchet', () => {
  const { nonUiImportingUi } = buildWebStaticImportGraph();
  assertExactRatchet({
    label: 'apps/web non-ui files statically importing src/ui/',
    actual: nonUiImportingUi,
    baseline: WEB_NON_UI_IMPORTING_UI_BASELINE,
  });
});

test('guard 3b: apps/web inter-domain static import cycles (Tarjan SCC) ratchet', () => {
  const { graph, getDomain } = buildWebStaticImportGraph();
  const sccs = findInterDomainSCCs(graph, getDomain);
  assertExactRatchet({
    label: 'apps/web inter-domain Tarjan SCCs',
    actual: sccs.map((s) => s.signature),
    baseline: WEB_INTER_DOMAIN_SCC_BASELINE,
  });
});

// ============================================================================
// 4. apps/web — Convention de préfixe localStorage (laststream.*)
// ============================================================================
const WEB_LOCALSTORAGE_LEGACY_BASELINE = BASELINES['web-localstorage-legacy'];

test('guard 4: apps/web localStorage keys must use laststream. prefix (ratchet on legacy keys)', () => {
  const files = walkFiles(REPO_ROOT, 'apps/web/src', { extensions: JS_TS_EXTS });
  const violations = [];

  for (const file of files) {
    const keys = extractLocalStorageKeys(readRepoFile(file));
    for (const key of keys) {
      if (!key.startsWith('laststream.')) {
        violations.push(`${file} :: ${key}`);
      }
    }
  }

  assertExactRatchet({
    label: 'apps/web localStorage keys outside laststream.* convention',
    actual: violations,
    baseline: WEB_LOCALSTORAGE_LEGACY_BASELINE,
  });
});

// ============================================================================
// 5. Sécurité CI — Actions GitHub épinglées par SHA complet (40 hex)
// ============================================================================
test('guard 5: .github/workflows/*.yml external uses: must be pinned to 40-hex commit SHA', () => {
  const workflows = walkFiles(REPO_ROOT, '.github/workflows', { extensions: ['.yml', '.yaml'] });
  const violations = [];

  for (const wf of workflows) {
    for (const hit of findUnpinnedWorkflowActions(readRepoFile(wf))) {
      violations.push(`${wf}:${hit.line} :: ${hit.ref}`);
    }
  }

  assertExactRatchet({
    label: 'GitHub Actions external uses: pinned to 40-hex SHA',
    actual: violations,
    baseline: [],
  });
});

// ============================================================================
// 6. Garde anti-débrideur monorepo (services/*/src/ et apps/site/src/)
// ============================================================================
const DEBRID_GUARD_ALLOWED = new Set([
  'services/edge/src/egress-guard.js',
  'services/core/src/egress/debrid-guard.ts',
]);

const DEBRID_LEGACY_BASELINE = BASELINES['debrid-legacy'];

test('guard 6: no alldebrid or debrid.it references in services/*/src/ or apps/site/src/ outside egress guards', () => {
  const servicesDir = path.join(REPO_ROOT, 'services');
  const roots = ['apps/site/src'];

  if (fs.existsSync(servicesDir)) {
    for (const entry of fs.readdirSync(servicesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        roots.push(`services/${entry.name}/src`);
      }
    }
  }

  const violations = [];
  for (const root of roots.sort()) {
    for (const file of walkFiles(REPO_ROOT, root)) {
      if (DEBRID_GUARD_ALLOWED.has(file)) continue;
      if (hasDebridReference(readRepoFile(file))) {
        violations.push(file);
      }
    }
  }

  assertExactRatchet({
    label: 'monorepo anti-debrid guard (services/*/src & apps/site/src)',
    actual: violations,
    baseline: DEBRID_LEGACY_BASELINE,
  });
});

// ============================================================================
// 7. Monorepo Bun — Zéro `npm ci` dans les scripts, Dockerfile et workflows CI
// ============================================================================
test('guard 7: no npm ci in scripts, Dockerfile, or .github/workflows/', () => {
  const SCRIPT_EXTS = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.sh', '.ps1'];
  const HASH_COMMENT_EXTS = new Set(['.yml', '.yaml', '.sh', '.ps1']);
  const violations = [];

  for (const wf of walkFiles(REPO_ROOT, '.github/workflows', { extensions: ['.yml', '.yaml'] })) {
    if (hasNpmCiUsage(readRepoFile(wf), { isYaml: true })) {
      violations.push(wf);
    }
  }

  if (fs.existsSync(path.join(REPO_ROOT, 'Dockerfile'))) {
    if (hasNpmCiUsage(readRepoFile('Dockerfile'), { isYaml: true })) {
      violations.push('Dockerfile');
    }
  }

  const scriptRoots = ['scripts'];
  for (const group of ['apps', 'services', 'packages']) {
    const groupDir = path.join(REPO_ROOT, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        scriptRoots.push(`${group}/${entry.name}/scripts`);
      }
    }
  }

  for (const root of scriptRoots.sort()) {
    for (const file of walkFiles(REPO_ROOT, root, { extensions: SCRIPT_EXTS })) {
      if (file.startsWith('scripts/arch/')) continue;
      const isYaml = HASH_COMMENT_EXTS.has(path.extname(file));
      if (hasNpmCiUsage(readRepoFile(file), { isYaml })) {
        violations.push(file);
      }
    }
  }

  assertExactRatchet({
    label: 'no npm ci in scripts, Dockerfile, or workflows',
    actual: violations,
    baseline: [],
  });
});

// ============================================================================
// Périmètre « code source » commun aux gardes 8 à 10
// ============================================================================
const SOURCE_ROOTS = ['apps/web/src', 'services/core/src', 'services/edge/src', 'packages/protocol/src', 'apps/site/src'];
const TEST_FILE_RE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const isTestSide = (file) => TEST_FILE_RE.test(file) || /(^|\/)(tests?|tests-workers|__tests__|__mocks__)\//.test(file);
const isDeclaration = (file) => /\.d\.[cm]?ts$/.test(file);

function sourceFiles() {
  return SOURCE_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS })).filter(
    (f) => !isTestSide(f) && !isDeclaration(f),
  );
}

// ============================================================================
// 8. Taille des fichiers : 800 lignes max ; les fichiers déjà au-dessus ne peuvent pas grossir
// ============================================================================
const MAX_FILE_LINES = 800;

test(`guard 8: source files stay under ${MAX_FILE_LINES} lines (legacy files may not grow)`, () => {
  const ceilings = BASELINES['file-size-ceilings'];
  const problems = [];
  const stillBig = new Set();
  for (const file of sourceFiles()) {
    const lines = countLines(readRepoFile(file));
    if (lines <= MAX_FILE_LINES) continue;
    stillBig.add(file);
    const ceiling = ceilings[file];
    if (ceiling === undefined) problems.push(`+ ${file} : ${lines} lignes (max ${MAX_FILE_LINES}) — découper le fichier`);
    else if (lines > ceiling) problems.push(`+ ${file} : ${lines} lignes, plafond ${ceiling} — ce fichier ne doit plus grossir, extraire du code`);
  }
  for (const file of Object.keys(ceilings)) {
    if (!stillBig.has(file)) problems.push(`- ${file} : sous ${MAX_FILE_LINES} lignes ou supprimé, retirer l'entrée de ${BASELINES_FILE}`);
  }
  assert.deepEqual(problems, [], `Taille des fichiers :\n${problems.join('\n')}`);
});

// ============================================================================
// 9. apps/web : tout nouveau code en TypeScript (les .js existants sont gelés, à convertir)
// ============================================================================
test('guard 9: no new JavaScript source file in apps/web/src', () => {
  const jsFiles = sourceFiles().filter((f) => f.startsWith('apps/web/src/') && /\.[cm]?jsx?$/.test(f));
  assertExactRatchet({
    label: 'apps/web JavaScript source files (écrire en .ts)',
    actual: jsFiles,
    baseline: BASELINES['web-js-files'],
  });
});

// ============================================================================
// 10. Tout fichier source avec de la logique est importé directement par au moins un test
// ============================================================================
const TEST_ROOTS = ['apps/web', 'services/core', 'services/edge', 'packages/protocol', 'apps/site'];

test('guard 10: every source file with runtime logic is imported by at least one test', () => {
  const allFiles = TEST_ROOTS.flatMap((root) => walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS }));
  const fileSet = new Set(allFiles);
  const tested = new Set();
  for (const file of allFiles) {
    if (!isTestSide(file)) continue;
    for (const spec of extractTestTargets(readRepoFile(file))) {
      const resolved = resolveRelativeImport(file, spec, fileSet);
      if (resolved) tested.add(resolved);
    }
  }
  const untested = sourceFiles().filter((f) => !tested.has(f) && hasRuntimeLogic(readRepoFile(f)));
  assertExactRatchet({
    label: 'source files without any test importing them (ajouter un test)',
    actual: untested,
    baseline: BASELINES['untested-files'],
  });
});
