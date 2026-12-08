// Tableau de bord des 10 concepts : chaque concept est vérifié par des gardes (scripts/arch/concept-*.test.mjs et
// les scripts de CI) ; ce rapport affiche la dette encore gelée dans baselines.json et les planchers atteints.
// Usage : node scripts/arch/concepts-report.mjs   (en CI, le tableau est aussi écrit dans le résumé du job)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const b = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'scripts/arch/baselines.json'), 'utf8'));
const n = (key) => (Array.isArray(b[key]) ? b[key].length : Object.keys(b[key] ?? {}).length);
const sum = (key) => Object.values(b[key] ?? {}).reduce((a, v) => a + v, 0);
const f = b.floors ?? {};
const mutation = Object.values(b['mutation-score-floors'] ?? {});
const avgMutation = mutation.length ? (mutation.reduce((a, v) => a + v, 0) / mutation.length).toFixed(1) : '—';

const rows = [
  ['1. DDD', 'carte des dépendances entre domaines figée, aucun cycle, aucun import relatif entre packages', `${n('domain-dependencies')} flèches autorisées, ${n('web-inter-domain-scc')} cycles à casser`],
  ['2. SOLID', 'fichiers ≤ 800 lignes ; fonctions ≤ 80 lignes, ≤ 4 paramètres, complexité ≤ 15', `${n('file-size-ceilings')} fichiers trop longs, ${sum('function-complexity-ceilings')} fonctions hors limites`],
  ['3. Contrats', 'TypeScript durci (noUncheckedIndexedAccess…), aucun nouveau .js', `${sum('strict-type-errors')} erreurs de typage durci, ${n('web-js-files')} fichiers .js`],
  ['4. Hexagonal', 'réseau, disque, HTTP et env seulement dans les adaptateurs', `${n('hexa-core-direct-network') + n('hexa-core-hono-outside-http') + n('hexa-web-direct-network') + n('core-node-builtins') + n('web-non-ui-importing-ui')} fichiers hors règle`],
  ['5. Cœur pur', 'aucun effet de bord dans engine/, parse/, protocol, *-core', `${n('pure-core-effects')} effets à sortir du cœur`],
  ['6. CQRS', 'une lecture (get*/list*…, route GET) n’écrit jamais', `${n('cqrs-queries-that-write')} lectures qui écrivent`],
  ['7. TDD', 'chaque fichier a un test, 90 % des lignes modifiées couvertes, aucun test désactivé', `${n('untested-files')} fichiers sans test, ${sum('disabled-tests')} tests désactivés`],
  ['8. Pyramide', 'unitaires > intégration > e2e, aucun étage ne perd de tests', `${f['unit-test-files'] ?? 0} unitaires, ${f['integration-test-files'] ?? 0} intégration, ${f['e2e-steps'] ?? 0} étapes e2e`],
  ['9. Propriétés & mutation', 'fast-check sur le cœur, score de mutation par fichier qui ne baisse pas', `${f['fast-check-properties'] ?? 0} propriétés, ${n('core-without-property-tests')} fichiers du cœur sans propriété, mutation moyenne ${avgMutation} %`],
  ['10. Preuve formelle', 'modèles TLA+ vérifiés par TLC + test de conformité du code', `${f['formal-models'] ?? 0} modèle(s), ${f['formal-invariants'] ?? 0} invariants prouvés`],
];

const md = [
  '## Les 10 concepts',
  '',
  'Chaque règle est vérifiée en CI : si cette page s’affiche, elles passent toutes. La dette existante est gelée et ne peut que baisser.',
  '',
  '| Concept | Règle vérifiée | Dette gelée / niveau atteint |',
  '|---|---|---|',
  ...rows.map(([c, r, d]) => `| ✅ ${c} | ${r} | ${d} |`),
  '',
].join('\n');

console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
