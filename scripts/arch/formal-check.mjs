// Concept 10 — vérification formelle : TLC (TLA+) explore tous les états de chaque modèle de <racine>/<nom>/
// (par défaut services/core/spec) et prouve ses invariants (fichier <Nom>.cfg). Échoue au moindre contre-exemple.
// Un modèle qui déclare « \* Reachable: N » doit avoir exactement N états distincts : le test de conformité du code
// (@spec <Nom>) retrouve le même nombre en rejouant les transitions sur l'implémentation (lien spec ↔ code).
// Usage : node scripts/arch/formal-check.mjs <chemin/vers/tla2tools.jar> [<racine des specs>…]
//   ex. node scripts/arch/formal-check.mjs tla2tools.jar services/core/spec apps/native/spec
// Le jar est épinglé et vérifié (version et SHA-256) dans .github/workflows/core-ci.yml et native-ci.yml.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const jar = process.argv[2];
const specRoots = (process.argv.length > 3 ? process.argv.slice(3) : ['services/core/spec']).map((r) => path.join(REPO_ROOT, r));
if (!jar || !fs.existsSync(jar)) {
  console.error('usage: node scripts/arch/formal-check.mjs <tla2tools.jar>');
  process.exit(2);
}

let failed = 0;
const dirs = specRoots.flatMap((root) =>
  fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({ name: d.name, cwd: path.join(root, d.name) })),
);
for (const { cwd, ...dir } of dirs) {
  for (const tla of fs.readdirSync(cwd).filter((f) => f.endsWith('.tla'))) {
    const name = tla.slice(0, -4);
    if (!fs.existsSync(path.join(cwd, `${name}.cfg`))) continue;
    const meta = fs.mkdtempSync(path.join(os.tmpdir(), 'tlc-'));
    const run = spawnSync('java', ['-XX:+UseParallelGC', '-cp', path.resolve(jar), 'tlc2.TLC', '-workers', 'auto', '-metadir', meta, '-config', `${name}.cfg`, tla], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.rmSync(meta, { recursive: true, force: true });
    const out = `${run.stdout}${run.stderr}`;
    const states = /(\d+) distinct states found/.exec(out)?.[1] ?? '?';
    const declared = /\\\*\s*Reachable:\s*(\d+)/.exec(fs.readFileSync(path.join(cwd, tla), 'utf8'))?.[1];
    const sameAsCode = declared === undefined || declared === states;
    const ok = run.status === 0 && out.includes('Model checking completed. No error has been found.') && sameAsCode;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${dir.name}/${name} : ${states} états distincts explorés${declared === undefined ? '' : ` (déclarés : ${declared})`}`);
    if (!sameAsCode) console.error(`::error::${dir.name}/${name} : TLC trouve ${states} états, la spec en déclare ${declared} (« \\* Reachable: N », relu par le test @spec).`);
    if (!ok) {
      failed++;
      console.error(out);
    }
  }
}
if (failed > 0) {
  console.error(`::error::${failed} modèle(s) formel(s) en échec (contre-exemple ci-dessus).`);
  process.exit(1);
}
