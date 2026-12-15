# Budgets de performance de l'app native

Surveillance des tailles des paquets et du démarrage du bureau, en CI et en local.
Le script `apps/native/scripts/perf/native-perf.mjs` mesure, compare à `budgets.json` et écrit un tableau markdown
(dans `$GITHUB_STEP_SUMMARY` si défini).

## Métriques

| Métrique | Mesure | Source |
|---|---|---|
| `apkBytes` | taille de l'APK Android | `--apk` |
| `debBytes` | taille du paquet Debian | `--deb` |
| `exeBytes` | taille de l'installeur Windows | `--exe` |
| `runtimeBytes` | taille totale du dossier runtime du distributable (sans budget par défaut) | `--runtime` |
| `smokeStartupMs` | temps entre le démarrage du processus JVM et la fin du contrôle `--smoke` (classes du lecteur, libmpv), en ms | `--smoke` (JSON produit par `:desktopApp:run --args=--smoke`) |
| `smokePlayerClassesOk` | vrai si les classes du lecteur se chargent ; faux = échec | `--smoke` |
| `classCount` | nombre de fichiers `.class` (sans budget par défaut) | `--classes` |
| `dexCount` | nombre de fichiers `.dex` (sans budget par défaut) | `--dex` |

`libmpv` absent dans le smoke n'échoue pas : c'est un avertissement.

## Budgets (`budgets.json`)

Chaque entrée : `{ "budget": n, "tolerancePct": x, "blocking": bool }`.

- Limite = `budget` × (1 + `tolerancePct` / 100), limite incluse.
- Dépassement d'une métrique **bloquante** : échec (code 1). **Non bloquante** : avertissement.
- Mesure absente d'une métrique budgétée : avertissement « non mesuré ».
- Une métrique sans budget est seulement affichée.

Les budgets actuels sont **provisoires** : à calibrer sur la première CI, puis passer les tailles en `blocking: true`.
`smokeStartupMs` reste non bloquant (tolérance 50 %).

## Relever un budget

Avec `--base <ref>`, le script compare `budgets.json` à la base (`git show`) et lit les sujets des commits
`git log <ref>..HEAD`. Relever un budget (ou sa tolérance, passer une métrique en non bloquante, retirer une métrique)
échoue, sauf si un commit de la PR a un sujet commençant par `perf-budget:` (ex. `perf-budget: relève apkBytes après R8`).
Baisser un budget est libre.

## Usage local

```sh
cd apps/native
./gradlew :desktopApp:run --args=--smoke > smoke.txt   # la ligne {"startupMs":…} est lue dans smoke.txt
node scripts/perf/native-perf.mjs --smoke smoke.txt --apk app.apk --deb x.deb --exe x.exe --runtime dossier-runtime
node --test scripts/perf/                               # tests du script
```

Codes de sortie : 0 OK, 1 dépassement bloquant ou relèvement non justifié, 2 usage ou entrée invalide.
