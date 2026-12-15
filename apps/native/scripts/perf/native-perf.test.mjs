import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  budgetRelaxations,
  countFiles,
  dirSize,
  evaluate,
  formatValue,
  hasPerfBudgetCommit,
  parseSmokeJson,
  renderMarkdown,
  run,
  validateBudgets,
} from './native-perf.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'native-perf.mjs');
const SHIPPED_BUDGETS = resolve(HERE, '../../perf/budgets.json');

const BUDGETS = {
  apkBytes: { budget: 1000, tolerancePct: 10, blocking: true },
  smokeStartupMs: { budget: 3000, tolerancePct: 50, blocking: false },
};

/** Jeu complet de budgets, dont apkBytes à `budget` (un jeu partiel compterait les métriques absentes comme retirées). */
const withApkBudget = (budget) => ({ ...BUDGETS, apkBytes: { ...BUDGETS.apkBytes, budget } });

function sandbox(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'native-perf-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function capture() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (text) => { out += text; return true; } },
    stderr: { write: (text) => { err += text; return true; } },
    out: () => out,
    err: () => err,
  };
}

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

test('evaluate : une mesure sous son budget est OK, sans échec ni avertissement', () => {
  const result = evaluate({ measures: { apkBytes: 900, smokeStartupMs: 100 }, budgets: BUDGETS });
  assert.equal(result.rows.find((r) => r.metric === 'apkBytes').status, 'ok');
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.warnings, []);
});

test('evaluate : la limite est incluse (budget + tolérance) et le dépassement d’un centime la dépasse', () => {
  const atLimit = evaluate({ measures: { apkBytes: 1100 }, budgets: BUDGETS });
  assert.equal(atLimit.rows[0].status, 'ok');
  const above = evaluate({ measures: { apkBytes: 1101 }, budgets: BUDGETS });
  assert.equal(above.rows[0].status, 'fail');
  assert.equal(above.failures.length, 1);
  assert.match(above.failures[0], /apkBytes/);
});

test('evaluate : dépassement d’une métrique bloquante = échec', () => {
  const result = evaluate({ measures: { apkBytes: 5000, smokeStartupMs: 100 }, budgets: BUDGETS });
  assert.equal(result.rows[0].status, 'fail');
  assert.equal(result.failures.length, 1);
  assert.deepEqual(result.warnings, []);
});

test('evaluate : dépassement d’une métrique non bloquante = avertissement seulement', () => {
  const result = evaluate({ measures: { apkBytes: 100, smokeStartupMs: 4501 }, budgets: BUDGETS });
  const row = result.rows.find((r) => r.metric === 'smokeStartupMs');
  assert.equal(row.status, 'warn');
  assert.deepEqual(result.failures, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /smokeStartupMs/);
});

test('evaluate : une métrique budgétée absente des mesures est « non mesurée » (avertissement, pas d’échec)', () => {
  const result = evaluate({ measures: {}, budgets: BUDGETS });
  assert.equal(result.rows.find((r) => r.metric === 'apkBytes').status, 'skip');
  assert.deepEqual(result.failures, []);
  assert.equal(result.warnings.length, 2);
});

test('evaluate : une mesure sans budget est informative', () => {
  const result = evaluate({ measures: { runtimeBytes: 123 }, budgets: BUDGETS });
  assert.equal(result.rows.find((r) => r.metric === 'runtimeBytes').status, 'info');
  assert.deepEqual(result.failures, []);
});

test('evaluate : le smoke qui ne charge pas les classes du lecteur est un échec', () => {
  const bad = evaluate({ measures: { smokePlayerClassesOk: false }, budgets: BUDGETS });
  assert.equal(bad.failures.length, 1);
  const good = evaluate({ measures: { smokePlayerClassesOk: true }, budgets: BUDGETS });
  assert.deepEqual(good.failures, []);
});

test('evaluate sans --base : aucun contrôle d’assouplissement', () => {
  const raised = { apkBytes: { budget: 9000, tolerancePct: 10, blocking: true } };
  const result = evaluate({ measures: { apkBytes: 100 }, budgets: raised });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.relaxations, []);
});

test('evaluate : budget relevé sans commit « perf-budget: » = échec', () => {
  const result = evaluate({
    measures: { apkBytes: 100, smokeStartupMs: 100 },
    budgets: withApkBudget(2000),
    baseBudgets: BUDGETS,
    subjects: ['feat: nouvelle écran'],
  });
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /perf-budget:/);
  assert.match(result.failures[0], /apkBytes : budget 1000 → 2000/);
});

test('evaluate : budget relevé avec un commit « perf-budget: » = autorisé, avec une note', () => {
  const result = evaluate({
    measures: { apkBytes: 100, smokeStartupMs: 100 },
    budgets: withApkBudget(2000),
    baseBudgets: BUDGETS,
    subjects: ['perf-budget: relève apkBytes après R8', 'feat: écran'],
  });
  assert.deepEqual(result.failures, []);
  assert.equal(result.notes.length, 1);
  assert.deepEqual(result.relaxations, ['apkBytes : budget 1000 → 2000']);
});

test('evaluate : baisser un budget est libre', () => {
  const result = evaluate({
    measures: { apkBytes: 100, smokeStartupMs: 100 },
    budgets: withApkBudget(500),
    baseBudgets: BUDGETS,
    subjects: [],
  });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.relaxations, []);
});

test('evaluate : budgets.json absent de la base = note, pas d’échec', () => {
  const result = evaluate({ measures: { apkBytes: 100 }, budgets: BUDGETS, baseBudgets: null, subjects: [] });
  assert.deepEqual(result.failures, []);
  assert.equal(result.notes.length, 1);
});

test('budgetRelaxations : relève budget, tolérance, bloquante et retrait ; ignore les baisses et les ajouts', () => {
  const now = {
    apkBytes: { budget: 2000, tolerancePct: 10, blocking: true },
    smokeStartupMs: { budget: 3000, tolerancePct: 80, blocking: false },
    newMetric: { budget: 1, tolerancePct: 0, blocking: false },
  };
  const base = {
    apkBytes: { budget: 1000, tolerancePct: 10, blocking: true },
    smokeStartupMs: { budget: 3000, tolerancePct: 50, blocking: true },
    debBytes: { budget: 5, tolerancePct: 0, blocking: true },
  };
  const relaxations = budgetRelaxations(now, base);
  assert.ok(relaxations.includes('apkBytes : budget 1000 → 2000'));
  assert.ok(relaxations.includes('smokeStartupMs : tolérance 50 % → 80 %'));
  assert.ok(relaxations.includes('smokeStartupMs : passé en non bloquant'));
  assert.ok(relaxations.includes('debBytes : budget retiré'));
  assert.equal(relaxations.length, 4);
});

test('budgetRelaxations : des budgets identiques ou plus bas ne relâchent rien', () => {
  assert.deepEqual(budgetRelaxations(BUDGETS, BUDGETS), []);
  const lower = { apkBytes: { budget: 10, tolerancePct: 0, blocking: true } };
  assert.deepEqual(budgetRelaxations(lower, { apkBytes: BUDGETS.apkBytes }), []);
});

test('hasPerfBudgetCommit : seul un sujet qui commence par « perf-budget: » compte', () => {
  assert.equal(hasPerfBudgetCommit(['perf-budget: relève']), true);
  assert.equal(hasPerfBudgetCommit(['feat: perf-budget: non']), false);
  assert.equal(hasPerfBudgetCommit(['perf budget: non']), false);
  assert.equal(hasPerfBudgetCommit([]), false);
});

test('parseSmokeJson : prend la dernière ligne {startupMs…} au milieu du bruit Gradle', () => {
  const text = [
    '> Task :desktopApp:run',
    '{ accolade qui n’est pas du JSON',
    '{"startupMs":1031,"playerClassesOk":true,"libmpv":"ok","javaVersion":"21.0.12.1"}',
    'BUILD SUCCESSFUL in 1m 9s',
  ].join('\n');
  assert.deepEqual(parseSmokeJson(text), { startupMs: 1031, playerClassesOk: true, libmpv: 'ok' });
});

test('parseSmokeJson : la dernière ligne valide l’emporte ; libmpv absent = « inconnu »', () => {
  const text = '{"startupMs":1,"playerClassesOk":true}\n{"startupMs":2,"playerClassesOk":false}\n';
  assert.deepEqual(parseSmokeJson(text), { startupMs: 2, playerClassesOk: false, libmpv: 'inconnu' });
});

test('parseSmokeJson : refuse une sortie sans JSON ou aux mauvais types', () => {
  assert.throws(() => parseSmokeJson('rien à signaler'), /aucune ligne JSON/);
  assert.throws(() => parseSmokeJson('{"startupMs":"12","playerClassesOk":true}'), /startupMs/);
  assert.throws(() => parseSmokeJson('{"startupMs":12}'), /playerClassesOk/);
});

test('countFiles et dirSize : récursifs, filtrés par extension, fichiers uniques acceptés', () => {
  sandbox((dir) => {
    writeFile(join(dir, 'a.class'), 'xx');
    writeFile(join(dir, 'sub', 'b.class'), 'yyy');
    writeFile(join(dir, 'sub', 'c.txt'), '12345');
    assert.equal(countFiles(dir, '.class'), 2);
    assert.equal(countFiles(join(dir, 'a.class'), '.class'), 1);
    assert.equal(countFiles(join(dir, 'a.class'), '.dex'), 0);
    assert.equal(dirSize(dir), 2 + 3 + 5);
  });
});

test('validateBudgets : refuse les entrées mal formées', () => {
  assert.throws(() => validateBudgets([]), /objet/);
  assert.throws(() => validateBudgets({ apkBytes: { budget: 1, tolerancePct: 0 } }), /apkBytes/);
  assert.throws(() => validateBudgets({ apkBytes: { budget: '1', tolerancePct: 0, blocking: true } }), /apkBytes/);
  assert.throws(() => validateBudgets({ apkBytes: { budget: 1, tolerancePct: -5, blocking: true } }), /apkBytes/);
});

test('budgets.json livré : métriques prévues, smokeStartupMs non bloquant à 50 %', () => {
  const budgets = validateBudgets(JSON.parse(readFileSync(SHIPPED_BUDGETS, 'utf8')));
  assert.deepEqual(Object.keys(budgets).sort(), ['apkBytes', 'debBytes', 'exeBytes', 'smokeStartupMs']);
  assert.equal(budgets.smokeStartupMs.blocking, false);
  assert.equal(budgets.smokeStartupMs.tolerancePct, 50);
});

test('formatValue : octets en MiB, durées en ms, booléens en oui/non', () => {
  assert.equal(formatValue('apkBytes', 2 * 1048576), '2.00 MiB');
  assert.equal(formatValue('smokeStartupMs', 1031.4), '1031 ms');
  assert.equal(formatValue('smokePlayerClassesOk', true), 'oui');
  assert.equal(formatValue('smokePlayerClassesOk', false), 'non');
  assert.equal(formatValue('apkBytes', undefined), 'non mesuré');
});

test('renderMarkdown : tableau avec statuts et résultat', () => {
  const ok = renderMarkdown(evaluate({ measures: { apkBytes: 10 }, budgets: BUDGETS }));
  assert.match(ok, /\| Métrique \| Mesure \| Budget \| Statut \|/);
  assert.match(ok, /\| apkBytes \| 0\.00 MiB \| 0\.00 MiB \(\+10 %, bloquant\) \| OK \|/);
  assert.match(ok, /Résultat : OK/);
  const ko = renderMarkdown(evaluate({ measures: { apkBytes: 9999 }, budgets: BUDGETS }));
  assert.match(ko, /ÉCHEC/);
  assert.match(ko, /Résultat : ÉCHEC \(1\)/);
});

test('CLI run : mesures sous budget = code 0, tableau sur stdout et dans GITHUB_STEP_SUMMARY', () => {
  sandbox((dir) => {
    const budgets = writeFile(join(dir, 'budgets.json'), JSON.stringify(BUDGETS));
    const apk = writeFile(join(dir, 'app.apk'), 'x'.repeat(500));
    const summary = join(dir, 'summary.md');
    const io = capture();
    const code = run(['--budgets', budgets, '--apk', apk], { ...io, cwd: dir, env: { GITHUB_STEP_SUMMARY: summary } });
    assert.equal(code, 0, io.err());
    assert.match(io.out(), /\| apkBytes \|/);
    assert.equal(readFileSync(summary, 'utf8'), io.out());
  });
});

test('CLI run : métrique bloquante au-delà de la tolérance = code 1', () => {
  sandbox((dir) => {
    const budgets = writeFile(join(dir, 'budgets.json'), JSON.stringify(BUDGETS));
    const apk = writeFile(join(dir, 'app.apk'), 'x'.repeat(1200));
    const io = capture();
    assert.equal(run(['--budgets', budgets, '--apk', apk], { ...io, cwd: dir, env: {} }), 1);
    assert.match(io.err(), /ÉCHEC : apkBytes/);
  });
});

test('CLI run : smoke qui ne charge pas le lecteur = code 1 ; libmpv indisponible = avertissement seulement', () => {
  sandbox((dir) => {
    const budgets = writeFile(join(dir, 'budgets.json'), JSON.stringify(BUDGETS));
    const bad = writeFile(join(dir, 'bad.json'), '{"startupMs":10,"playerClassesOk":false,"libmpv":"ok"}\n');
    const io = capture();
    assert.equal(run(['--budgets', budgets, '--smoke', bad], { ...io, cwd: dir, env: {} }), 1);

    const noMpv = writeFile(join(dir, 'nompv.json'), '{"startupMs":10,"playerClassesOk":true,"libmpv":"libmpv introuvable"}\n');
    const io2 = capture();
    assert.equal(run(['--budgets', budgets, '--smoke', noMpv], { ...io2, cwd: dir, env: {} }), 0);
    assert.match(io2.err(), /AVERTISSEMENT : libmpv : libmpv introuvable/);
  });
});

test('CLI run : dossiers runtime et classes mesurés ; budgets par défaut du dépôt utilisés sans --budgets', () => {
  sandbox((dir) => {
    writeFile(join(dir, 'runtime', 'bin', 'java.dll'), 'abc');
    writeFile(join(dir, 'classes', 'A.class'), 'a');
    writeFile(join(dir, 'classes', 'B.class'), 'b');
    const io = capture();
    const code = run(['--runtime', join(dir, 'runtime'), '--classes', join(dir, 'classes')], { ...io, cwd: dir, env: {} });
    assert.equal(code, 0, io.err());
    assert.match(io.out(), /\| runtimeBytes \| 0\.00 MiB \| — \| info \|/);
    assert.match(io.out(), /\| classCount \| 2 \| — \| info \|/);
  });
});

test('CLI run : erreurs d’usage = code 2', () => {
  sandbox((dir) => {
    const io = capture();
    assert.equal(run(['--apk', join(dir, 'absent.apk')], { ...io, cwd: dir, env: {} }), 2);
    assert.match(io.err(), /introuvable/);
    const io2 = capture();
    assert.equal(run(['--inconnue', 'x'], { ...io2, cwd: dir, env: {} }), 2);
    const io3 = capture();
    assert.equal(run(['--apk'], { ...io3, cwd: dir, env: {} }), 2);
    const io4 = capture();
    assert.equal(run(['--help'], { ...io4, cwd: dir, env: {} }), 0);
    assert.match(io4.out(), /Usage/);
  });
});

test('CLI run --base : relever un budget sans commit perf-budget: = code 1, avec commit = code 0', () => {
  sandbox((dir) => {
    const git = (args) => execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();
    const budgetsFile = join(dir, 'perf', 'budgets.json');
    const apk = writeFile(join(dir, 'app.apk'), 'x'.repeat(1500));

    git(['init', '-q']);
    writeFile(budgetsFile, JSON.stringify({ apkBytes: { budget: 1000, tolerancePct: 0, blocking: true } }));
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'base']);
    const base = git(['rev-parse', 'HEAD']);

    // Relève le budget à 2000 : 1500 octets passent, mais le relèvement doit être justifié.
    writeFile(budgetsFile, JSON.stringify({ apkBytes: { budget: 2000, tolerancePct: 0, blocking: true } }));
    git(['commit', '-q', '-am', 'feat: écran']);
    const io = capture();
    assert.equal(run(['--budgets', budgetsFile, '--apk', apk, '--base', base], { ...io, cwd: dir, env: {} }), 1);
    assert.match(io.err(), /budget assoupli sans commit « perf-budget: » : apkBytes : budget 1000 → 2000/);

    git(['commit', '-q', '--allow-empty', '-m', 'perf-budget: relève apkBytes (R8 + libmpv)']);
    const io2 = capture();
    assert.equal(run(['--budgets', budgetsFile, '--apk', apk, '--base', base], { ...io2, cwd: dir, env: {} }), 0, io2.err());
    assert.match(io2.out(), /assouplissement autorisé/);
  });
});

test('CLI run --base : ref inconnue = code 2 ; budgets.json absent de la base = pas de contrôle', () => {
  sandbox((dir) => {
    const git = (args) => execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();
    const budgetsFile = join(dir, 'perf', 'budgets.json');
    const apk = writeFile(join(dir, 'app.apk'), 'x');
    git(['init', '-q']);
    git(['commit', '-q', '--allow-empty', '-m', 'base']);
    writeFile(budgetsFile, JSON.stringify({ apkBytes: { budget: 1000, tolerancePct: 0, blocking: true } }));
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'feat: budgets nouveau']);

    const io = capture();
    assert.equal(run(['--budgets', budgetsFile, '--apk', apk, '--base', 'ref-inexistante'], { ...io, cwd: dir, env: {} }), 2);

    const io2 = capture();
    assert.equal(run(['--budgets', budgetsFile, '--apk', apk, '--base', 'HEAD~1'], { ...io2, cwd: dir, env: {} }), 0, io2.err());
    assert.match(io2.out(), /contrôle d’assouplissement ignoré/);
  });
});

test('le script se lance en ligne de commande (--help, code 0)', () => {
  assert.ok(existsSync(SCRIPT));
  const result = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage/);
});
