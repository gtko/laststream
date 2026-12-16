// Tableau de bord des 10 concepts : chaque concept est vérifié par des gardes (scripts/arch/concept-*.test.mjs et
// les scripts de CI) ; ce rapport affiche la dette encore gelée dans baselines.json et les planchers atteints.
// Deuxième tableau : l'app native Kotlin (apps/native), gardes dans apps/native/arch (Konsist, detekt, Kover, Pitest, TLC),
// dette gelée dans apps/native/config/baselines.json.
// Usage : node scripts/arch/concepts-report.mjs [--native]   (en CI, le tableau est aussi écrit dans le résumé du job ;
//         --native : seulement le tableau de l'app native)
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

// ---------- app native (Kotlin) ----------
const nb = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'apps/native/config/baselines.json'), 'utf8'));
const nn = (key) => (Array.isArray(nb[key]) ? nb[key].length : Object.keys(nb[key] ?? {}).length);
const nsum = (key) => Object.values(nb[key] ?? {}).reduce((a, v) => a + v, 0);
const nf = nb.floors ?? {};
const nMutation = Object.values(nb['mutation-score-floors'] ?? {});
const nAvgMutation = nMutation.length ? (nMutation.reduce((a, v) => a + v, 0) / nMutation.length).toFixed(1) : '—';
const nativeRows = [
  ['1. DDD', 'Konsist : core sans Compose ni plateforme, ui sans réseau, lecteur derrière PlayerEngine ; flèches entre domaines figées, aucun cycle', `${nn('native-module-violations')} imports hors règle, ${nn('native-domain-dependencies')} flèches autorisées, ${nn('native-domain-cycles')} cycles à casser`],
  ['2. SOLID', 'detekt (config/detekt.yml) : fonction ≤ 60 lignes, complexité cyclomatique et cognitive ≤ 15, imbrication ≤ 4 ; fichier ≤ 400 lignes', `${nsum('detekt-ceilings')} dépassements detekt, ${nn('native-file-size-ceilings')} fichiers trop longs`],
  ['3. Contrats', 'suite de contrat par interface de dépôt et PlayerEngine ; aller-retour JSON des DTO ; dérive contre les types TS (userApi.ts)', `${nn('native-interfaces-without-contract')} interfaces sans contrat, ${nn('native-dtos-without-contract-test')} DTO sans test`],
  ['4. Hexagonal', 'le domaine (core.model, core.repo, cœur pur) n’importe ni Ktor, ni Android, ni Compose, ni JNA ; HTTP seulement dans core.api / core.data', `${nn('native-hexa-domain-imports') + nn('native-hexa-http-outside-adapters')} imports hors règle`],
  ['5. Cœur pur', 'aucune I/O, horloge, aléatoire, minuterie, GlobalScope ni Dispatchers dans les zones du cœur', `${nn('native-pure-core-effects')} effets à sortir du cœur`],
  ['6. CQRS', 'méthodes des dépôts : requête (valeur) ou commande (Unit / Result), une requête n’écrit jamais', `${nn('native-cqrs-port-violations') + nn('native-cqrs-queries-that-write')} méthodes hors règle`],
  ['7. TDD', 'Kover sur core, player, ui ; 90 % des lignes Kotlin modifiées couvertes ; aucun @Ignore', `${nn('native-disabled-tests')} tests désactivés, ${nsum('native-assumed-tests')} tests qui peuvent se déclarer ignorés`],
  ['8. Pyramide', 'unitaires > intégration (interface rendue) > étapes e2e (NavigationTest), aucun étage ne perd de tests', `${nf['native-unit-tests'] ?? 0} unitaires, ${nf['native-integration-tests'] ?? 0} intégration, ${nf['native-e2e-steps'] ?? 0} étapes e2e`],
  ['9. Propriétés & mutation', 'kotest-property (graine fixe) sur le cœur ; Pitest, score par fichier qui ne baisse pas', `${nf['native-property-tests'] ?? 0} propriétés, ${nn('native-core-without-property-tests')} fichiers du cœur sans propriété, mutation moyenne ${nAvgMutation} %`],
  ['10. Preuve formelle', 'télécommande du lecteur en TLA+ vérifiée par TLC ; le test @spec retrouve les mêmes états sur le code Kotlin', `${nf['native-formal-models'] ?? 0} modèle(s), ${nf['native-formal-invariants'] ?? 0} invariants prouvés`],
];

const table = (title, intro, list) => [
  title,
  '',
  intro,
  '',
  '| Concept | Règle vérifiée | Dette gelée / niveau atteint |',
  '|---|---|---|',
  ...list.map(([c, r, d]) => `| ✅ ${c} | ${r} | ${d} |`),
  '',
];
const nativeMd = table(
  '## Les 10 concepts — app native (Kotlin)',
  'Vérifiés par `./gradlew check` (module :arch), Kover, Pitest et TLC dans native-ci. Dette gelée dans apps/native/config/baselines.json.',
  nativeRows,
);

const webMd = table(
  '## Les 10 concepts',
  'Chaque règle est vérifiée en CI : si cette page s’affiche, elles passent toutes. La dette existante est gelée et ne peut que baisser.',
  rows,
);

const out = (process.argv.includes('--native') ? nativeMd : [...webMd, ...nativeMd]).join('\n');
console.log(out);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${out}\n`);
