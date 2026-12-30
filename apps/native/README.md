# Laststream natif (Kotlin, Compose Multiplatform)

> **Archivée le 30 décembre 2026.** L'app n'est plus développée, plus construite automatiquement et plus jointe aux
> releases. Dernière version publiée : v1.0.263. Les apps maintenues sont le web (`apps/web`) et Tauri (`apps/tauri`).
> Le code est gardé quelques mois, au cas où : ne pas le supprimer sans l'accord de Grégoire.
>
> - Vérifier qu'elle compile encore : `gh workflow run native-ci.yml --repo gtko/laststream --ref main`.
> - La reprendre : remettre les déclencheurs `pull_request` et `push` de `.github/workflows/native-ci.yml` (visibles dans
>   l'historique du fichier), puis mettre la variable de dépôt `NATIVE_APP_RELEASE` à `true` pour la joindre à nouveau aux releases.

Une seule base de code et une seule interface pour Android téléphone, Android TV, Windows, macOS et Linux.
La version navigateur reste l'app web TypeScript (apps/web), qui sera allégée aux fonctions de base.

| Module | Rôle |
|---|---|
| `core` | Domaine (`model`), interfaces des dépôts (`repo`), client de l'API services/core, données de démo (`demo`). Pas de Compose. |
| `player` | Contrat `PlayerEngine` + mpv : libmpv sur Android, libmpv par JNA sur bureau, `VideoSurface` sous l'interface. |
| `ui` | Design system (thèmes, animations, focus télécommande) et écrans, identiques sur les 3 plateformes. |
| `androidApp` | Point d'entrée Android / Android TV (`com.laststream.app`). |
| `desktopApp` | Point d'entrée bureau (Windows, macOS, Linux). |

## Construire

```sh
cd apps/native
./gradlew :desktopApp:run                 # bureau
./gradlew :androidApp:assembleDebug       # APK Android / Android TV
./gradlew check                           # tests
```

Pré-requis : JDK 21, Android SDK (platform 37.1) pointé par `ANDROID_HOME` ou `local.properties`.

## Les 10 concepts « code IA clean »

Vérifiés par du code, en CI (job `concepts` de `.github/workflows/native-ci.yml`) et par `./gradlew check` : gardes
Konsist et detekt du module `arch` (un test par concept), contrats, propriétés, test de conformité de la spec TLA+.
La dette existante est gelée dans `config/baselines.json`, qui ne peut que rétrécir.

```sh
./gradlew check                                    # tout, gardes d'architecture comprises
ARCH_UPDATE_BASELINES=1 ./gradlew :arch:test       # après remboursement de dette : resserrer les cliquets
./gradlew koverXmlReport && node ../../scripts/arch/native-diff-coverage.mjs origin/main
node ../../scripts/arch/native-mutation-pr.mjs origin/main      # Pitest des fichiers du cœur modifiés (--all --update)
node ../../scripts/arch/formal-check.mjs <tla2tools.jar> apps/native/spec
node ../../scripts/arch/concepts-report.mjs --native             # tableau de bord
```
Paquets à livrer : `:androidApp:assembleRelease` (R8) et `:desktopApp:packageRelease<Deb|Exe|Msi|Dmg>` (démarrage
accéléré par AppCDS, demande un écran : Xvfb sous Linux). Performances suivies en CI et commandes de mesure :
[docs/performance.md](docs/performance.md).
