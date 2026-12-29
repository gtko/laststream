// Accepte les captures d'un run de CI « Tests visuels » comme nouvelles références (changement d'interface voulu, ou
// premier écran d'une nouvelle route). Les références viennent toujours de la CI (même navigateur, même machine que le
// contrôle), jamais d'un poste local dont le rendu des polices diffère.
//
// Usage (racine du dépôt) :
//   node apps/web/scripts/visual/accept.mjs <id-du-run>        télécharge l'artefact avec `gh api` (dépôt courant)
//   node apps/web/scripts/visual/accept.mjs --branch <branche> captures poussées par la CI sur visual-refs/<branche>
//   node apps/web/scripts/visual/accept.mjs <dossier>          artefact déjà décompressé (visual-out/)
//   options : --only <écran>[,<écran>]   --exceptions (reporte aussi les exceptions vues dans baselines.json)
// Puis relire les images (git diff) et commiter tests/visual/.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const REPO = resolve(ROOT, '..', '..');
const REFS = join(ROOT, 'tests', 'visual');
const BASELINES = join(REPO, 'scripts', 'arch', 'baselines.json');
const ARTIFACT = 'captures-visuelles';

const args = process.argv.slice(2);
const valueOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const branch = valueOf('--branch');
const onlyArg = valueOf('--only');
const source = branch ? null : args.find((a, i) => !a.startsWith('--') && !['--only', '--branch'].includes(args[i - 1]));
const only = new Set(onlyArg ? onlyArg.split(',') : []);
if (!source && !branch) {
  console.error('usage : node apps/web/scripts/visual/accept.mjs <id-du-run|dossier> | --branch <branche> [--only écrans] [--exceptions]');
  process.exit(2);
}

function download(runId) {
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: REPO, encoding: 'utf8' }).trim();
  const repo = process.env.GITHUB_REPOSITORY ?? /github\.com[/:]([^/]+\/[^/.]+)/.exec(remote)?.[1];
  if (!repo) throw new Error(`dépôt GitHub introuvable dans ${remote} : définir GITHUB_REPOSITORY=propriétaire/dépôt`);
  const list = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${runId}/artifacts`], { encoding: 'utf8' }));
  const art = list.artifacts.find((a) => a.name === ARTIFACT);
  if (!art) throw new Error(`artefact « ${ARTIFACT} » absent du run ${runId}`);
  const dir = mkdtempSync(join(tmpdir(), 'visual-'));
  const zip = join(dir, 'a.zip');
  writeFileSync(zip, execFileSync('gh', ['api', `repos/${repo}/actions/artifacts/${art.id}/zip`], { maxBuffer: 512 * 1024 * 1024 }));
  execFileSync('unzip', ['-q', zip, '-d', dir]);
  return dir;
}

/** Captures poussées par la CI (job visual, en échec) sur la branche visual-refs/<branche>. */
function fromBranch(name) {
  const dir = mkdtempSync(join(tmpdir(), 'visual-'));
  execFileSync('git', ['fetch', '-q', 'origin', `refs/heads/visual-refs/${name}`], { cwd: REPO });
  execFileSync('sh', ['-c', `git archive FETCH_HEAD | tar -x -C "${dir}"`], { cwd: REPO });
  return dir;
}

const dir = branch ? fromBranch(branch) : /^\d+$/.test(source) ? download(source) : resolve(source);
const actual = join(dir, 'actual');
if (!existsSync(actual)) throw new Error(`${actual} introuvable : est-ce bien l'artefact « ${ARTIFACT} » ?`);
let n = 0;
for (const f of readdirSync(actual)) {
  const m = /^(desktop|mobile|tablet|landscape|tv)__(.+)\.png$/.exec(f);
  if (!m || (only.size && !only.has(m[2]))) continue;
  mkdirSync(join(REFS, m[1]), { recursive: true });
  copyFileSync(join(actual, f), join(REFS, m[1], `${m[2]}.png`));
  n++;
}
console.log(`${n} référence(s) installée(s) dans ${REFS}`);

if (args.includes('--exceptions')) {
  const seen = JSON.parse(readFileSync(join(dir, 'exceptions-vues.json'), 'utf8'));
  const all = JSON.parse(readFileSync(BASELINES, 'utf8'));
  Object.assign(all, seen);
  const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
  writeFileSync(BASELINES, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`exceptions reportées dans ${BASELINES} (ratchet-shrink-only refusera tout ajout en PR)`);
}
