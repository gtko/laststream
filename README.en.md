<p align="center">
  <img src="docs/images/banniere.jpg" alt="Laststream" width="100%">
</p>

<h3 align="center">The media center for the whole family</h3>

<p align="center">
  Plex, Jellyfin, Emby, your NAS, Stremio-compatible add-ons and live TV<br>
  in one cinema-style home screen, on every screen in the house.
</p>

<p align="center">
  <a href="https://app.laststream.app"><b>Open the hosted app</b></a> ·
  <a href="https://app.laststream.app/?demo=1">Try the demo, no account needed</a> ·
  <a href="https://laststream.app/en/">Website</a> ·
  <a href="https://github.com/gtko/laststream/releases/latest">Download</a> ·
  <a href="#self-host-with-one-command">Self-host</a> ·
  <a href="README.md">Version française</a>
</p>

<p align="center">
  <a href="https://github.com/gtko/laststream/releases/latest"><img src="https://img.shields.io/github/v/release/gtko/laststream?label=version&color=ff5a36" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20·%20macOS%20·%20Linux%20·%20Android%20·%20LG%20webOS%20·%20Web-1f1d29" alt="Platforms">
  <img src="https://img.shields.io/badge/languages-60-1f1d29" alt="60 languages">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1f1d29" alt="AGPL-3.0"></a>
</p>

---

<p align="center">
  <a href="https://laststream.app/assets/demo/demo-en.mp4">
    <img src="docs/images/demo.gif" alt="Laststream demo (click for the full video with sound)" width="720">
  </a>
  <br>
  <sub>▶ <a href="https://laststream.app/assets/demo/demo-en.mp4">Full 48-second video</a></sub>
</p>

## Why Laststream

Movies on a Plex, shows on a Jellyfin, home videos on the NAS, TV in an M3U playlist… and everyone in the house uses a
different app. Laststream brings it all into **one home screen**, with a profile for each person, progress that follows
you from the TV to the phone, and the best available source played automatically.

> Laststream hosts no content and ships no add-on: every account adds the sources it uses.

<table>
  <tr>
    <td width="50%"><img src="docs/images/accueil.jpg" alt="Cinema-style home screen"></td>
    <td width="50%"><img src="docs/images/fiche.jpg" alt="Title page"></td>
  </tr>
  <tr>
    <td align="center"><b>A cinema-style home</b><br><sub>Hero spotlight, rows, trailers, collections, Top 10</sub></td>
    <td align="center"><b>Every title, clearly presented</b><br><sub>Sources ranked by language, quality and size; the best one plays</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/enfants.jpg" alt="Kids profile"></td>
    <td><img src="docs/images/tv.jpg" alt="TV mode"></td>
  </tr>
  <tr>
    <td align="center"><b>A profile for everyone</b><br><sub>PIN-locked kids profile, filtered by age rating</sub></td>
    <td align="center"><b>TV mode</b><br><sub>Remote-control navigation on Android TV and LG webOS</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/images/mobile.jpg" alt="Laststream on a phone" width="820"></p>

### Features

| | |
| --- | --- |
| 🎬 **All your sources** | Plex (PIN sign-in), Jellyfin, Emby, network folders and NAS, Stremio-compatible add-ons, live TV (M3U + XMLTV guide), public-domain classics |
| ▶️ **Built-in player** | Audio tracks, subtitles, picture-in-picture, mini player; mpv on desktop, libVLC on Android |
| 👨‍👩‍👧 **For the whole family** | Profiles, kids profile, progress and lists synced across devices, offline downloads |
| 🍿 **Together** | Friends, messages, shared libraries, synced watch parties (guests need no account), forum with scheduled screenings |
| ✨ **And more** | Daily picks per profile, release calendar, stats, themes, 60 interface languages |

<table>
  <tr>
    <td width="50%"><img src="docs/images/serveurs.jpg" alt="Media servers: Plex, Jellyfin, Emby, folders"></td>
    <td width="50%"><img src="docs/images/watch-party.jpg" alt="Scheduled watch party"></td>
  </tr>
  <tr>
    <td align="center"><b>Your media servers</b><br><sub>Plex, Jellyfin, Emby or a folder on your NAS</sub></td>
    <td align="center"><b>Watch parties</b><br><sub>Schedule a screening; everyone plays their own source, in sync</sub></td>
  </tr>
</table>

<sub>Screenshots show the French interface; it is translated into 60 languages.</sub>

## Two ways to use it

| | ☁️ **Hosted** at [app.laststream.app](https://app.laststream.app) | 🏠 **Self-hosted**, on your server |
| --- | --- | --- |
| Setup | None: create an account and go | One Docker command ([below](#self-host-with-one-command)) |
| Updates | Automatic, a new release with every change | `docker compose up -d --build` |
| Availability | Everywhere, even when your PC is off | While your server runs |
| Price | **€24 a year** (€2 a month) for the whole household, 48-hour trial for €0.50, no ads | Free, no subscription |

The hosted service is the easiest way in, and the subscription funds development. The apps connect to it by default and
can point to your own server in their settings.

## Download the apps

| Platform | File | |
| --- | --- | --- |
| 🪟 Windows 10 and 11 | `.setup.exe` | automatic updates |
| 🍎 macOS 11+ (Apple Silicon and Intel) | `.dmg` | |
| 🐧 Linux 64-bit | `.AppImage` or `.deb` | automatic updates (AppImage) |
| 🤖 Android 7+ (phone, tablet, Android TV) | `.apk` | one-tap updates |
| 📺 LG TVs and projectors (webOS 23+) | `.ipk` | developer-mode install, see [apps/webos](apps/webos/README.md) |
| 🌐 Browser, iPhone, iPad | none | [app.laststream.app](https://app.laststream.app), installable on the home screen |

Every file is attached to the [latest release](https://github.com/gtko/laststream/releases/latest).

## Self-host with one command

All you need is [Docker](https://docs.docker.com/get-docker/). On your server, NAS or PC:

```bash
git clone --depth 1 https://github.com/gtko/laststream && cd laststream && docker compose up -d
```

Then open **http://localhost:7000** (or `http://<server-address>:7000` from another device), click « J'ai un lien
d'invitation » (I have an invite link), then « C'est le premier compte de ce serveur » (first account on this server):
this first account owns the server. Invite your family from the app afterwards.

<details>
<summary><b>Without cloning the repository</b> (Docker only)</summary>

```bash
docker build -t laststream https://github.com/gtko/laststream.git#main
docker run -d --name laststream --restart unless-stopped -p 7000:7000 -v laststream-data:/data laststream
```

</details>

<details>
<summary><b>Update, back up, expose to the Internet</b></summary>

- **Update**: `git pull && docker compose up -d --build`.
- **Back up**: everything lives in the `laststream-data` volume (SQLite database and the encryption key `.env` generated
  on first start). Keep the key: without it, encrypted configurations can no longer be read.
- **Expose to the Internet**: put the server behind an HTTPS reverse proxy (Caddy, Traefik, Nginx) and uncomment
  `LASTADDON_PUBLIC_URL` and `LASTADDON_TRUST_PROXY` in [`docker-compose.yml`](docker-compose.yml). Set
  `LASTADDON_BOOTSTRAP_TOKEN` to protect the creation of the first account.

The full guide (in French) is [docs/auto-hebergement.md](docs/auto-hebergement.md); every setting is listed in
[services/core/README.md](services/core/README.md#variables-denvironnement).

</details>

Without Docker, Node.js 22.13+ is enough: the server builds into a single file (`npm run bundle` in `services/core`),
see [docs/auto-hebergement.md](docs/auto-hebergement.md#sans-docker).

## Contributing

| Folder | Content |
| --- | --- |
| [`apps/web`](apps/web) | Interface (Vite, TypeScript and JavaScript) |
| [`apps/tauri`](apps/tauri/README.md) | Tauri app: Windows, macOS, Linux, Android (mpv or libVLC player) |
| [`apps/webos`](apps/webos/README.md) | LG webOS TV app (`.ipk`) |
| [`apps/site`](apps/site/README.md) | Website [laststream.app](https://laststream.app) and guides |
| [`services/core`](services/core/README.md) | Server: API, accounts, watch parties; serves the interface (Node.js or Cloudflare Workers) |
| [`services/edge`](services/edge/README.md) | Worker for `app.laststream.app`: APK and installers from releases |
| [`packages/protocol`](packages/protocol/README.md) | Types shared by the interface and the server |

```bash
git clone https://github.com/gtko/laststream && cd laststream
(cd services/core && npm ci && npm run dev)   # server on http://localhost:7000
(cd apps/web && npm ci && npm run dev)        # interface on http://localhost:8080
```

Windows builds of the Tauri app need Git LFS (`git lfs install` before cloning) for the bundled libmpv. Each project has
its own `typecheck`, `lint`, `test` and `knip` scripts; CI runs only those of the folders a change touches. Every pull
request merged into `main` publishes a release ([docs/releases.md](docs/releases.md)). Code, docs and commit messages are
written in French.

## License

Laststream is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You may use,
study, modify and share it; if you run a modified version as a network service, you must offer its source code to its
users.
