import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertExactRatchet,
  extractLocalStorageKeys,
  extractStaticImports,
  findForbiddenNodeImports,
  findInterDomainSCCs,
  findUnpinnedWorkflowActions,
  hasDebridReference,
  hasNpmCiUsage,
  hasProcessEnvUsage,
  resolveRelativeImport,
  walkFiles,
} from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS_TS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];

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
const CORE_NODE_BUILTINS_BASELINE = [
  'services/core/src/anime/mapping.ts',
  'services/core/src/lt/detect/proc.ts',
  'services/core/src/lt/detect/proxy.ts',
  'services/core/src/lt/detect/tools.ts',
  'services/core/src/lt/thumbs/cache.ts',
  'services/core/src/lt/thumbs/service.ts',
  'services/core/src/server.ts',
];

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
const WEB_NON_UI_IMPORTING_UI_BASELINE = [
  'apps/web/src/main.js',
  'apps/web/src/player/externalScreen.js',
  'apps/web/src/player/panels.js',
  'apps/web/src/player/session.js',
  'apps/web/src/player/sessionActions.js',
  'apps/web/src/player/sessionCast.js',
  'apps/web/src/player/sessionClose.js',
  'apps/web/src/player/sessionLoader.js',
  'apps/web/src/player/sessionMusic.js',
  'apps/web/src/player/sessionOpen.js',
  'apps/web/src/player/sessionPicture.js',
  'apps/web/src/player/sessionSocial.js',
  'apps/web/src/player/sessionState.js',
  'apps/web/src/player/sessionTick.js',
  'apps/web/src/player/sessionUi.js',
  'apps/web/src/player/sessionWho.js',
  'apps/web/src/player/ui.js',
  'apps/web/src/remote/screen.ts',
  'apps/web/src/sources/picker.js',
];

const WEB_INTER_DOMAIN_SCC_BASELINE = [
  'data <-> player :: apps/web/src/data/auth.ts, apps/web/src/data/eveningsStore.ts, apps/web/src/data/socialHttp.ts, apps/web/src/data/socialLive.ts, apps/web/src/data/socialStore.ts, apps/web/src/data/socialV2Api.ts, apps/web/src/data/socialV3Api.ts, apps/web/src/player/presenceV2.ts',
  'player <-> sources :: apps/web/src/player/native.ts, apps/web/src/player/server.ts, apps/web/src/player/tracks.ts, apps/web/src/sources/direct.ts, apps/web/src/sources/info.ts',
];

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
const WEB_LOCALSTORAGE_LEGACY_BASELINE = [
  'apps/web/src/data/tvBox.ts :: ls_tv_box_quality',
  'apps/web/src/data/tvBox.ts :: ls_tv_boxes',
  'apps/web/src/data/tvXmltv.ts :: ls_tv_guide',
  'apps/web/src/relay/player/player.test.ts :: lastream-party-volume',
  'apps/web/src/ui/ctxmenu.js :: ls.ctxHintSeen',
  'apps/web/src/ui/events.js :: ls_tv_playlist',
  'apps/web/src/ui/migration.js :: ls_migration_open',
  'apps/web/src/ui/settings.js :: ls_tv_filters',
  'apps/web/src/ui/socialArt.js :: ls:social-art:v1',
];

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

const DEBRID_LEGACY_BASELINE = [
  'services/core/src/admin/ops-platform.ts',
  'services/core/src/config/schema.ts',
  'services/core/src/engine/templates.ts',
  'services/core/src/metrics/core.ts',
  'services/core/src/play/errors.ts',
];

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
