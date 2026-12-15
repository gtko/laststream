# Lecteur bureau (Windows, macOS, Linux) : libmpv par JNA

Implémentation de `PlayerEngine` / `VideoSurface` pour la JVM (Compose Desktop, Skia/Skiko), dans
`src/desktopMain/kotlin/app/laststream/player/`. Le contrat commun (`commonMain/.../PlayerEngine.kt`) n'a pas changé.

| Fichier (`mpv/`) | Rôle |
|---|---|
| `MpvLib.kt` | Binding JNA de l'API client (`client.h`) et de l'API de rendu (`render.h`), constantes vérifiées sur mpv 0.37. Chaînes en UTF-8. |
| `MpvLoader.kt` | Recherche de libmpv : à côté de l'app, puis le système. Refuse une API < 2.0 (mpv < 0.35). |
| `MpvOptions.kt` | Options d'initialisation, étapes d'un chargement (`start`, `alang`/`slang`, en-têtes HTTP, `loadfile`), `sub-add`. Pur. |
| `TrackSelection.kt` | Lecture de `track-list` (JSON de mpv), équivalences ISO 639-1/639-2, choix audio/sous-titres. Pur. |
| `MpvState.kt` | Propriétés mpv → `PlayerState` ; géométrie (taille de rendu, ajustement, pas de ligne). Pur. |
| `SwVideoRenderer.kt` | Rendu vidéo (voir plus bas), fil `mpv-rendu`. |
| `MpvPlayerEngine.kt` | Le lecteur : commandes asynchrones, fil `mpv-evenements`, `StateFlow<PlayerState>`, `PlayerEvent`. Plus `UnavailablePlayerEngine` quand libmpv manque. |

## Image vidéo sous l'interface Compose : choix

Exigences : commandes Compose par-dessus la vidéo, pas de déchirure, 1080p fluide sur un PC moyen avec décodage
matériel, redimensionnement et plein écran corrects, sur les trois systèmes.

### 1. API de rendu OpenGL de mpv dans une texture partagée avec Skia — écartée pour l'instant
La voie « idéale » (zéro recopie, interop hwdec directe, mise à l'échelle par mpv sur le GPU), mais :
- Skiko ne dessine en OpenGL que sous Linux par défaut : **Direct3D 12 sous Windows, Metal sous macOS**. Il faudrait forcer
  `skiko.renderApi=OPENGL` partout (OpenGL déprécié sur macOS, pilotes OpenGL Windows inégaux), donc dégrader toute l'interface.
- Compose ne publie pas le `DirectContext` ni le contexte GL de Skiko, ni le fil où il est courant : il faudrait passer par
  des API internes (`SkiaLayer`, redrawers) qui changent d'une version de Compose à l'autre, créer un contexte GL partagé à la
  main (WGL/CGL/GLX/EGL par JNA) et synchroniser deux producteurs sur la même texture.
- Invérifiable ici (Xvfb sans GPU) et risqué : c'est exactement le type de code qui marche chez le développeur et casse
  chez un utilisateur sur trois.

### 2. Fenêtre native mpv (`wid`) dans un composant AWT lourd — écartée
C'est ce que fait la coque Tauri sous Windows (`apps/tauri/src-tauri/src/player/video.rs` : fenêtre enfant `STATIC` + `wid`,
webview transparente au-dessus). En Compose Desktop :
- un composant lourd (`Canvas` AWT dans un `SwingPanel`) passe **toujours au-dessus** de Compose ; le mode d'interop
  « blending » (`compose.interop.blending`) ne marche qu'avec des composants Swing légers ;
- il faudrait donc une seconde fenêtre Compose transparente, sans bord, collée sur la fenêtre vidéo et tenue à jour à chaque
  déplacement, redimensionnement, plein écran, changement d'écran, focus, Alt+Tab… (c'est ce que fait Tauri, avec ses bugs) ;
- sous macOS, un `Canvas` AWT n'a pas de `NSView` propre (rendu par calques) : `wid` n'y est pas utilisable proprement,
  Tauri passe d'ailleurs par l'API de rendu OpenGL sur macOS et Linux.

### 3. API de rendu logicielle (`MPV_RENDER_API_TYPE_SW`) vers une image Skia — **retenue**
Fonctionnement (`SwVideoRenderer`) :
1. mpv signale une image due (rappel de mise à jour) ; le fil `mpv-rendu` se réveille, appelle `mpv_render_context_update`.
2. `mpv_render_context_render` dessine l'image **déjà à la bonne heure** (mpv bloque jusqu'à l'heure d'affichage : le
   cadencement et la synchro audio restent ceux de mpv), sous-titres libass compris, en `rgb0` dans un tampon Skia
   (`RGB_888X`, pointeur et pas de ligne alignés sur 64 octets pour les chemins SIMD de mpv).
3. Le tampon est recopié dans une `Image` Skia immuable (une recopie mémoire) et confié à l'interface par une référence
   atomique ; un compteur d'images (état Compose) invalide **le seul dessin** de la surface, pas de recomposition.
4. `VideoSurface` dessine l'image dans son `drawBehind`, centrée, aux proportions ; Skia l'envoie au GPU et l'agrandit
   (filtre de Mitchell quand on agrandit, linéaire sinon).

Pourquoi :
- **Commandes par-dessus** : la vidéo est un dessin Compose comme un autre ; transparence, flou, animations, menus et
  popups marchent sans aucune astuce, sur les trois systèmes et quel que soit le moteur de Skiko (D3D12, Metal, OpenGL,
  logiciel).
- **Pas de déchirure** : l'interface ne voit que des images complètes, présentées par Skiko avec la synchro verticale.
- **Redimensionnement / plein écran** : la taille de rendu suit `onSizeChanged` (pixels physiques, HiDPI compris). Elle
  n'excède **jamais** la taille de la vidéo : en plein écran 4K, mpv dessine en 1080p et le GPU agrandit ; dans une petite
  fenêtre, mpv dessine directement petit (moins de conversion et de recopie). Une image en pause est redessinée à la
  nouvelle taille.
- **Décodage matériel** : `hwdec=auto-copy-safe` (D3D11VA/DXVA2, VideoToolbox, VAAPI/NVDEC avec recopie). Le moteur
  logiciel ne lit pas une surface GPU : `auto-safe` choisirait une méthode sans recopie, inutilisable ici, et retomberait
  sur le décodage logiciel. La recopie (~3 Mo par image 1080p en NV12) coûte bien moins que le décodage HEVC/AV1 qu'elle évite.
- Code court, sans API interne de Compose, entièrement testé ici (voir le test de fumée).

Prix à payer : conversion YUV→RGB sur le CPU (swscale/zimg), une recopie de ~8 Mo par image 1080p, puis l'envoi de la
texture au GPU par Skia. Mesuré ci-dessous : supportable en 1080p60, confortable en 1080p24/30.
Au-delà (4K HDR), il faudra la voie 1 : la frontière est propre (le reste du code ne voit que des `Image` Skia),
on pourra remplacer `SwVideoRenderer` par un rendu OpenGL de mpv dans un contexte hors écran + relecture (PBO), ou par
une texture partagée avec Skiko si Compose finit par l'exposer.

### Mesures (test de fumée, conteneur Linux)

Conditions **défavorables** : 4 cœurs partagés avec d'autres tâches, **aucun GPU** (Xvfb ; Skiko en rendu logiciel, donc
la composition de l'image 1080p par Skia se fait elle aussi sur le CPU), **décodage logiciel** (pas de hwdec possible).
Vidéo H.264 1080p **60 i/s** (cas le plus lourd), fenêtre 1920×1080 :

| Mesure | Valeur |
|---|---|
| Images affichées | 300 en 5 s (60,0 i/s, aucune perdue) |
| `mpv_render_context_render`, temps CPU | 2,1 ms / image (conversion RGB + sous-titres) |
| Recopie vers l'image Skia | 1,3–1,5 ms / image |
| Fil `mpv-rendu` au total | ~23 % d'un cœur à 60 i/s (≈ 9 % à 24 i/s) |
| Fil d'interface (EDT) | ~62 % d'un cœur : composition **logicielle** de Skia, propre à Xvfb ; sur un vrai PC c'est le GPU qui compose, l'EDT n'envoie que la texture |
| Processus entier | ~135 % d'un cœur avec rendu, ~18 % sans (surface retirée) |
| Pire image (rendu + recopie) | ~18 ms, dont l'attente volontaire de l'heure d'affichage |

Conclusion : sur un PC moyen (4 cœurs, GPU intégré récent, décodage matériel), le coût du rendu logiciel est de l'ordre de
10 % d'un cœur pour un film en 1080p24 et 25 % en 1080p60 ; la composition et l'agrandissement plein écran passent par le
GPU. À vérifier sur une vraie machine Windows / Mac (voir la fin).

## Événements et état

- Fil `mpv-evenements` : `mpv_wait_event` en boucle. Propriétés observées : `time-pos`, `duration`, `pause`,
  `paused-for-cache`, `seeking`, `demuxer-cache-duration`, `volume`, `mute`, `speed`, `dwidth`, `dheight`, `track-list`
  (en chaîne : mpv la sérialise en JSON). `buffering` = attente du cache ou recherche en cours.
- `started` passe à vrai à la première image du fichier. `PlayerEvent.Ended` à la fin naturelle (`END_FILE` EOF),
  `PlayerEvent.Error` sur `END_FILE` en erreur (message de `mpv_error_string`) ou si libmpv manque.
- Commandes toujours asynchrones (`mpv_command_async`, propriétés par `set`) : le fil de l'interface n'attend jamais mpv.
- Chargement : `start`, `alang`/`slang` (langues étendues : `fr` → `fr,fre,fra`), en-têtes HTTP (`User-Agent` et `Referer`
  dans leurs options dédiées, les autres un par un par `change-list http-header-fields append`, retours à la ligne retirés),
  puis `loadfile`. À `FILE_LOADED`, `TrackSelection.choose` fixe `aid`/`sid` :
  audio dans la première langue préférée présente ; sous-titres complets dans la langue préférée si l'audio n'y est pas
  déjà, sinon seulement une piste « forcée » dans la langue de l'audio.
- Sous-titres externes (`addExternalSubtitle`) : mis de côté jusqu'à l'ouverture du fichier, puis `sub-add` ; choisis
  d'office s'ils sont dans la première langue de sous-titres demandée.
- `release()` respecte l'ordre imposé par mpv : contexte de rendu libéré, fil d'événements sorti, puis `mpv_terminate_destroy`.

## Distribution

La tâche `:desktopApp:stageLibmpv` remplit `desktopApp/build/mpv-resources/<os>-<arch>/`, déclaré comme
`appResourcesRootDir` du paquet Compose ; à l'exécution, `compose.application.resources.dir` y pointe et `MpvLoader` y
cherche libmpv en premier (puis le dossier du lanceur jpackage, le dossier courant, enfin le système).

- **Windows** : mêmes fichiers que la coque Tauri, en Git LFS : `apps/tauri/mpv/libmpv-2_x64.zip` (on en extrait
  `libmpv-2.dll`, comme `.github/workflows/tauri-release.yml`) et `apps/tauri/mpv/arm64/libmpv-2.dll`.
  En CI : `git lfs pull --include="apps/tauri/mpv/libmpv-2_x64.zip,apps/tauri/mpv/arm64/libmpv-2.dll"` (avec le jeton,
  comme dans `tauri-release.yml`) avant `./gradlew :desktopApp:packageMsi` / `packageExe`. Sous Windows, construire un
  paquet sans la DLL échoue ; ailleurs, un simple avertissement. Chemins surchargeables :
  `-Plaststream.mpv.windowsZip=…`, `-Plaststream.mpv.windowsArm64Dll=…` ; `-Plaststream.mpv.strict` rend la DLL obligatoire.
- **macOS** : si `brew install mpv dylibbundler` est fait sur la machine de build, la tâche lance
  `apps/tauri/scripts/stage-mpv-macos.sh` (copie de libmpv et de ses dépendances, noms en `@rpath/…`, signature ad hoc),
  ajoute à chaque bibliothèque un rpath `@loader_path` (ici libmpv est ouverte par chemin depuis les ressources, pas liée à
  l'exécutable comme dans Tauri) et les place dans `macos-<arch>/`. Sans Homebrew : l'app dépend de `brew install mpv`
  (MpvLoader regarde `/opt/homebrew/lib` et `/usr/local/lib`).
- **Linux** : bibliothèque du système. Le `.deb` produit par `packageDeb` reçoit `Depends: …, libmpv2` (jpackage ne voit
  pas une bibliothèque ouverte par `dlopen`) : vérifié ici, `apt` l'installera. Il faut mpv ≥ 0.35 (Ubuntu 24.04,
  Debian 12 et plus récents ; Ubuntu 22.04 n'a que libmpv1).

## Tests

```sh
cd apps/native
./gradlew :player:desktopTest                                   # logique pure ; test de fumée ignoré sans écran/libmpv/ffmpeg
xvfb-run -a -s "-screen 0 1920x1200x24" ./gradlew :player:desktopTest -Plaststream.mpv.smoke=required
```

- Logique pure : `MpvOptionsTest`, `MpvLoaderTest`, `TrackSelectionTest`, `LanguagesTest`, `StateReducerTest`,
  `VideoGeometryTest`.
- `MpvSmokeTest` (bout en bout) : génère une mire 1080p60 de 12 s avec ffmpeg, la lit dans une vraie fenêtre Compose
  960×540 avec une barre Compose par-dessus, ajoute un sous-titre externe ; vérifie durée, taille, pistes, choix du
  sous-titre, avancée de la position, capture d'écran non noire et variée avec la barre visible par-dessus ; agrandit la
  fenêtre à 1920×1080 (rendu 1080p), mesure, puis attend `Ended`. Captures et mesures dans
  `player/build/mpv-smoke/` (`capture-*.png`, `mesures-1080p.txt`).
- Dans les tests, Skiko est forcé en rendu logiciel (pas de GPU sous Xvfb) : sinon il essaie GLX sur l'écran d'AWT, et
  la sortie de la JVM pouvait se bloquer (destructeur de libGLX, chargée par libmpv, contre le verrou X d'AWT).

## Reste à vérifier sur de vraies machines

- **Windows** (x64 et arm64) : chargement de `libmpv-2.dll` depuis les ressources du MSI/EXE, D3D11VA en `-copy`,
  charge CPU en 1080p24/60 et en plein écran 4K, Skiko en Direct3D 12 ; URL et chemins accentués (UTF-8 imposé à JNA).
- **macOS** (Apple Silicon) : la préparation Homebrew → `macos-arm64/` (rpath `@loader_path`, signature et notarisation
  avec l'identité du paquet), VideoToolbox en `-copy`, Skiko en Metal, écran Retina.
- **Linux de bureau** (X11 et Wayland, GPU réel) : VAAPI/NVDEC en `-copy`, Skiko en OpenGL ; surveiller un éventuel
  blocage à la fermeture de l'app (même cause GLX/X11 que dans les tests ; parade : `Runtime.halt` après `release()`).
- Flux HTTP réels avec en-têtes (débrideurs), reconnexion, sous-titres externes distants, changement de piste en cours de
  lecture, enchaînement de plusieurs `load` sur le même lecteur.
