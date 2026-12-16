// Concept 9 (app native) — tests de mutation (Pitest) sur la logique pure de core (commun + bureau) et du lecteur bureau.
// Usage :
//   node scripts/arch/native-mutation-pr.mjs <ref-de-base>   PR : mute seulement les fichiers du cœur modifiés ; chaque
//                                                            fichier garde au moins son score (nouveau fichier : 80 %).
//   node scripts/arch/native-mutation-pr.mjs --all [--update] mute tout le cœur ; --update remonte les planchers
//                                                            (jamais à la baisse).
// Planchers : apps/native/config/baselines.json, clé « mutation-score-floors » (ne peut que monter, voir
// ratchet-shrink-only.mjs). Tâches Gradle : :core:pitest et :player:pitest (apps/native/build.gradle.kts).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pitestScores } from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NATIVE = path.join(REPO_ROOT, 'apps/native');
const BASELINES = path.join(NATIVE, 'config/baselines.json');
const KEY = 'mutation-score-floors';
const NEW_FILE_MIN = 80;
const C = 'apps/native/core/src/commonMain/kotlin/app/laststream/core/';
const P = 'apps/native/player/src/desktopMain/kotlin/app/laststream/player/mpv/';
// Mêmes zones que les classes visées par défaut dans apps/native/build.gradle.kts (pitestDefaults).
const ZONES = [`${C}tmdb/`, `${C}sources/`, `${C}api/JsonExt.kt`, `${C}data/ProfileMapper.kt`, `${P}MpvOptions.kt`, `${P}TrackSelection.kt`, `${P}MpvState.kt`];
const MODULE_RE = /^apps\/native\/(core|player)\/src\/(commonMain|desktopMain)\/kotlin\/(.+)$/;

const args = process.argv.slice(2);
const all = args.includes('--all');
const update = args.includes('--update');
const baseRef = args.find((a) => !a.startsWith('--'));
if (!all && !baseRef) {
  console.error('usage: node scripts/arch/native-mutation-pr.mjs <ref-de-base> | --all [--update]');
  process.exit(2);
}

const baselines = JSON.parse(fs.readFileSync(BASELINES, 'utf8'));
const floors = baselines[KEY] ?? {};
const inZone = (f) => MODULE_RE.test(f) && f.endsWith('.kt') && (f in floors || ZONES.some((z) => (z.endsWith('/') ? f.startsWith(z) : f === z)));

/** Classes JVM d'un fichier Kotlin : déclarations de premier niveau et classe de fichier (<Nom>Kt). */
function classesOf(file) {
  const src = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
  const pkg = /^package\s+([\w.]+)/m.exec(src)?.[1] ?? '';
  const names = [...src.matchAll(/^(?:(?:internal|private|public|data|sealed|enum|abstract|open|value|annotation)\s+)*(?:class|object|interface)\s+(\w+)/gm)].map((m) => m[1]);
  const fileClass = `${path.basename(file, '.kt').replace(/\./g, '_')}Kt`;
  return [...new Set([...names, fileClass])].map((n) => `${pkg}.${n}*`);
}

let targets; // module -> classes visées (null = défaut de la tâche Gradle)
if (all) {
  targets = new Map([
    ['core', null],
    ['player', null],
  ]);
} else {
  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', `${baseRef}...HEAD`, '--', 'apps/native'], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter(inZone);
  if (changed.length === 0) {
    console.log('Aucun fichier du cœur natif modifié : pas de test de mutation.');
    process.exit(0);
  }
  targets = new Map();
  for (const f of changed) {
    const module = MODULE_RE.exec(f)[1];
    targets.set(module, [...(targets.get(module) ?? []), ...classesOf(f)]);
  }
}

/** Chemin du dépôt d'un fichier du rapport (paquet/Fichier.kt) dans un module. */
function repoPathOf(module, key) {
  for (const set of ['commonMain', 'desktopMain']) {
    const rel = `apps/native/${module}/src/${set}/kotlin/${key}`;
    if (fs.existsSync(path.join(REPO_ROOT, rel))) return rel;
  }
  return null;
}

const scores = {};
const gradlew = path.join(NATIVE, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
for (const [module, classes] of targets) {
  const gradleArgs = [`:${module}:pitest`, ...(classes ? [`-Ppitest.targetClasses=${classes.join(',')}`] : [])];
  console.log(`Pitest ${module} : ${classes ? classes.join(', ') : 'tout le cœur'}`);
  const run = spawnSync(gradlew, gradleArgs, { cwd: NATIVE, stdio: 'inherit', shell: process.platform === 'win32' });
  if (run.status !== 0) process.exit(run.status ?? 1);
  const report = fs.readFileSync(path.join(NATIVE, module, 'build/reports/pitest/mutations.xml'), 'utf8');
  for (const [key, score] of Object.entries(pitestScores(report))) {
    const file = repoPathOf(module, key);
    if (file && inZone(file)) scores[file] = score;
  }
}

if (update) {
  const next = { ...floors };
  for (const [file, score] of Object.entries(scores)) next[file] = Math.max(score, floors[file] ?? 0);
  baselines[KEY] = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]));
  const sorted = Object.fromEntries(Object.keys(baselines).sort().map((k) => [k, baselines[k]]));
  fs.writeFileSync(BASELINES, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`Planchers de mutation natifs mis à jour (${Object.keys(next).length} fichiers).`);
  process.exit(0);
}

const problems = [];
for (const [file, score] of Object.entries(scores)) {
  const floor = floors[file] ?? NEW_FILE_MIN;
  console.log(`${score >= floor ? 'OK  ' : 'FAIL'} ${file} : ${score} % (minimum ${floor} %)`);
  if (score < floor) problems.push(`${file} : ${score} % < ${floor} %`);
}
if (problems.length > 0) {
  console.error('::error::Score de mutation en baisse : ajouter des tests qui tuent les mutants survivants (rapport HTML : apps/native/<module>/build/reports/pitest).');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
