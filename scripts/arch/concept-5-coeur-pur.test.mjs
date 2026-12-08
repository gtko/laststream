// Concept 5 — Functional Core, Imperative Shell : les zones « cœur » sont pures (mêmes entrées → mêmes sorties).
// Cœur : services/core/src/engine/, services/core/src/parse/, packages/protocol/src/, et tout fichier *-core.ts / *Core.ts / core.ts.
// Interdit dans le cœur : réseau, horloge, hasard, minuteries, console, process, stockage, DOM, modules node:,
// et imports de la coquille (platform/, http/, routes/, egress/, ui/). L'heure et le hasard se passent en paramètre.
import test from 'node:test';

import { extractStaticImports, stripJsCommentsAndStrings } from './helpers.mjs';
import { listRatchet, readRepoFile, sourceFiles } from './repo.mjs';

const CORE_DIRS = ['services/core/src/engine/', 'services/core/src/parse/', 'packages/protocol/src/'];
const isCoreFile = (f) => CORE_DIRS.some((d) => f.startsWith(d)) || /(^|\/|-)core\.ts$|Core\.ts$/.test(f);

const EFFECTS = [
  ['réseau', /(?<![.\w])fetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b/],
  ['horloge', /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\.now\s*\(/],
  ['hasard', /\bMath\.random\s*\(|\bcrypto\.(getRandomValues|randomUUID)\s*\(/],
  ['minuterie', /(?<![.\w])(setTimeout|setInterval|setImmediate|queueMicrotask)\s*\(/],
  ['console', /(?<![.\w])console\./],
  ['process', /(?<![.\w])process\./],
  ['stockage', /\b(localStorage|sessionStorage|indexedDB)\b/],
  ['DOM', /(?<![.\w])(document|window|navigator)\./],
];
const SHELL_IMPORT_RE = /^node:|(^|\/)(platform|http|routes|egress|ui)\//;

test('concept 5 (cœur pur): core zones perform no side effect', () => {
  const violations = [];
  for (const file of sourceFiles().filter(isCoreFile)) {
    const code = stripJsCommentsAndStrings(readRepoFile(file));
    for (const [name, re] of EFFECTS) if (re.test(code)) violations.push(`${file} :: ${name}`);
    for (const spec of extractStaticImports(readRepoFile(file))) {
      if (SHELL_IMPORT_RE.test(spec)) violations.push(`${file} :: import ${spec}`);
    }
  }
  listRatchet('pure-core-effects', 'Effets de bord dans le cœur pur (passer la dépendance en paramètre)', violations);
});
