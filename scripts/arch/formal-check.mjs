// Concept 10 — vérification formelle : TLC (TLA+) explore tous les états de chaque modèle de services/core/spec/<nom>/
// et prouve ses invariants (fichier <Nom>.cfg). Échoue au moindre contre-exemple.
// Usage : node scripts/arch/formal-check.mjs <chemin/vers/tla2tools.jar>
// Le jar est épinglé et vérifié (version et SHA-256) dans .github/workflows/core-ci.yml.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPEC_ROOT = path.join(REPO_ROOT, 'services/core/spec');
const jar = process.argv[2];
if (!jar || !fs.existsSync(jar)) {
  console.error('usage: node scripts/arch/formal-check.mjs <tla2tools.jar>');
  process.exit(2);
}

let failed = 0;
for (const dir of fs.readdirSync(SPEC_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  const cwd = path.join(SPEC_ROOT, dir.name);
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
    const ok = run.status === 0 && out.includes('Model checking completed. No error has been found.');
    const states = /(\d+) distinct states found/.exec(out)?.[1] ?? '?';
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${dir.name}/${name} : ${states} états distincts explorés`);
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
