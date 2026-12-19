# Performances de l'app native

Les performances sont mesurées **à chaque PR** par le job `perf` de `.github/workflows/native-ci.yml` et comparées à un
budget versionné, `apps/native/config/perf-budget.json`. Le job échoue si un seuil est dépassé ou si une mesure manque.
Cible modeste à garder en tête : box Chromecast avec Google TV, 2 Go de mémoire.

## Lire le tableau du job

Le résumé du job (onglet *Summary* de l'exécution) contient une ligne par métrique :

| Colonne | Sens |
|---|---|
| ✅ / ❌ / ⚠️ | dans le budget / seuil dépassé / mesure absente (étape cassée) |
| Valeur | mesure de cette exécution (médiane quand il y a plusieurs lancements) |
| Seuil | `≤ max` (plus petit = mieux) ou `≥ min` (plus grand = mieux). « resserrable à X » : la mesure est loin sous le seuil, on peut le baisser à X dans `perf-budget.json` (valeur + marge de bruit de la métrique) |
| main | dernière mesure de `main` (mise en cache par le job sur `main`, vide au tout premier passage) |
| Écart | écart relatif à `main` : une hausse de quelques % d'un temps est du bruit, une hausse d'une taille ou d'un nombre de recompositions ne l'est jamais |

Les mesures brutes sont dans l'artefact `native-perf` (`build/perf/perf-results.json`, captures et mesures du lecteur).

### Budget en cliquet

- Un seuil ne peut que **se resserrer** (`max` baisse, `min` monte) : `scripts/perf/budget-ratchet.mjs` compare
  `perf-budget.json` à celui de la branche cible (même principe que `scripts/arch/ratchet-shrink-only.mjs`).
- Une régression voulue (nouvelle fonction qui coûte) se négocie : étiquette **`perf-budget-relax`** sur la PR, puis
  relancer le job (l'ajout d'une étiquette ne relance pas la CI). Le relâchement est alors signalé en avertissement.
- Marges : les **tailles** et **recompositions** sont stables, leurs seuils sont serrés (marge 0 à 3 %) ; les **temps**
  sont bruités en CI (machines partagées), leurs seuils ont 30 à 50 % de marge et les valeurs sont des médianes. Les
  tailles du bureau dépendent du JDK de la CI (Temurin) : seuils posés avec 10 % de marge depuis un JDK Ubuntu, à
  resserrer avec la valeur « resserrable » du premier passage en CI.

## Ce qui est mesuré et comment le reproduire

Toutes les commandes se lancent depuis `apps/native`. Sous Linux sans écran, préfixer par
`xvfb-run -a -s "-screen 0 1920x1200x24"` (paquets `xvfb`, `libmpv2`, `ffmpeg`). Les temps mesurés sur un poste chargé
(autres compilations, 4 cœurs partagés) sont bruités : comparer avant/après sur la même machine, plusieurs lancements.

### Tailles

```sh
./gradlew :androidApp:assembleRelease                                   # APK publié (R8)
xvfb-run -a -s "-screen 0 1920x1200x24" ./gradlew :desktopApp:packageReleaseDeb   # app de bureau + .deb
node scripts/perf/sizes.mjs --apk androidApp/build/outputs/apk/release/androidApp-release.apk \
  --app "desktopApp/build/compose/binaries/main-release/app/Laststream Natif" \
  --deb desktopApp/build/compose/binaries/main-release/deb/*.deb
```

- `android.apk.releaseBytes` / `android.apk.dexBytes` : APK publié et son code après R8. Les bibliothèques natives (mpv,
  ffmpeg) font l'essentiel de l'APK ; le dex suit le code Kotlin et ses dépendances.
- `desktop.deb.bytes`, `desktop.dist.appBytes` (app installée), `desktop.dist.runtimeBytes` (Java réduit par jlink),
  `desktop.dist.jarsBytes` ; `desktop.dist.appCdsBytes` (archive AppCDS) est informatif.
- Seuils relevés une fois (décembre 2026, étiquette `perf-budget-relax`) après le portage de dizaines de fonctions du web :
  dex 3,66 → 5,41 Mo (mesuré 5,25 Mo + 3 %), jars de bureau 36,1 → 38,3 Mo (40,2 Mo mesurés, ramenés à ~37,2 Mo en
  retirant du paquet de bureau des dépendances jamais appelées : schéma OpenAPI de Ktor avec kaml et snakeyaml, Material 2
  et son ripple tirés par `compose.desktop`, soit ~3 Mo ; seuil = ~37,2 Mo + 3 %). Le dex grossit avec le code porté
  (le catalogue des collections, `CollectionsData.kt`, y pèse ~130 Ko de chaînes).

### APK publié : R8 et démarrage

- `buildTypes.release` de `androidApp` : `isMinifyEnabled` + `isShrinkResources`, règles dans
  `androidApp/proguard-rules.pro` (pont JNI de libmpv ; kotlinx-serialization, OkHttp, Coil et Compose livrent les leurs ;
  JNA n'existe que sur bureau). Sans `-PlsKeystore`, l'APK release est signé avec la clé de débogage.
- `bash scripts/check-apk-r8.sh androidApp/build/outputs/apk/release/androidApp-release.apk` vérifie sans appareil ce que
  R8 ne doit pas casser : `MainActivity`, `dev.jdtech.mpv.MPVLib` et les méthodes appelées par nom depuis le code natif,
  les sérialiseurs générés du domaine, le profil de référence et ProfileInstaller.
- `./gradlew :androidApp:testDebugUnitTest` : `MainActivityStartTest` (Robolectric) crée l'activité jusqu'au contenu
  Compose. AGP ne lance les tests unitaires que sur la variante debug, et le code réduit par R8 (dex) ne s'exécute que sur
  un appareil : c'est le script ci-dessus qui couvre R8.
- **Profil de référence (Baseline Profile)** : il faudrait un appareil ou un émulateur pour l'enregistrer (Macrobenchmark),
  et les runners de la CI n'ont pas d'accélération KVM utilisable ici. À la place, `androidApp/src/main/baseline-prof.txt`
  liste à la main tout le code de l'app (`app/laststream/**`, quelques milliers de méthodes) ; AGP le fusionne avec les
  profils livrés par Compose/AndroidX dans `assets/dexopt/baseline.prof` (~12 700 entrées) et ProfileInstaller le fait
  compiler par ART à l'installation, Play Store ou non. À remplacer par un profil enregistré sur la box quand un appareil
  sera branché à la CI (module `:baselineprofile` + `androidx.baselineprofile`).

### Démarrage et mémoire du bureau

```sh
xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/perf/desktop-startup.mjs --runs 7 \
  --app "desktopApp/build/compose/binaries/main-release/app/Laststream Natif"
# comparer un réglage JVM sans reconstruire :  … --jvm "-XX:+UseSerialGC"
# comparer avec le paquet sans AppCDS :        … --app "desktopApp/build/compose/binaries/main/app/Laststream Natif"
```

Le script lance la **vraie distribution** (lanceur jpackage + Java réduit embarqué) avec
`-Dlaststream.perf=true -Dlaststream.demo=home` (démo déjà connectée, ouverte sur l'accueil, sans réseau), lit les
repères écrits par `desktopApp/.../DesktopPerf.kt` et chronomètre de l'extérieur, depuis le lancement du processus :

- `desktop.startup.firstFrameMs` : première image Compose dessinée ;
- `desktop.startup.homeMs` : première image de l'accueil rempli (repère `home` de `HomeScreen`) ;
- `desktop.startup.homeCpuMs` : temps CPU consommé jusque-là (tous fils) : bien moins sensible que la durée à une
  machine chargée, c'est le meilleur indicateur d'une régression de démarrage ;
- `desktop.memory.rssMb10s` : mémoire résidente 10 s après le lancement (PSS aussi dans le JSON).

Le premier lancement (caches disque froids) est écarté ; valeurs médianes. Sur Windows, pour un essai manuel :
`set JAVA_TOOL_OPTIONS=-Dlaststream.perf=true` puis lancer l'app depuis une console (`Laststream Natif.exe`) : les repères
s'affichent dans la console.

### Fluidité de l'interface

```sh
./gradlew :ui:desktopTest --tests 'app.laststream.ui.design.UiFluidityTest'      # → ui/build/perf/ui-fluidity.json
./gradlew :ui:desktopTest --tests 'app.laststream.ui.design.UiFluidityTest' -Pperf.trace=1   # trace du focus
```

`UiFluidityTest` pilote l'interface TV (1280×720) à la télécommande comme `NavigationTest` : accueil → bas jusqu'à
« Tendances » → 6 pas à droite, 2 à gauche → rangée suivante, 3 pas → fiche → Retour (focus rendu à la carte). Un
premier passage chauffe la JVM, l'app est recréée, le second passage est mesuré :

- `ui.frame.p50Ms` / `p95Ms` / `p99Ms` : durée de production de chaque image (composition, mise en page, dessin Skia
  logiciel) — le travail du fil d'interface, sans attente de synchro verticale ; le p95 correspond aux images qui suivent
  une touche (mise en page de la rangée, défilement) ;
- `ui.input.p50Ms` : traitement d'une touche (recherche du focus, démarrage des animations) ;
- `ui.recompose.*PerFocusStep` : recompositions par pas de focus horizontal, comptées par `RecompositionProbe`
  (`ui/.../perf/PerfProbe.kt`) dans `FocusableCard` (cartes), les éléments et le corps de `ContentRow`, `HomeScreen` et
  `MainShell`. Attendu aujourd'hui : 4 cartes (l'ancienne et la nouvelle carte focalisée, deux fois chacune), 4 éléments
  de rangée (z-index et décalage des voisines), **0** rangée, accueil ou coque. Un pas de focus qui recompose l'accueil
  ou la coque est une recomposition globale : le seuil `max 0` la bloque.

Les sondes ne coûtent qu'un test de booléen quand elles sont inactives (hors tests).

### Lecteur de bureau (libmpv)

```sh
xvfb-run -a -s "-screen 0 1920x1200x24" ./gradlew :player:desktopTest --tests 'app.laststream.player.mpv.MpvSmokeTest' \
  -Plaststream.mpv.smoke=required          # → player/build/mpv-smoke/mesures-1080p.json (et .txt, captures)
```

Mire H.264 1080p60 lue dans une vraie fenêtre Compose 1920×1080 (voir `player/DESKTOP.md`) : `player.fps1080p60`,
`player.renderCpuMsPerFrame` (CPU de `mpv_render_context_render` : conversion RGB + sous-titres), `player.copyMsPerFrame`
(recopie vers l'image Skia), `player.processCpuPercent1080p60` (processus entier, % d'un cœur ; sous Xvfb la composition
Skia est logicielle, c'est donc un majorant). Débit, CPU de rendu et recopie sont les **médianes de 5 fenêtres d'une
seconde** : une seconde perturbée par un voisin du runner partagé ne fait plus basculer la mesure (moyenne sur 5 s
auparavant : 2,7 à 3,9 ms selon les exécutions pour le même code). En CI le test de fumée est **obligatoire** (libmpv2 et
ffmpeg installés par apt).

## Réglages du bureau retenus (mesurés)

Mesures de ce dépôt (conteneur Linux, 4 cœurs partagés avec une autre compilation, Xvfb sans GPU), 5 à 7 lancements,
médianes. Les temps absolus d'un vrai PC seront meilleurs ; ce sont les écarts qui comptent.

| Réglage | Accueil affiché | CPU jusqu'à l'accueil | RSS à 10 s | Décision |
|---|---:|---:|---:|---|
| Paquet par défaut (sans archive CDS du tout) | 1 817 ms | 3 200 ms | 272 Mo | — |
| **AppCDS** (`createReleaseDistributable`) | **963 ms** | **1 710 ms** | 247 Mo | **retenu** : −47 % |
| AppCDS + `-XX:+UseSerialGC` | 1 027 ms | 1 680 ms | 234 Mo | non : pas de gain de temps, pauses plus longues à terme |
| AppCDS + `-XX:+UseParallelGC` | 987 ms | 1 640 ms | 234 Mo | non : idem |
| AppCDS + `-XX:TieredStopAtLevel=1` | 1 039 ms | 1 190 ms | 198 Mo | non : pas plus rapide à l'écran, et sans C2 les images longues de l'interface et du lecteur coûteraient plus |

**AppCDS** : le Java réduit par jlink n'avait même pas l'archive CDS de base du JDK. Les paquets *release*
(`createReleaseDistributable`, `packageReleaseDeb`, `packageReleaseExe`, `packageReleaseMsi`, `packageReleaseDmg`) utilisent
`buildTypes.release.aot { mode = AotMode.AppCdsPrebuild }` de Compose : le Java embarqué reçoit l'archive de base
(`lib/runtime/lib/server/classes.jsa`), puis Compose lance l'app une fois au build (`-Dcompose.aot.training-run=true` :
`DesktopPerf` ouvre l'accueil de la démo et quitte 3 s plus tard) pour enregistrer les classes du démarrage dans
`lib/app/app.jsa`, et ajoute `-XX:SharedArchiveFile=$APPDIR/app.jsa` au lanceur. L'archive suit l'app quand elle est
installée ailleurs (vérifié en déplaçant le dossier). Coût : +66 Mo installés, +14 Mo pour le `.deb` (60,7 → 74,8 Mo).
Le build release lance l'app : il faut un écran (Xvfb sous Linux ; les runners Windows et macOS en ont un). ProGuard
reste coupé sur bureau (JNA et la sérialisation demanderaient des règles, sans gain au démarrage).

> Les paquets non release (`packageDeb`, `packageExe` du job `windows`) n'ont **pas** l'archive. Pour livrer le gain sous
> Windows, construire `packageReleaseExe` / `packageReleaseMsi`.

**Rendu GPU (Skiko)** : Skiko choisit Direct3D 12 sous Windows, Metal sous macOS, OpenGL sous Linux, et se replie sur un
rendu logiciel si le pilote refuse. Pour le voir :

- dans l'app : **Réglages › Cet appareil › À propos › Rendu graphique** (`Direct3D 12 (GPU)`, `OpenGL (GPU)`,
  `Metal (GPU)` ou `Logiciel (…) : pas d'accélération GPU`) ;
- en mode mesure : ligne `laststream-perf-info render-api …` sur la sortie standard, reprise dans le JSON du démarrage
  (`desktop.renderApi`) ; sous Xvfb (CI) c'est `SOFTWARE_FAST`, normal sans GPU ;
- forcer un moteur pour un essai : `-Dskiko.renderApi=OPENGL|DIRECT3D|METAL|SOFTWARE` (par `JAVA_TOOL_OPTIONS`).

## Reste à mesurer sur de vraies machines

- **PC Windows** (Intel/AMD avec GPU intégré, disque dur et SSD) : démarrage de `packageReleaseExe` à froid (premier
  lancement après redémarrage) et à chaud, « Rendu graphique » = Direct3D 12, charge CPU du lecteur en 1080p24/60 et en
  plein écran 4K avec D3D11VA.
- **Box Google TV 2 Go** : temps jusqu'à l'accueil (APK release avec profil de référence, puis sans, via
  `adb shell cmd package compile -r bg-dexopt` / `-m verify -f`), mémoire (`adb shell dumpsys meminfo com.laststream.app`)
  en navigation et en lecture, images perdues (`adb shell dumpsys gfxinfo com.laststream.app`) pendant le parcours de
  `UiFluidityTest` fait à la télécommande. Enregistrer alors un vrai profil de référence.
