// Concept 2 — SOLID (responsabilité unique) : des fichiers et des fonctions courts.
import test from 'node:test';

import { countLines } from './helpers.mjs';
import { ceilingRatchet, readRepoFile, sourceFiles } from './repo.mjs';

const MAX_FILE_LINES = 800;

test(`concept 2 (SOLID): source files stay under ${MAX_FILE_LINES} lines (legacy files may not grow)`, () => {
  const sizes = Object.fromEntries(sourceFiles().map((f) => [f, countLines(readRepoFile(f))]));
  ceilingRatchet('file-size-ceilings', 'Taille des fichiers', sizes, { max: MAX_FILE_LINES, hint: 'découper le fichier' });
});
