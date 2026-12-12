<p align="center">
  <img src="docs/images/banniere.jpg" alt="Laststream : vos films et séries, pour toute la famille" width="100%">
</p>

<h3 align="center">Le media center de toute la famille</h3>

<p align="center">
  Plex, Jellyfin, Emby, votre NAS, les extensions au format Stremio et la TV en direct<br>
  réunis dans un seul accueil façon cinéma, sur tous les écrans de la maison.
</p>

<p align="center">
  <a href="https://app.laststream.app"><b>Ouvrir l'app en ligne</b></a> ·
  <a href="https://laststream.app">Site</a> ·
  <a href="https://github.com/gtko/laststream/releases/latest">Télécharger</a> ·
  <a href="#installer-chez-soi-en-une-commande">Installer chez soi</a> ·
  <a href="https://laststream.app/guides/">Guides</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/gtko/laststream/releases/latest"><img src="https://img.shields.io/github/v/release/gtko/laststream?label=version&color=ff5a36" alt="Dernière version"></a>
  <img src="https://img.shields.io/badge/plateformes-Windows%20·%20macOS%20·%20Linux%20·%20Android%20·%20LG%20webOS%20·%20Web-1f1d29" alt="Plateformes">
  <img src="https://img.shields.io/badge/langues-60-1f1d29" alt="60 langues">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-1f1d29" alt="AGPL-3.0"></a>
</p>

---

<p align="center">
  <a href="https://laststream.app/assets/demo/demo-fr.mp4">
    <img src="docs/images/demo.gif" alt="Démonstration de Laststream (cliquer pour la vidéo complète avec le son)" width="720">
  </a>
  <br>
  <sub>▶ <a href="https://laststream.app/assets/demo/demo-fr.mp4">Vidéo de présentation complète (48 s, FR)</a> · <a href="https://laststream.app/assets/demo/demo-en.mp4">English version</a></sub>
</p>

## Pourquoi Laststream

Vos films sont sur un Plex, vos séries sur un Jellyfin, des vidéos sur le NAS, la TV dans une playlist M3U… et chacun
dans la maison a sa propre app. Laststream rassemble tout dans **un seul accueil**, avec un profil par personne, la
reprise synchronisée entre les écrans et la lecture de la meilleure source disponible.

> Laststream n'héberge, ne fournit ni n'installe aucun contenu ni aucune extension : chaque compte ajoute lui-même les
> sources qu'il utilise.

<table>
  <tr>
    <td width="50%"><img src="docs/images/accueil.jpg" alt="Accueil façon cinéma"></td>
    <td width="50%"><img src="docs/images/fiche.jpg" alt="Fiche d'un titre"></td>
  </tr>
  <tr>
    <td align="center"><b>Un accueil façon cinéma</b><br><sub>Affiche à la une, rangées, bandes-annonces, collections, Top 10</sub></td>
    <td align="center"><b>Chaque titre clairement présenté</b><br><sub>Sources triées par langue, qualité et taille, lecture de la meilleure</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/enfants.jpg" alt="Profil enfant"></td>
    <td><img src="docs/images/tv.jpg" alt="Mode TV"></td>
  </tr>
  <tr>
    <td align="center"><b>Un profil par personne</b><br><sub>Profil enfant protégé par un code et filtré par âge</sub></td>
    <td align="center"><b>Mode TV</b><br><sub>Navigation à la télécommande sur Android TV et LG webOS</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/images/mobile.jpg" alt="Laststream sur téléphone" width="820"></p>

### Fonctions

| | |
| --- | --- |
| 🎬 **Toutes vos sources** | Plex (connexion par code), Jellyfin, Emby, dossiers réseau et NAS, extensions au format Stremio, classiques du domaine public |
| 📺 **TV** | Chaînes en direct (M3U + guide XMLTV) et chaînes gratuites, émissions et replay réunis dans un espace façon télé connectée |
| ▶️ **Lecteur intégré** | mpv sur ordinateur et Android, lecteur du navigateur sur le web ; pistes audio, sous-titres, image dans l'image, mini-lecteur, passer l'intro et le générique, mode nuit audio, image améliorée (Anime4K, vieux films) |
| 🗨️ **Sous-titres** | Synchro automatique sur les voix, sous-titres karaoké avec traduction dessous et carnet de mots, recherche d'une scène par une réplique |
| ⏸️ **En pause** | « Qui est à l'écran ? » : acteurs et personnages reconnus sur l'appareil, filmographie, anecdotes à la demande |
| 👨‍👩‍👧 **Toute la famille** | Profils, profil enfant protégé par un code, floutage local des scènes sensibles (option par profil), règles de langue par profil, reprise et listes synchronisées, téléchargements hors ligne |
| 🧭 **Choisir quoi regarder** | Accueil éditorialisé (sélection de la semaine, sorties), recommandations expliquées, recherche par description, « Choisir pour moi » seul ou à plusieurs, « À regarder plus tard » synchronisé avec Trakt et Simkl |
| 🍿 **Ensemble** | Amis, messages, bibliothèques partagées, watch party synchronisée (invités sans compte), forum avec séances programmées, clip de 15 s à partager |
| ✨ **Et aussi** | « Précédemment » sans spoiler avant de reprendre une série, heure de fin, rétrospective de l'année, calendrier des sorties, thèmes, 60 langues d'interface |

<table>
  <tr>
    <td width="50%"><img src="docs/images/serveurs.jpg" alt="Serveurs de médias : Plex, Jellyfin, Emby, dossiers"></td>
    <td width="50%"><img src="docs/images/watch-party.jpg" alt="Watch party programmée sur le forum"></td>
  </tr>
  <tr>
    <td align="center"><b>Vos serveurs de médias</b><br><sub>Plex, Jellyfin, Emby ou un dossier de votre NAS</sub></td>
    <td align="center"><b>Watch party</b><br><sub>Une séance programmée, chacun lit sa propre source, en synchro</sub></td>
  </tr>
</table>

## Deux façons de l'utiliser

| | ☁️ **Offre cloud** (bientôt) | 🏠 **Chez soi**, sur votre serveur |
| --- | --- | --- |
| Installation | Rien à installer | Une commande Docker ([voir plus bas](#installer-chez-soi-en-une-commande)) |
| Mises à jour | Automatiques | `docker compose up -d --build` |
| Disponible | Partout, sur un nombre d'écrans illimité, même PC éteint | Tant que votre serveur tourne |
| Prix | Bientôt | Gratuit |

Les apps (Windows, macOS, Linux, Android, LG) peuvent pointer vers votre propre serveur dans leurs réglages.

## Télécharger les apps

| Plateforme | Fichier | |
| --- | --- | --- |
| 🪟 Windows 10 et 11 | `.setup.exe` | mises à jour automatiques |
| 🍎 macOS 11+ (Apple Silicon et Intel) | `.dmg` | |
| 🐧 Linux 64 bits | `.AppImage` ou `.deb` | mises à jour automatiques (AppImage) |
| 🤖 Android 7+ (téléphone, tablette, Android TV) | `.apk` | mise à jour en un tap |
| 📺 TV et projecteurs LG (webOS 23+) | `.ipk` | installation en mode développeur, voir [apps/webos](apps/webos/README.md) |
| 🌐 Navigateur, iPhone, iPad | aucun | [app.laststream.app](https://app.laststream.app), installable sur l'écran d'accueil |

Tous les fichiers sont joints à la [dernière release](https://github.com/gtko/laststream/releases/latest).

## Installer chez soi en une commande

Il faut seulement [Docker](https://docs.docker.com/get-docker/). Sur votre serveur, NAS ou PC :

```bash
git clone --depth 1 https://github.com/gtko/laststream && cd laststream && docker compose up -d
```

Ouvrez ensuite **http://localhost:7000** (ou `http://<adresse-du-serveur>:7000` depuis un autre appareil), cliquez sur
« J'ai un lien d'invitation » puis « C'est le premier compte de ce serveur » : ce premier compte est le propriétaire.
Invitez ensuite vos proches depuis l'app.

<details>
<summary><b>Sans cloner le dépôt</b> (Docker seul)</summary>

```bash
docker build -t laststream https://github.com/gtko/laststream.git#main
docker run -d --name laststream --restart unless-stopped -p 7000:7000 -v laststream-data:/data laststream
```

</details>

<details>
<summary><b>Mettre à jour, sauvegarder, exposer sur Internet</b></summary>

- **Mettre à jour** : `git pull && docker compose up -d --build`.
- **Sauvegarder** : tout est dans le volume `laststream-data` (base SQLite et clé de chiffrement `.env` générée au premier
  démarrage). Gardez la clé : sans elle, les configurations chiffrées deviennent illisibles.
- **Exposer sur Internet** : placez le serveur derrière un reverse proxy en https (Caddy, Traefik, Nginx) et décommentez
  `LASTADDON_PUBLIC_URL` et `LASTADDON_TRUST_PROXY` dans [`docker-compose.yml`](docker-compose.yml).

Le guide complet est dans [docs/auto-hebergement.md](docs/auto-hebergement.md), et toutes les variables dans
[services/core/README.md](services/core/README.md#variables-denvironnement).

</details>

Sans Docker : Node.js 22.13 ou plus récent suffit, voir [docs/auto-hebergement.md](docs/auto-hebergement.md#sans-docker).

## Guides

Des pas-à-pas illustrés sont sur [laststream.app/guides](https://laststream.app/guides/) :

- [Créer un profil](https://laststream.app/guides/creer-un-profil/) et [un profil enfant](https://laststream.app/guides/profil-enfant/)
- [Ajouter une source (extension Stremio)](https://laststream.app/guides/ajouter-une-source/) et [importer sa bibliothèque Stremio](https://laststream.app/guides/importer-stremio/)
- [Configurer la TV en direct (playlist M3U)](https://laststream.app/guides/tv-en-direct/)
- [Sous-titres et langues](https://laststream.app/guides/sous-titres-et-langues/) · [Lecture confort](https://laststream.app/guides/lecture-confort/)
- [Inviter un proche](https://laststream.app/guides/inviter-un-proche/) · [Ajouter des amis](https://laststream.app/guides/ajouter-des-amis/) · [Partager sa bibliothèque](https://laststream.app/guides/partager-sa-bibliotheque/)
- [Lancer une watch party](https://laststream.app/guides/watch-party/) · [Nettoyer ses recommandations](https://laststream.app/guides/nettoyer-recommandations/)

## Contribuer

### Organisation du dépôt

| Dossier | Contenu | Mise en production |
| --- | --- | --- |
| [`apps/web`](apps/web) | Interface (Vite, TypeScript et JavaScript) | servie par `services/core` |
| [`apps/tauri`](apps/tauri/README.md) | App Tauri : Windows, macOS, Linux, Android (lecteur mpv) | release automatique `vX.Y.Z` |
| [`apps/webos`](apps/webos/README.md) | App TV et projecteurs LG (`.ipk`) | release automatique `vX.Y.Z` |
| [`apps/site`](apps/site/README.md) | Site vitrine [laststream.app](https://laststream.app) et guides | Workers Builds (`laststream-www`) |
| [`services/core`](services/core/README.md) | Serveur : API, comptes, salons, sert l'interface (Node ou Cloudflare Worker) | Workers Builds (`lastaddon-core`) |
| [`services/edge`](services/edge/README.md) | Worker `app.laststream.app` : APK et installeurs depuis les releases | Workers Builds |
| [`packages/protocol`](packages/protocol/README.md) | `@laststream/protocol` : types partagés interface et serveur | dépendance locale |

### Lancer en développement

Le dépôt est un espace de travail [Bun](https://bun.sh) (Node.js 22.13 ou plus récent reste requis pour lancer le serveur).

```bash
git clone https://github.com/gtko/laststream && cd laststream
bun install                                   # installe tout et active le hook pre-commit
(cd services/core && bun run dev)             # serveur sur http://localhost:7000
(cd apps/web && bun run dev)                  # interface sur http://localhost:8080
```

Les binaires libmpv de Windows (`apps/tauri/mpv`) sont en Git LFS : `git lfs install` avant de cloner pour l'app Tauri,
ou `GIT_LFS_SKIP_SMUDGE=1 git clone …` pour s'en passer.

### Vérifications

La qualité du code est tenue par des règles déterministes, pas par des consignes écrites : chaque règle est un test qui
fait échouer la CI.

| Commande (à la racine) | Ce qu'elle vérifie |
| --- | --- |
| `bun run lint` | oxlint sur tout le dépôt, avertissements bloquants |
| `bun run typecheck` · `bun run test` | types et tests de chaque projet |
| `bun run check:arch` | garde-fous d'architecture : les [10 concepts](scripts/arch) (domaines, fonctions courtes, contrats typés, hexagonal, cœur pur, CQRS, TDD, pyramide de tests, mutation, preuve formelle) |
| `bun run check:concepts` | tableau de bord des 10 concepts |

Les exceptions existantes sont gelées dans [`scripts/arch/baselines.json`](scripts/arch/baselines.json) : en PR, elles
peuvent seulement diminuer. Le hook pre-commit (oxlint + garde-fous, quelques secondes) refait ces contrôles avant chaque
commit. Chaque projet garde aussi ses scripts propres (`knip`, `i18n:check`, `test:workers`…), lancés par la CI quand
son dossier change.

### Releases

Une release part chaque jour à 9 h (heure de Paris) s'il y a eu des commits sur `main` depuis la précédente
(`.github/workflows/release.yml`) : version patch montée (labels `release:minor`, `release:major` sur une PR, ou
`release:skip` pour qu'elle ne compte pas), `CHANGELOG.md`, tag `vX.Y.Z`, builds Tauri pour toutes les plateformes, APK
Android, Google Play et paquet LG, puis release GitHub. Release immédiate à la main :
`gh workflow run release.yml --repo gtko/laststream --ref main`. Le détail (reprise d'une release, secrets
requis, réglages du dépôt) est dans [docs/releases.md](docs/releases.md).

## Licence

Laststream est un logiciel libre, sous [licence publique générale GNU Affero v3.0](LICENSE) (AGPL-3.0-only) : vous pouvez
l'utiliser, l'étudier, le modifier et le partager ; si vous faites tourner une version modifiée comme service en ligne,
vous devez en proposer le code source à ses utilisateurs.
