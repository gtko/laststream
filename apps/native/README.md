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

Paquets à livrer : `:androidApp:assembleRelease` (R8) et `:desktopApp:packageRelease<Deb|Exe|Msi|Dmg>` (démarrage
accéléré par AppCDS, demande un écran : Xvfb sous Linux). Performances suivies en CI et commandes de mesure :
[docs/performance.md](docs/performance.md).
