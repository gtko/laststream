// Concept 10 — Formal verification : chaque modèle TLA+ de services/core/spec/ a sa configuration TLC (vérifiée en CI
// par formal-check.mjs) et un test de conformité du code (commentaire « @spec <Nom> ») qui rejoue ses actions et ses
// invariants sur l'implémentation réelle. Le nombre de modèles et d'invariants prouvés ne peut pas baisser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { walkFiles } from './helpers.mjs';
import { REPO_ROOT, floorRatchet, readRepoFile, testFiles } from './repo.mjs';

const SPEC_ROOT = 'services/core/spec';
// Tests de conformité Kotlin (lecteur natif) : même convention « @spec <Nom> ».
const KOTLIN_CONFORMANCE_ROOT = 'apps/native/player/src';

function specs() {
  const root = path.join(REPO_ROOT, SPEC_ROOT);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      fs
        .readdirSync(path.join(root, d.name))
        .filter((f) => f.endsWith('.tla'))
        .map((f) => ({ dir: `${SPEC_ROOT}/${d.name}`, name: f.slice(0, -4) })),
    );
}

test('concept 10 (preuve formelle): every TLA+ model has a TLC config and a code conformance test', () => {
  const conformance = [
    ...testFiles(),
    ...walkFiles(REPO_ROOT, KOTLIN_CONFORMANCE_ROOT, { extensions: ['.kt'] }).filter((f) => /\/(common|desktop|androidHost)Test\//.test(f)),
  ].map((f) => readRepoFile(f));
  const problems = [];
  let invariants = 0;
  for (const { dir, name } of specs()) {
    const cfg = path.join(REPO_ROOT, dir, `${name}.cfg`);
    if (!fs.existsSync(cfg)) problems.push(`${dir}/${name}.tla : pas de ${name}.cfg`);
    else {
      const block = /INVARIANTS?\s+([\s\S]*?)(?:\n[A-Z_]+\b|$)/.exec(fs.readFileSync(cfg, 'utf8'))?.[1] ?? '';
      invariants += block.split(/\s+/).filter((w) => /^[A-Za-z]\w*$/.test(w)).length;
    }
    if (!conformance.some((src) => new RegExp(`@spec\\s+${name}\\b`).test(src))) problems.push(`${dir}/${name}.tla : aucun test « @spec ${name} »`);
  }
  assert.deepEqual(problems, [], problems.join('\n'));
  floorRatchet('formal-models', specs().length, 'Modèles formels TLA+');
  floorRatchet('formal-invariants', invariants, 'Invariants prouvés par TLC');
});
