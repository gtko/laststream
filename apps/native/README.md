# Laststream natif (Kotlin, Compose Multiplatform)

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

## Qualité et architecture

Les 10 concepts (règles, commandes locales, dette gelée) et la procédure pour relever un budget de performance sont
dans [docs/concepts.md](docs/concepts.md). Les budgets de performance sont dans [perf/README.md](perf/README.md).
