# Les 10 concepts (app Kotlin)

Règles d'architecture et de qualité appliquées à `apps/native`. Chaque concept a une garde (test Node ou étape de
`native-ci`), une commande locale et, si la règle a de la dette, un fichier de dette gelée dans
`scripts/arch/kt/baselines/`. La dette ne peut que baisser : une nouvelle violation fait échouer la CI, et on ne
l'ajoute jamais à une baseline. Le tableau de bord (`node scripts/arch/concepts-report.mjs`) affiche la dette restante.

| # | Concept | Règle | Commande locale | Dette gelée |
|---|---|---|---|---|
| 1 | DDD | `core` n'importe ni `ui`, ni `player`, ni `androidx.compose` ; aucun cycle entre modules gradle | `node --test scripts/arch/kt/concept-1-ddd.test.mjs` | `concept-1.json` |
| 2 | SOLID | fichier ≤ 800 lignes ; fonction ≤ 80 lignes, ≤ 4 paramètres (8 pour `@Composable`), complexité ≤ 15 | `node --test scripts/arch/kt/concept-2-solid.test.mjs` | `concept-2.json` (régénérer : `node scripts/arch/kt/update-baselines-2-3.mjs`) |
| 3 | Contrats | nombre de `!!`, ` as `, `@Suppress` et `lateinit` par fichier ; chaque compteur ne peut que baisser | `node --test scripts/arch/kt/concept-3-contrats.test.mjs` | `concept-3.json` |
| 4 | Hexagonal | `io.ktor`, `java.io`, `java.nio` et `System.getenv` seulement dans les paquets `api`, `data`, `sources`, `tmdb` | `node --test scripts/arch/kt/concept-4-hexagonal.test.mjs` | `concept-4.json` |
| 5 | Cœur pur | paquets `model` et `i18n` de `core` sans effets de bord (réseau, E/S, horloge, aléatoire, `println`) | `node --test scripts/arch/kt/concept-5-coeur-pur.test.mjs` | `concept-5.json` |
| 6 | CQRS | une lecture (`get`, `find`, `load`, `list`, `is`, `has`) n'écrit pas (heuristique) | `node --test scripts/arch/kt/concept-6-cqrs.test.mjs` | `concept-6.json` |
| 7 | TDD | lignes modifiées par la PR couvertes par les tests (Kover) | `./gradlew koverXmlReport` puis `node scripts/arch/kt/kt-diff-coverage.mjs origin/main apps/native/build/reports/kover/report.xml` (dans la racine du dépôt) | aucune |
| 8 | Pyramide | répartition des tests Kotlin par étage (unitaires, intégration, e2e) | `node --test scripts/arch/kt/` | `concept-8.json` si présent |
| 9 | Propriétés et mutation | chaque fichier pur de `core` a un test de propriété (`checkAll`/`forAll`) ; score de mutation au-dessus des planchers | `node --test scripts/arch/kt/concept-9-proprietes-mutation.test.mjs` ; mutation : `./gradlew :core:pitestDesktop -PpitestTargets=app.laststream.core.model.*` (dans `apps/native`) | `concept-9.json` (`without-properties`, `mutation-floors`) |
| 10 | Preuve formelle | modèles TLA+ de `services/core/spec` vérifiés par TLC, invariants prouvés | `node scripts/arch/formal-check.mjs <chemin/vers/tla2tools.jar>` | aucune (les modèles sont la spec) |

Les gardes de dette s'exécutent toutes avec `node --test scripts/arch/kt/`. Le ratchet compare les baselines à la base :
`node scripts/arch/ratchet-shrink-only.mjs origin/main`. Après avoir retiré de la dette dans le code, régénère les
baselines avec `node scripts/arch/kt/update-baselines.mjs` : elles ne font que baisser.

## Relever un budget de performance

Les budgets sont dans `apps/native/perf/budgets.json` ; le fonctionnement et les métriques sont dans
`apps/native/perf/README.md`. Baisser un budget est libre. Le relever (budget, tolérance, ou passage d'une métrique en
non bloquante) n'est accepté que si la PR contient un commit dont le sujet commence par `perf-budget: <raison>`, par
exemple `perf-budget: relève apkBytes après R8`. Sans ce commit, le job `native-perf` échoue au comparatif avec la base.

Procédure :

1. modifier la valeur dans `apps/native/perf/budgets.json` ;
2. committer avec le préfixe `perf-budget: <raison mesurée>` (la mesure fautive et sa cause, pas seulement « ajustement ») ;
3. vérifier en local : `node --test scripts/perf/` puis `node scripts/perf/native-perf.mjs --base origin/main …`, depuis `apps/native`.
