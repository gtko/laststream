import test from 'node:test';

import { extractStaticImports, resolveRelativeImport, walkFiles } from './helpers.mjs';
import { JS_TS_EXTS, REPO_ROOT, isTestSide, listRatchet, readRepoFile, sourceFiles } from './repo.mjs';

const BOUNDED_CONTEXTS = [
  { name: 'web', root: 'apps/web/src' },
  { name: 'core', root: 'services/core/src' },
];
const PACKAGE_ROOTS = ['apps/web', 'apps/site', 'apps/tauri', 'apps/webos', 'services/core', 'services/edge', 'packages/protocol'];

function domainOf(file, root) {
  const parts = file.slice(root.length + 1).split('/');
  return parts.length > 1 ? parts[0] : '<racine>';
}

test('concept 1 (DDD): dependencies between domains follow the frozen domain map', () => {
  const edges = new Set();
  for (const { name, root } of BOUNDED_CONTEXTS) {
    const files = walkFiles(REPO_ROOT, root, { extensions: JS_TS_EXTS });
    const fileSet = new Set(files);
    for (const file of files) {
      if (isTestSide(file)) continue;
      const from = domainOf(file, root);
      if (from === '<racine>') continue;
      for (const spec of extractStaticImports(readRepoFile(file))) {
        const target = resolveRelativeImport(file, spec, fileSet);
        if (!target) continue;
        const to = domainOf(target, root);
        if (to !== from) edges.add(`${name}: ${from} -> ${to}`);
      }
    }
  }
  listRatchet('domain-dependencies', 'Dépendances entre domaines (nouvelle flèche interdite : passer par un domaine déjà autorisé ou revoir le découpage)', edges);
});

test('concept 1 (DDD): no package reaches into another package by relative path', () => {
  const ownerOf = (file) => PACKAGE_ROOTS.find((p) => file === p || file.startsWith(`${p}/`));
  const violations = [];
  for (const file of sourceFiles()) {
    const owner = ownerOf(file);
    for (const spec of extractStaticImports(readRepoFile(file))) {
      if (!spec.startsWith('.')) continue;
      const target = new URL(spec, `file:///${file}`).pathname.slice(1);
      const targetOwner = ownerOf(target);
      if (targetOwner && targetOwner !== owner) violations.push(`${file} -> ${spec}`);
    }
  }
  listRatchet('cross-package-relative-imports', 'Imports relatifs entre packages (importer par nom de package)', violations);
});
