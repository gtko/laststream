// Concept 3 — Design by Contract : tout le code est typé ; les types sont les contrats vérifiés par le compilateur.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

import { REPO_ROOT, ceilingRatchet, listRatchet, sourceFiles } from './repo.mjs';

test('concept 3 (contrats): no new JavaScript source file in apps/web/src (write TypeScript)', () => {
  const jsFiles = sourceFiles().filter((f) => f.startsWith('apps/web/src/') && /\.[cm]?jsx?$/.test(f));
  listRatchet('web-js-files', 'Fichiers JavaScript dans apps/web/src (écrire en .ts)', jsFiles);
});

// Typage durci (tsconfig.strict.json : noUncheckedIndexedAccess, noImplicitReturns, noFallthroughCasesInSwitch,
// noImplicitOverride, et checkJs pour les .js du web). Plafond d'erreurs par fichier = nombre d'erreurs aujourd'hui ;
// un nouveau fichier doit compiler sans aucune erreur en mode durci.
const STRICT_PROJECTS = ['apps/web', 'services/core', 'packages/protocol'];

test('concept 3 (contrats): hardened TypeScript errors per file may only go down', () => {
  const perFile = {};
  const lines = [];
  for (const project of STRICT_PROJECTS) {
    const cwd = path.join(REPO_ROOT, project);
    const bin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
    const out = spawnSync(bin, ['-p', 'tsconfig.strict.json', '--pretty', 'false'], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      shell: process.platform === 'win32',
    });
    for (const line of `${out.stdout}${out.stderr}`.split('\n')) {
      const m = /^(.+?)\(\d+,\d+\): error TS\d+/.exec(line);
      if (!m) continue;
      const file = `${project}/${m[1].replace(/\\/g, '/')}`;
      perFile[file] = (perFile[file] ?? 0) + 1;
      lines.push(`${project}/${line}`);
    }
  }
  try {
    ceilingRatchet('strict-type-errors', 'Erreurs TypeScript en mode durci (par fichier)', perFile, { hint: 'typer correctement' });
  } catch (err) {
    err.message += `\n\nErreurs (filtrer sur les fichiers signalés) :\n${lines.join('\n')}`;
    throw err;
  }
});
