import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertExactRatchet,
  countLines,
  countRawColors,
  findScrollersWithoutRingRoom,
  evaluateRatchet,
  extractLocalStorageKeys,
  extractStaticImports,
  extractTestTargets,
  findForbiddenNodeImports,
  findInterDomainSCCs,
  findQueriesThatWrite,
  applyRenames,
  deadCodeTestAllowance,
  findRatchetLoosening,
  findTarjanSCCs,
  findUnpinnedWorkflowActions,
  hasDebridReference,
  hasNetworkCall,
  hasNpmCiUsage,
  hasProcessEnvUsage,
  hasRuntimeLogic,
  parseAddedLines,
  mutationScores,
  parseKoverXml,
  parseLcov,
  pitestScores,
  resolveRelativeImport,
  stripJsComments,
} from './helpers.mjs';

test('assertExactRatchet: passes on exact match, fails on new violation, fails on stale baseline', () => {
  // Exact match passes
  assert.doesNotThrow(() => {
    assertExactRatchet({
      label: 'exact',
      actual: ['a.ts', 'b.ts'],
      baseline: ['b.ts', 'a.ts'],
    });
  });

  // New violation MUST fail
  assert.throws(
    () => {
      assertExactRatchet({
        label: 'new-violation',
        actual: ['a.ts', 'b.ts', 'c.ts'],
        baseline: ['a.ts', 'b.ts'],
      });
    },
    (err) => {
      assert.match(err.message, /NEW violation\(s\)/);
      assert.match(err.message, /\+ c\.ts/);
      return true;
    },
  );

  // Stale baseline entry (debt paid down) MUST fail to force ratchet shrinkage
  assert.throws(
    () => {
      assertExactRatchet({
        label: 'stale-baseline',
        actual: ['a.ts'],
        baseline: ['a.ts', 'b.ts'],
      });
    },
    (err) => {
      assert.match(err.message, /STALE baseline/);
      assert.match(err.message, /- b\.ts/);
      return true;
    },
  );

  // Both new and stale reported together
  const res = evaluateRatchet({ actual: ['a.ts', 'x.ts'], baseline: ['a.ts', 'old.ts'] });
  assert.equal(res.ok, false);
  assert.deepEqual(res.unexpected, ['x.ts']);
  assert.deepEqual(res.stale, ['old.ts']);
});

test('hasProcessEnvUsage: detects real usage and ignores comments and strings', () => {
  // Clean: only in comments or strings
  assert.equal(
    hasProcessEnvUsage(`
      // process.env.SECRET
      /* multi-line
         process.env.OTHER */
      const doc = "never read process.env directly";
      const tpl = \`avoid process.env\`;
      export const x = 1;
    `),
    false,
  );

  // Violations
  assert.equal(hasProcessEnvUsage('const k = process.env.API_KEY;'), true);
  assert.equal(hasProcessEnvUsage('const k = process . env["API_KEY"];'), true);
  assert.equal(
    hasProcessEnvUsage(`
      // comment
      export function port() { return Number(process.env.PORT || 3000); }
    `),
    true,
  );
});

test('findForbiddenNodeImports: catches static, dynamic, require, bare and node: prefixed imports; ignores comments', () => {
  const forbidden = ['fs', 'fs/promises', 'child_process', 'http'];

  assert.deepEqual(
    findForbiddenNodeImports(
      `
      // import fs from 'node:fs';
      /* require('child_process') */
      import path from 'node:path';
      export const ok = true;
    `,
      forbidden,
    ),
    [],
  );

  assert.deepEqual(
    findForbiddenNodeImports(
      `
      import { readFile } from 'node:fs/promises';
      import http from 'http';
      const cp = require('node:child_process');
      async function load() { return await import('fs'); }
    `,
      forbidden,
    ),
    ['fs', 'http', 'node:child_process', 'node:fs/promises'],
  );
});

test('extractStaticImports: handles multiline, type, re-export, side-effect; ignores dynamic import() and strings', () => {
  const src = `
    // import fake from './commented.js';
    import './side-effect.js';
    import type { Foo } from './types.ts';
    import {
      a,
      b,
    } from '../ui/dom.js';
    export * from './reexport.ts';
    export { bar } from './named.js';
    export const msg = "imported from './not-an-import.js'";
    const lazy = () => import('./dynamic.js');
    const url = import.meta.url;
  `;
  assert.deepEqual(extractStaticImports(src), [
    './side-effect.js',
    './types.ts',
    '../ui/dom.js',
    './reexport.ts',
    './named.js',
  ]);
});

test('resolveRelativeImport: resolves TS/JS extensions and index files', () => {
  const files = new Set([
    'apps/web/src/player/a.ts',
    'apps/web/src/ui/dom.js',
    'apps/web/src/data/index.ts',
    'apps/web/src/sources/info.ts',
  ]);
  assert.equal(resolveRelativeImport('apps/web/src/player/a.ts', '../ui/dom.js', files), 'apps/web/src/ui/dom.js');
  assert.equal(resolveRelativeImport('apps/web/src/player/a.ts', '../data', files), 'apps/web/src/data/index.ts');
  assert.equal(resolveRelativeImport('apps/web/src/player/a.ts', '../sources/info.js', files), 'apps/web/src/sources/info.ts');
  assert.equal(resolveRelativeImport('apps/web/src/player/a.ts', 'external-pkg', files), null);
});

test('findTarjanSCCs & findInterDomainSCCs: detects synthetic multi-node and inter-domain cycles, ignores DAGs and intra-domain cycles', () => {
  // Pure DAG -> 0 SCCs
  const dag = new Map([
    ['a/1.ts', ['b/1.ts']],
    ['b/1.ts', ['c/1.ts']],
    ['c/1.ts', []],
  ]);
  assert.deepEqual(findTarjanSCCs(dag), []);

  // Synthetic graph with:
  // - 1 intra-domain cycle (data/a.ts <-> data/b.ts)
  // - 1 inter-domain 3-node cycle (party/a.ts -> relay/b.ts -> player/c.ts -> party/a.ts)
  const cyclic = new Map([
    ['data/a.ts', ['data/b.ts']],
    ['data/b.ts', ['data/a.ts']],
    ['party/a.ts', ['relay/b.ts']],
    ['relay/b.ts', ['player/c.ts']],
    ['player/c.ts', ['party/a.ts']],
    ['ui/d.ts', ['party/a.ts']],
  ]);

  const allSccs = findTarjanSCCs(cyclic);
  assert.deepEqual(allSccs, [
    ['data/a.ts', 'data/b.ts'],
    ['party/a.ts', 'player/c.ts', 'relay/b.ts'],
  ]);

  const interDomain = findInterDomainSCCs(cyclic, (f) => f.split('/')[0]);
  assert.equal(interDomain.length, 1);
  assert.deepEqual(interDomain[0].domains, ['party', 'player', 'relay']);
  assert.deepEqual(interDomain[0].files, ['party/a.ts', 'player/c.ts', 'relay/b.ts']);
});

test('extractLocalStorageKeys: detects literal and const keys, ignores comments', () => {
  const src = `
    // localStorage.getItem('ls_commented')
    const LEGACY_KEY = 'ls_bad_key';
    const GOOD_KEY = 'laststream.good';
    localStorage.getItem(LEGACY_KEY);
    localStorage.setItem('ls.another', '1');
    localStorage.removeItem(GOOD_KEY);
    localStorage.getItem('laststream.ok');
  `;
  const keys = extractLocalStorageKeys(src);
  assert.deepEqual(keys, ['laststream.good', 'laststream.ok', 'ls.another', 'ls_bad_key']);
  const nonConforming = keys.filter((k) => !k.startsWith('laststream.'));
  assert.deepEqual(nonConforming, ['ls.another', 'ls_bad_key']);
});

test('findUnpinnedWorkflowActions: catches tag/branch/short-SHA uses: and allows 40-hex SHA and local ./ actions', () => {
  const yaml = `
name: CI
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
      - uses: ./.github/actions/setup
      # - uses: actions/setup-node@v4
      - uses: actions/setup-node@v4
      - uses: actions/cache@main
      - uses: docker/login-action@abcdef1234
      - name: Quoted tag
        uses: "softprops/action-gh-release@v2"
`;
  const violations = findUnpinnedWorkflowActions(yaml);
  assert.deepEqual(violations, [
    { line: 10, ref: 'actions/setup-node@v4' },
    { line: 11, ref: 'actions/cache@main' },
    { line: 12, ref: 'docker/login-action@abcdef1234' },
    { line: 14, ref: 'softprops/action-gh-release@v2' },
  ]);
});

test('hasDebridReference: catches case-insensitive alldebrid and debrid.it in code, ignores comments', () => {
  assert.equal(hasDebridReference('// Never call AllDebrid or debrid.it from server\nexport const x = 1;'), false);
  assert.equal(hasDebridReference('const host = "api.alldebrid.com";'), true);
  assert.equal(hasDebridReference('const url = "https://x.DEBRID.IT/link";'), true);
  assert.equal(hasDebridReference('const name = "AllDebrid";'), true);
});

test('stripJsComments: preserves strings containing // and /* */', () => {
  const src = `const url = "https://example.com/*keep*/"; // strip me\n/* strip block */\nconst y = 'a//b';`;
  const stripped = stripJsComments(src);
  assert.match(stripped, /https:\/\/example\.com\/\*keep\*\//);
  assert.match(stripped, /'a\/\/b'/);
  assert.doesNotMatch(stripped, /strip me/);
  assert.doesNotMatch(stripped, /strip block/);
});

test('hasNpmCiUsage: detects npm ci in JS, YAML and Dockerfile while ignoring comments', () => {
  assert.equal(hasNpmCiUsage('// replaced npm ci with bun install\nexport const ok = true;'), false);
  assert.equal(hasNpmCiUsage('/* npm ci */\nrun("bun install");'), false);
  assert.equal(hasNpmCiUsage('run("npm ci", web);'), true);
  assert.equal(hasNpmCiUsage('# old: npm ci\nrun: bun install --frozen-lockfile', { isYaml: true }), false);
  assert.equal(hasNpmCiUsage('steps:\n  - run: npm ci --no-audit', { isYaml: true }), true);
  assert.equal(hasNpmCiUsage('RUN npm ci', { isYaml: true }), true);
});

test('countLines: ignores the trailing newline', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\nb\n'), 2);
  assert.equal(countLines('a\n\nb'), 3);
});

test('extractTestTargets: static, dynamic and vi.mock specifiers, ignoring comments and templates', () => {
  const src = [
    "import { a } from './a.js';",
    "const b = await import('./b.js');",
    "vi.mock('../c.js', () => ({}));",
    "vi.doMock(\"./d.js\");",
    "// import('./commented.js')",
    'const e = await import(`./${name}.js`);',
  ].join('\n');
  assert.deepEqual(extractTestTargets(src).sort(), ['../c.js', './a.js', './b.js', './d.js']);
});

test('hasRuntimeLogic: types and constants only are not logic', () => {
  assert.equal(hasRuntimeLogic('export type A = { x: number };\nexport interface B { y: string }'), false);
  assert.equal(hasRuntimeLogic("export const X = 3; // function in comment\nconst s = 'class =>';"), false);
  assert.equal(hasRuntimeLogic('export function f() {}'), true);
  assert.equal(hasRuntimeLogic('export const f = (x) => x;'), true);
  assert.equal(hasRuntimeLogic('export class C {}'), true);
});

test('deadCodeTestAllowance: only tests that imported deleted code lower the floors', () => {
  const isTest = (f) => /\.test\.ts$/.test(f) || f.includes('/tests');
  const files = {
    'apps/web/tests/music.test.ts': "import { a } from '../src/music/view';",
    'apps/web/tests/other.test.ts': "import { b } from '../src/still/here';",
    'services/core/tests-workers/music.test.ts': "import { c } from '../src/lt/music.js';\nimport { h } from './harness.js';",
  };
  const deleted = ['apps/web/src/music/view.ts', 'services/core/src/lt/music.ts', ...Object.keys(files)];
  assert.deepEqual(deadCodeTestAllowance(deleted, (f) => files[f], isTest), {
    floors: { 'unit-test-files': 1, 'integration-test-files': 1 },
  });
  assert.deepEqual(deadCodeTestAllowance(['apps/web/tests/other.test.ts'], (f) => files[f], isTest), { floors: {} });
  const floors = { floors: { 'unit-test-files': 10 } };
  const allow = { floors: { 'unit-test-files': 1 } };
  assert.deepEqual(findRatchetLoosening(floors, { floors: { 'unit-test-files': 9 } }, new Map(), allow), []);
  assert.deepEqual(findRatchetLoosening(floors, { floors: { 'unit-test-files': 8 } }, new Map(), allow), ['floors: unit-test-files 10 -> 8']);
});

test('findRatchetLoosening: shrinking passes, adding or raising fails', () => {
  const before = { list: ['a', 'b'], sizes: { 'x.ts': 900, 'y.ts': 1000 } };
  assert.deepEqual(findRatchetLoosening(before, { list: ['a'], sizes: { 'x.ts': 850 } }), []);
  assert.deepEqual(findRatchetLoosening(before, { ...before, extra: ['new ratchet ok'] }), []);
  assert.deepEqual(findRatchetLoosening(before, { list: ['a', 'b', 'c'], sizes: { 'x.ts': 901, 'y.ts': 1000, 'z.ts': 801 } }), [
    'list: + c',
    'sizes: + z.ts',
    'sizes: x.ts 900 -> 901',
  ]);
  assert.deepEqual(findRatchetLoosening(before, { list: ['a'] }), ['sizes: ratchet supprimé']);
  const floors = { floors: { e2e: 8, props: 3 } };
  assert.deepEqual(findRatchetLoosening(floors, { floors: { e2e: 9, props: 3, extra: 1 } }), []);
  assert.deepEqual(findRatchetLoosening(floors, { floors: { e2e: 7 } }), ['floors: - props', 'floors: e2e 8 -> 7']);
});

test('findQueriesThatWrite: flags query methods and GET routes that write, ignores pure reads', () => {
  const src = `
class Store {
  getUser(id: string): User { return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id); }
  listThings() { this.db.prepare('INSERT INTO log VALUES (1)').run(); return []; }
  findOrCreate(x) { return this.createThing(x); }
  createThing(x) { this.db.prepare('INSERT INTO things VALUES (?)').run(x); }
}
router.get('/ok', async (c) => { return c.json(store.getUser('1')); });
router.get('/bad', async (c) => { store.deleteAll(); return c.json({}); });
router.post('/fine', async (c) => { store.deleteAll(); });
`;
  assert.deepEqual(findQueriesThatWrite(src), ['GET /bad', 'méthode findOrCreate', 'méthode listThings']);
});

test('parseLcov and parseAddedLines: what diff-coverage reads', () => {
  const lcov = 'TN:\nSF:src/a.ts\nDA:1,3\nDA:2,0\nend_of_record\nSF:src\\b.ts\nDA:5,1\nend_of_record\n';
  const cov = parseLcov(lcov);
  assert.deepEqual([...cov.get('src/a.ts')], [[1, 3], [2, 0]]);
  assert.deepEqual([...cov.get('src/b.ts')], [[5, 1]]);
  const diff = [
    'diff --git a/x/src/a.ts b/x/src/a.ts',
    '--- a/x/src/a.ts',
    '+++ b/x/src/a.ts',
    '@@ -1,0 +2,2 @@',
    '+foo',
    '+bar',
    '@@ -9 +10 @@',
    '-old',
    '+new',
    'diff --git a/x/src/gone.ts b/x/src/gone.ts',
    '--- a/x/src/gone.ts',
    '+++ /dev/null',
    '@@ -1,3 +0,0 @@',
  ].join('\n');
  assert.deepEqual([...parseAddedLines(diff)], [['x/src/a.ts', [2, 3, 10]]]);
});

test('mutationScores: killed and timeout over valid mutants, per file', () => {
  const report = {
    files: {
      'src/a.ts': { mutants: [{ status: 'Killed' }, { status: 'Timeout' }, { status: 'Survived' }, { status: 'CompileError' }] },
      'src/b.ts': { mutants: [{ status: 'Ignored' }] },
      'src/c.ts': { mutants: [{ status: 'NoCoverage' }, { status: 'Killed' }] },
    },
  };
  assert.deepEqual(mutationScores(report), { 'src/a.ts': 66.6, 'src/c.ts': 50 });
  assert.deepEqual(findRatchetLoosening({ 'mutation-score-floors': { x: 80 } }, { 'mutation-score-floors': { x: 79.9 } }), [
    'mutation-score-floors: x 80 -> 79.9',
  ]);
});

test('findRatchetLoosening: a moved file (git mv) keeps its entries under its new name', () => {
  const renames = new Map([['src/engine/a.ts', 'src/a.ts']]);
  const before = {
    list: ['src/engine/a.ts :: minuterie', 'src/engine/ab.ts :: minuterie'],
    sizes: { 'src/engine/a.ts': 900 },
    'mutation-score-floors': { 'src/engine/a.ts': 70 },
  };
  const moved = { list: ['src/a.ts :: minuterie', 'src/engine/ab.ts :: minuterie'], sizes: { 'src/a.ts': 900 }, 'mutation-score-floors': { 'src/a.ts': 70 } };
  assert.deepEqual(findRatchetLoosening(before, moved, renames), []);
  // Sans le renommage, le déplacement ressemble à un ajout + un plancher perdu.
  assert.ok(findRatchetLoosening(before, moved).length > 0);
  // Le renommage ne masque ni un plafond relevé ni un plancher abandonné.
  assert.deepEqual(findRatchetLoosening(before, { ...moved, sizes: { 'src/a.ts': 901 } }, renames), ['sizes: src/a.ts 900 -> 901']);
  assert.deepEqual(findRatchetLoosening(before, { ...moved, 'mutation-score-floors': {} }, renames), ['mutation-score-floors: - src/a.ts']);
  // « src/engine/ab.ts » ne commence pas par « src/engine/a.ts » suivi d'une espace : intact.
  assert.deepEqual(applyRenames(before, renames).list, ['src/a.ts :: minuterie', 'src/engine/ab.ts :: minuterie']);
});

test('hasNetworkCall: calls count, port method signatures do not', () => {
  assert.equal(hasNetworkCall('await fetch(url, { method: "GET" })'), true);
  assert.equal(hasNetworkCall('fetch(ok ? a : b)'), true);
  assert.equal(hasNetworkCall('const ws = new WebSocket(u)'), true);
  assert.equal(hasNetworkCall('new EventSource(u)'), true);
  assert.equal(hasNetworkCall('interface P { fetch(request: Request): Promise<Response>; }'), false);
  assert.equal(hasNetworkCall('type S = { fetch(forwarded: Request): Promise<Response> }'), false);
  assert.equal(hasNetworkCall('deps.fetch(url)'), false);
  assert.equal(hasNetworkCall('const f = deps.fetch ?? platform().http.fetch'), false);
});

test('countRawColors: counts literal colors in declarations, not selectors, comments or tokens', () => {
  const css = `/* #fff en commentaire */
:root { --bg: #0c0b11; --ink-rgb: 255, 255, 255; }
#app .card { color: #fff; background: rgba(0, 0, 0, 0.5); border: 1px solid var(--line); }
.x{fill:white;box-shadow:0 0 0 1px rgba(var(--ink-rgb), 0.1), 0 2px hsl(200 50% 50%)}
.y:hover { color: var(--text); white-space: nowrap; }`;
  assert.equal(countRawColors(css, { tokensFile: true }), 4);
  assert.equal(countRawColors(css), 5);
  assert.equal(countRawColors('.a { color: rgba(var(--accent-rgb), .2); }'), 0);
});

test('findScrollersWithoutRingRoom: zones overflow-x auto/scroll sans var(--ring-room) dans le même bloc', () => {
  const css = [
    '.a { display: flex; overflow-x: auto; }',
    '.b { overflow-x: auto; padding-inline: var(--ring-room); }',
    '/* .c { overflow-x: auto; } */',
    '@media (max-width: 600px) { .d .e { overflow-x: scroll; } }',
    '.f { overflow-y: auto; }',
    '.g { overflow-x: hidden; }',
    '.h { overflow-x: auto; /* var(--ring-room) */ }',
  ].join('\n');
  assert.deepEqual(findScrollersWithoutRingRoom(css), ['.a', '.d .e', '.h']);
});

test('parseKoverXml: lignes couvertes par fichier Kotlin (paquet/Fichier.kt)', () => {
  const xml = `<report><package name="app/x"><class name="app/x/A" sourcefilename="A.kt"></class>
<sourcefile name="A.kt"><line nr="3" mi="0" ci="4" mb="0" cb="0"/><line nr="5" mi="2" ci="0" mb="0" cb="0"/></sourcefile></package>
<package name="app/y"><sourcefile name="A.kt"><line nr="1" mi="0" ci="1" mb="0" cb="0"/></sourcefile></package></report>`;
  const r = parseKoverXml(xml);
  assert.deepEqual([...r.keys()], ['app/x/A.kt', 'app/y/A.kt']);
  assert.equal(r.get('app/x/A.kt').get(3), 4);
  assert.equal(r.get('app/x/A.kt').get(5), 0);
  assert.equal(r.get('app/x/A.kt').has(4), false);
});

test('pitestScores: tués et délais dépassés sur mutants valides, par fichier', () => {
  const m = (status, cls, file) => `<mutation detected='x' status='${status}' numberOfTestsRun='1'><sourceFile>${file}</sourceFile><mutatedClass>${cls}</mutatedClass></mutation>`;
  const xml = `<mutations>${[
    m('KILLED', 'app.x.A', 'A.kt'),
    m('TIMED_OUT', 'app.x.A$Inner', 'A.kt'),
    m('SURVIVED', 'app.x.AKt', 'A.kt'),
    m('NON_VIABLE', 'app.x.A', 'A.kt'),
    m('NO_COVERAGE', 'app.y.B', 'B.kt'),
    m('RUN_ERROR', 'app.z.C', 'C.kt'),
  ].join('\n')}</mutations>`;
  assert.deepEqual(pitestScores(xml), { 'app/x/A.kt': 66.6, 'app/y/B.kt': 0 });
});
