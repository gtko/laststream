// Tests visuels (apps/web/scripts/visual) : chaque route du routeur web a au moins un écran capturé, et chaque écran a
// sa capture de référence versionnée pour chacun de ses formats. Une nouvelle route sans capture fait échouer la CI ;
// les routes pas encore couvertes sont gelées dans baselines.json (visual-uncovered-routes) et ne peuvent que disparaître.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { REPO_ROOT, listRatchet, readRepoFile } from './repo.mjs';

const ROUTER = 'apps/web/src/ui/router.js';
const REFS = 'apps/web/tests/visual';
const { SCREENS, expectedShots } = await import(pathToFileURL(path.join(REPO_ROOT, 'apps/web/scripts/visual/screens.mjs')).href);

/** `kind` des routes reconnues par parseRouteRaw (src/ui/router.js), plus l'accueil (`home`, hors routeur). */
export function routeKinds(routerSource) {
  const start = routerSource.indexOf('function parseRouteRaw');
  assert.ok(start >= 0, `${ROUTER} : parseRouteRaw introuvable (adapter scripts/arch/visual-coverage.test.mjs)`);
  const end = routerSource.indexOf('\nexport function route', start);
  const body = routerSource.slice(start, end > start ? end : undefined);
  return ['home', ...new Set([...body.matchAll(/kind: '([A-Za-z]+)'/g)].map((m) => m[1]))].sort();
}

test('tests visuels : chaque route du routeur a un écran capturé (sinon : ajouter un écran à apps/web/scripts/visual/screens.mjs)', () => {
  const kinds = routeKinds(readRepoFile(ROUTER));
  const covered = new Set(SCREENS.map((s) => s.route));
  for (const s of SCREENS) assert.ok(kinds.includes(s.route), `screens.mjs : « ${s.id} » couvre une route inconnue du routeur : ${s.route}`);
  listRatchet('visual-uncovered-routes', 'Routes sans capture visuelle', kinds.filter((k) => !covered.has(k)));
});

test('tests visuels : chaque écran a sa capture de référence, et aucune référence orpheline', () => {
  const ids = SCREENS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'screens.mjs : identifiants d’écran en double');
  const expected = new Set(expectedShots().map((s) => s.file));
  const dir = path.join(REPO_ROOT, REFS);
  const present = new Set(
    fs.existsSync(dir)
      ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.png')).map((f) => f.split(path.sep).join('/'))
      : [],
  );
  const missing = [...expected].filter((f) => !present.has(f)).sort();
  const orphans = [...present].filter((f) => !expected.has(f)).sort();
  assert.deepEqual(missing, [], `Captures de référence absentes (${REFS}) : prises par la CI « Tests visuels », installées par apps/web/scripts/visual/accept.mjs`);
  assert.deepEqual(orphans, [], `Captures de référence sans écran dans screens.mjs : les supprimer`);
});
