// Concept 2 — SOLID (responsabilité unique) : des fichiers et des fonctions courts.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

import { countLines } from './helpers.mjs';
import { REPO_ROOT, SOURCE_ROOTS, ceilingRatchet, readRepoFile, sourceFiles } from './repo.mjs';

const MAX_FILE_LINES = 800;

test(`concept 2 (SOLID): source files stay under ${MAX_FILE_LINES} lines (legacy files may not grow)`, () => {
  const sizes = Object.fromEntries(sourceFiles().map((f) => [f, countLines(readRepoFile(f))]));
  ceilingRatchet('file-size-ceilings', 'Taille des fichiers', sizes, { max: MAX_FILE_LINES, hint: 'découper le fichier' });
});

// Fonctions : 80 lignes, 4 paramètres, 4 niveaux d'imbrication, complexité cyclomatique 15, 4 callbacks imbriqués
// (règles dans solid.oxlintrc.json). Plafond par fichier = nombre de fonctions hors limites aujourd'hui.
test('concept 2 (SOLID): function size and complexity limits (legacy files may not get worse)', () => {
  const bin = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'oxlint.cmd' : 'oxlint');
  const out = spawnSync(bin, ['-c', 'scripts/arch/solid.oxlintrc.json', '--format', 'json', ...SOURCE_ROOTS], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  const { diagnostics } = JSON.parse(out.stdout);
  const perFile = {};
  for (const d of diagnostics) perFile[d.filename] = (perFile[d.filename] ?? 0) + 1;
  const detail = diagnostics.map((d) => `${d.filename}:${d.labels?.[0]?.span?.line ?? '?'} ${d.message}`).join('\n');
  try {
    ceilingRatchet('function-complexity-ceilings', 'Fonctions trop longues ou trop complexes (par fichier)', perFile, {
      hint: 'découper la fonction',
    });
  } catch (err) {
    err.message += `\n\nDétail oxlint :\n${detail}`;
    throw err;
  }
});
