// Surveillance des performances de l'app native : tailles des paquets, démarrage du smoke, nombre de classes/dex.
// Compare les mesures à apps/native/perf/budgets.json et écrit un tableau markdown.
//   node apps/native/scripts/perf/native-perf.mjs --apk app.apk --deb app.deb --exe app.exe --runtime dossier
//     --classes dossier --dex dossier --smoke smoke.json [--budgets fichier] [--base origin/main]
// Code 1 : métrique bloquante au-delà de sa tolérance, ou budget assoupli sans commit « perf-budget: » (avec --base).
// Code 2 : usage ou entrée invalide. Le tableau va sur stdout et dans $GITHUB_STEP_SUMMARY si défini.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUDGETS = resolve(HERE, '../../perf/budgets.json');
export const BUDGET_COMMIT_PREFIX = 'perf-budget:';

const FLAGS = {
  '--apk': 'apk',
  '--deb': 'deb',
  '--exe': 'exe',
  '--runtime': 'runtime',
  '--classes': 'classes',
  '--dex': 'dex',
  '--smoke': 'smoke',
  '--budgets': 'budgets',
  '--base': 'base',
};

const USAGE = `Usage : native-perf.mjs [--apk F] [--deb F] [--exe F] [--runtime DOSSIER] [--classes DOSSIER]
  [--dex DOSSIER|F] [--smoke SMOKE.json] [--budgets F] [--base REF]
`;

const STATUS_LABEL = { ok: 'OK', warn: 'AVERTISSEMENT', fail: 'ÉCHEC', skip: 'non mesuré', info: 'info' };

/** Erreur d'usage ou d'entrée : code de sortie 2. */
export class UsageError extends Error {}

const isNonNegative = (v) => typeof v === 'number' && v >= 0;

/** Vérifie la forme de budgets.json : { métrique: { budget, tolerancePct, blocking } }. */
export function validateBudgets(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new UsageError('budgets.json : un objet { métrique: { budget, tolerancePct, blocking } } est attendu');
  }
  for (const [name, b] of Object.entries(raw)) {
    if (!b || typeof b !== 'object' || !isNonNegative(b.budget) || !isNonNegative(b.tolerancePct) || typeof b.blocking !== 'boolean') {
      throw new UsageError(`budgets.json : entrée « ${name} » invalide (budget et tolerancePct ≥ 0, blocking booléen)`);
    }
  }
  return raw;
}

/** Taille totale des fichiers d'un dossier, récursivement (liens symboliques ignorés). */
export function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(path);
    else if (entry.isFile()) total += statSync(path).size;
  }
  return total;
}

/** Nombre de fichiers dont le nom finit par `extension`, dans un dossier (récursif) ou un fichier unique. */
export function countFiles(path, extension) {
  if (statSync(path).isFile()) return path.endsWith(extension) ? 1 : 0;
  let count = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) count += countFiles(child, extension);
    else if (entry.isFile() && entry.name.endsWith(extension)) count += 1;
  }
  return count;
}

/**
 * JSON du smoke (`--smoke` du bureau). La sortie Gradle peut entourer la ligne de bruit : on prend la dernière ligne
 * objet portant `startupMs`.
 */
export function parseSmokeJson(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('{'));
  let json = null;
  for (const line of lines.reverse()) {
    try {
      const candidate = JSON.parse(line);
      if (candidate && typeof candidate === 'object' && 'startupMs' in candidate) {
        json = candidate;
        break;
      }
    } catch {
      // ligne de bruit qui ressemble à du JSON : on continue
    }
  }
  if (!json) throw new UsageError('smoke : aucune ligne JSON {"startupMs":…} trouvée');
  if (!isNonNegative(json.startupMs) || typeof json.playerClassesOk !== 'boolean') {
    throw new UsageError('smoke : startupMs (nombre) et playerClassesOk (booléen) attendus');
  }
  return {
    startupMs: json.startupMs,
    playerClassesOk: json.playerClassesOk,
    libmpv: typeof json.libmpv === 'string' ? json.libmpv : 'inconnu',
  };
}

/** Texte lisible d'une valeur selon le nom de la métrique (octets en MiB, durées en ms). */
export function formatValue(metric, value) {
  if (value === undefined) return 'non mesuré';
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  if (/Bytes$/.test(metric)) return `${(value / 1048576).toFixed(2)} MiB`;
  if (/Ms$/.test(metric)) return `${Math.round(value)} ms`;
  return String(value);
}

/** Vrai si un des sujets de commit commence par `perf-budget:` (seul moyen de relever un budget). */
export function hasPerfBudgetCommit(subjects) {
  return subjects.some((subject) => subject.startsWith(BUDGET_COMMIT_PREFIX));
}

/**
 * Ce qui assouplit le contrôle par rapport à la base : budget relevé, tolérance relevée, bloquante devenue non
 * bloquante, ou budget retiré. Baisser un budget ne compte pas.
 */
export function budgetRelaxations(budgets, baseBudgets) {
  const relaxations = [];
  for (const [name, base] of Object.entries(baseBudgets)) {
    const now = budgets[name];
    if (!now) {
      relaxations.push(`${name} : budget retiré`);
      continue;
    }
    if (now.budget > base.budget) relaxations.push(`${name} : budget ${base.budget} → ${now.budget}`);
    if (now.tolerancePct > base.tolerancePct) relaxations.push(`${name} : tolérance ${base.tolerancePct} % → ${now.tolerancePct} %`);
    if (base.blocking && !now.blocking) relaxations.push(`${name} : passé en non bloquant`);
  }
  return relaxations;
}

/**
 * Compare les mesures aux budgets.
 * - `baseBudgets` : undefined si --base absent (pas de contrôle d'assouplissement), null si budgets.json est absent
 *   de la base (fichier nouveau), sinon les budgets de la base.
 * - `subjects` : sujets des commits de la PR (`git log <base>..HEAD --format=%s`).
 */
export function evaluate({ measures, budgets, baseBudgets, subjects = [] }) {
  const rows = [];
  const failures = [];
  const warnings = [];
  const notes = [];
  const names = [...new Set([...Object.keys(budgets), ...Object.keys(measures)])];

  for (const name of names) {
    const budget = budgets[name];
    const value = measures[name];
    const row = {
      metric: name,
      value,
      budget: budget ? budget.budget : null,
      tolerancePct: budget ? budget.tolerancePct : null,
      blocking: budget ? budget.blocking : null,
      limit: null,
      status: 'info',
    };
    rows.push(row);

    if (typeof value === 'boolean') {
      row.status = value ? 'ok' : 'fail';
      if (!value) failures.push(`${name} : faux (le lecteur bureau ne se charge pas)`);
    } else if (!budget) {
      row.status = 'info';
    } else if (value === undefined) {
      row.status = 'skip';
      warnings.push(`${name} : non mesuré (budget défini)`);
    } else {
      row.limit = budget.budget + (budget.budget * budget.tolerancePct) / 100;
      if (value <= row.limit) {
        row.status = 'ok';
      } else {
        row.status = budget.blocking ? 'fail' : 'warn';
        const message = `${name} : ${formatValue(name, value)} au-delà de ${formatValue(name, row.limit)} `
          + `(budget ${formatValue(name, budget.budget)} + ${budget.tolerancePct} %)`;
        (budget.blocking ? failures : warnings).push(message);
      }
    }
  }

  let relaxations = [];
  if (baseBudgets === null) {
    notes.push('budgets.json absent de la base : contrôle d’assouplissement ignoré (fichier nouveau)');
  } else if (baseBudgets !== undefined) {
    relaxations = budgetRelaxations(budgets, baseBudgets);
    if (hasPerfBudgetCommit(subjects)) {
      if (relaxations.length) notes.push(`assouplissement autorisé par un commit « ${BUDGET_COMMIT_PREFIX} » : ${relaxations.join(' ; ')}`);
    } else {
      for (const relaxation of relaxations) {
        failures.push(`budget assoupli sans commit « ${BUDGET_COMMIT_PREFIX} » : ${relaxation}`);
      }
    }
  }

  return { rows, failures, warnings, notes, relaxations };
}

/** Tableau markdown (pour $GITHUB_STEP_SUMMARY) et résumé des échecs, avertissements et notes. */
export function renderMarkdown(result) {
  const lines = [
    '## Performances de l’app native',
    '',
    '| Métrique | Mesure | Budget | Statut |',
    '|---|---:|---:|---|',
  ];
  for (const row of result.rows) {
    const budget = row.budget === null
      ? '—'
      : `${formatValue(row.metric, row.budget)} (+${row.tolerancePct} %, ${row.blocking ? 'bloquant' : 'non bloquant'})`;
    lines.push(`| ${row.metric} | ${formatValue(row.metric, row.value)} | ${budget} | ${STATUS_LABEL[row.status]} |`);
  }
  lines.push('');
  lines.push(`Résultat : ${result.failures.length ? `ÉCHEC (${result.failures.length})` : 'OK'}`);
  for (const failure of result.failures) lines.push(`- ÉCHEC : ${failure}`);
  for (const warning of result.warnings) lines.push(`- AVERTISSEMENT : ${warning}`);
  for (const note of result.notes) lines.push(`- Note : ${note}`);
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const key = FLAGS[flag];
    if (!key) throw new UsageError(`option inconnue : ${arg}`);
    let value;
    if (eq > 0) {
      value = arg.slice(eq + 1);
    } else {
      value = argv[i + 1];
      i += 1;
    }
    if (!value || (eq <= 0 && value.startsWith('--'))) throw new UsageError(`valeur manquante pour ${flag}`);
    opts[key] = value;
  }
  return opts;
}

function existing(path, cwd) {
  const full = resolve(cwd, path);
  if (!existsSync(full)) throw new UsageError(`fichier ou dossier introuvable : ${path}`);
  return full;
}

function fileSize(path, cwd) {
  const full = existing(path, cwd);
  const info = statSync(full);
  if (!info.isFile()) throw new UsageError(`fichier attendu : ${path}`);
  return info.size;
}

/** Mesures brutes à partir des options. Les avertissements (libmpv du smoke) remontent à part. */
export function collectMeasures(opts, cwd) {
  const measures = {};
  const warnings = [];
  if (opts.apk) measures.apkBytes = fileSize(opts.apk, cwd);
  if (opts.deb) measures.debBytes = fileSize(opts.deb, cwd);
  if (opts.exe) measures.exeBytes = fileSize(opts.exe, cwd);
  if (opts.runtime) {
    const dir = existing(opts.runtime, cwd);
    if (!statSync(dir).isDirectory()) throw new UsageError(`dossier attendu : ${opts.runtime}`);
    measures.runtimeBytes = dirSize(dir);
  }
  if (opts.classes) measures.classCount = countFiles(existing(opts.classes, cwd), '.class');
  if (opts.dex) measures.dexCount = countFiles(existing(opts.dex, cwd), '.dex');
  if (opts.smoke) {
    const smoke = parseSmokeJson(readFileSync(existing(opts.smoke, cwd), 'utf8'));
    measures.smokeStartupMs = smoke.startupMs;
    measures.smokePlayerClassesOk = smoke.playerClassesOk;
    if (smoke.libmpv !== 'ok') warnings.push(`libmpv : ${smoke.libmpv}`);
  }
  return { measures, warnings };
}

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw new UsageError(`git ${args[0]} a échoué : ${String(error.stderr || error.message).trim()}`);
  }
}

/** budgets.json tel qu'il est à la base ; null s'il n'existe pas encore (fichier nouveau). */
function readBaseBudgets(base, budgetsPath) {
  let text;
  try {
    text = execFileSync('git', ['show', `${base}:./${basename(budgetsPath)}`], {
      cwd: dirname(budgetsPath),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
  return validateBudgets(parseJson(text, 'budgets.json de la base'));
}

function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${what} : JSON invalide`);
  }
}

/** Exécution complète ; renvoie le code de sortie. Les flux sont injectables (tests). */
export function run(argv, {
  env = process.env,
  cwd = process.cwd(),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) {
      stdout.write(USAGE);
      return 0;
    }
    const budgetsPath = resolve(cwd, opts.budgets ?? DEFAULT_BUDGETS);
    if (!existsSync(budgetsPath)) throw new UsageError(`budgets introuvables : ${budgetsPath}`);
    const budgets = validateBudgets(parseJson(readFileSync(budgetsPath, 'utf8'), 'budgets.json'));
    const { measures, warnings } = collectMeasures(opts, cwd);

    let baseBudgets;
    let subjects = [];
    if (opts.base) {
      const repo = dirname(budgetsPath);
      subjects = git(['log', `${opts.base}..HEAD`, '--format=%s'], repo).split(/\r?\n/).filter(Boolean);
      baseBudgets = readBaseBudgets(opts.base, budgetsPath);
    }

    const result = evaluate({ measures, budgets, baseBudgets, subjects });
    result.warnings.push(...warnings);
    const markdown = renderMarkdown(result);
    stdout.write(markdown);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
    for (const failure of result.failures) stderr.write(`ÉCHEC : ${failure}\n`);
    for (const warning of result.warnings) stderr.write(`AVERTISSEMENT : ${warning}\n`);
    return result.failures.length ? 1 : 0;
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`native-perf : ${error.message}\n${USAGE}`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = run(process.argv.slice(2));
}
