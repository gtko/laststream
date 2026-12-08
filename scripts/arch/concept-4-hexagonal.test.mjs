// Concept 4 — Architecture hexagonale : le métier au centre, l'infrastructure (HTTP, réseau, disque) dans des adaptateurs.
// Complète les gardes 1 à 3a (process.env, node:fs/http, imports de l'interface depuis la logique).
import test from 'node:test';

import { extractStaticImports, stripJsCommentsAndStrings } from './helpers.mjs';
import { listRatchet, readRepoFile, sourceFiles } from './repo.mjs';

const NETWORK_RE = /(?<![.\w])fetch\s*\(|\bnew\s+WebSocket\s*\(|\bXMLHttpRequest\b|\bnew\s+EventSource\s*\(/;

/** @param {string} file @param {string[]} prefixes */
const under = (file, prefixes) => prefixes.some((p) => file.startsWith(p));

test('concept 4 (hexagonal): core reaches the network only through injected ports (platform/, egress/)', () => {
  const allowed = ['services/core/src/platform/', 'services/core/src/egress/'];
  const violations = sourceFiles().filter(
    (f) => f.startsWith('services/core/src/') && !under(f, allowed) && NETWORK_RE.test(stripJsCommentsAndStrings(readRepoFile(f))),
  );
  listRatchet('hexa-core-direct-network', 'services/core : appel réseau direct hors adaptateurs (injecter deps.fetch)', violations);
});

test('concept 4 (hexagonal): the HTTP framework (hono) stays in the HTTP adapter layer of core', () => {
  const isAdapter = (f) =>
    under(f, ['services/core/src/http/', 'services/core/src/routes/', 'services/core/src/platform/']) ||
    /^services\/core\/src\/(app|worker|server)\.ts$/.test(f) ||
    /routes?\.ts$/.test(f);
  const violations = sourceFiles().filter(
    (f) => f.startsWith('services/core/src/') && !isAdapter(f) && extractStaticImports(readRepoFile(f)).some((s) => s === 'hono' || s.startsWith('hono/')),
  );
  listRatchet('hexa-core-hono-outside-http', 'services/core : hono importé hors de la couche HTTP', violations);
});

test('concept 4 (hexagonal): apps/web talks to the network only from adapter domains', () => {
  const allowed = ['apps/web/src/data/', 'apps/web/src/sources/', 'apps/web/src/mediaServers/', 'apps/web/src/relay/'];
  const violations = sourceFiles().filter(
    (f) => f.startsWith('apps/web/src/') && !under(f, allowed) && NETWORK_RE.test(stripJsCommentsAndStrings(readRepoFile(f))),
  );
  listRatchet('hexa-web-direct-network', 'apps/web : appel réseau hors data/, sources/, mediaServers/, relay/', violations);
});
