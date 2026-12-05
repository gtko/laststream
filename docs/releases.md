# Releases et CI

## CI

Un workflow par projet, à la racine (`.github/workflows/`), déclenché seulement par les changements de son dossier :
`web-ci.yml` et `core-ci.yml` (aussi sur `packages/protocol`), `edge-ci.yml`, `tauri-ci.yml`, `webos-ci.yml`, et
`docker-ci.yml` (image d'auto-hébergement, voir [auto-hebergement.md](auto-hebergement.md)). Tous tournent sur les runners
hébergés par GitHub : web, core, edge, webOS et Docker sur `ubuntu-latest`, Tauri sur Linux, Android, macOS et Windows.

## Tags

Préfixés par projet : `core-vX.Y.Z`, `edge-vX.Y.Z`, `site-vX.Y.Z`, `protocol-vX.Y.Z`, `web-vX.Y.Z` (et `desktop-vX.Y.Z`
pour les anciennes versions de l'app Windows). Les tags des anciens dépôts ont été renommés ainsi à l'import (ex. `v0.4.3`
de lastaddon → `core-v0.4.3`). Les releases automatiques du produit (app Tauri pour toutes les plateformes + APK Android)
portent le tag non préfixé `vX.Y.Z`.

### Releases automatiques

Le workflow `.github/workflows/release.yml` se déclenche à chaque PR fusionnée sur `main` : bump de version (patch par défaut,
label `release:minor` ou `release:major` sur la PR pour monter d'un cran), `CHANGELOG.md` à la racine, commit `release: vX.Y.Z`
et tag annoté `vX.Y.Z` sur `main`, build de l'app Tauri (`apps/tauri`) pour macOS (Apple Silicon et Intel), Windows et Linux
(`tauri-release.yml` appelé en `workflow_call`), de son APK Android et du paquet LG webOS (`apps/webos`), puis release GitHub publiée avec bannière, changelog et
assets (`.dmg`, `.app.tar.gz`, `.setup.exe`, `.AppImage`, `.deb`, flux `tauri-<plateforme>-latest.json` + `.sig`, APK,
`android-latest.json`, `Laststream-X.Y.Z-webos.ipk`). La version est écrite dans `apps/tauri/src-tauri/Cargo.toml` et `Cargo.lock` (`scripts/release/version.mjs`).
Le label `release:skip` sur la PR désactive la release. Relance manuelle des builds d'un tag existant :
Actions → Release → Run workflow avec `tag` = `vX.Y.Z` (sans nouveau bump).

Reprise et limites :

- Si l'étape `prepare` échoue après le push du tag, « Re-run » ne refait rien : `main` pointe déjà sur le commit `release: vX.Y.Z`.
  Relancer via Actions → Release → Run workflow avec `tag` = `vX.Y.Z` (rejoue les builds et la publication, sans nouveau bump).
- Un job qui n'obtient jamais de machine GitHub (fréquent sur macOS arm64, « The job was not acquired by Runner ») laisse la
  release en brouillon. `release-retry.yml` relance alors les jobs annulés (2 fois au plus), sauf si une release plus récente
  est en cours ou publiée. Un vrai échec de build n'est jamais relancé.
- Deux merges très rapprochés peuvent être livrés dans la même release : le second n'apparaît pas dans le changelog et ses labels
  `release:*` sont ignorés.
- Les PR venant de forks ne déclenchent pas de release ; leur commit est repris dans le changelog de la release suivante.

Réglages requis sur le dépôt :

- Secrets : `ANDROID_DEBUG_KEYSTORE_B64` (keystore de signature de l'APK, en base64) et `LASTSTREAM_UPDATE_SIGNING_KEY` (clé ed25519
  de signature des flux de mise à jour).
- APK Android : chaque release joint `android-latest.json` (versionCode, URL de l'APK de la release, SHA-256). Le Worker
  `laststream-edge` le relit sur `releases/latest/download/` et le sert sur `https://app.laststream.app/app/android/latest.json`
  (bouton « Télécharger l'APK » du site, mise à jour en un tap de l'app). Aucun secret supplémentaire.
- Settings → Actions → General → Workflow permissions : « Read and write permissions ».
- Si `main` est protégée, autoriser GitHub Actions à contourner la protection (bypass) : le workflow pousse le commit de release
  et le tag directement.

Pour toutes les plateformes, le Worker `laststream-edge` relit le flux de version et l'installeur sur la dernière release publiée : le site et la mise à jour automatique suivent chaque release, une fois le Worker déployé.

## Historique du dépôt

Ce mono-repo réunit d'anciens dépôts (`gtko/laststream-app`, `gtko/laststream-shell-ng`, `gtko/laststream-site`,
`gtko/lastaddon`, `gtko/laststream-edge`, `gtko/laststream-protocol`) dont l'historique est conservé. L'ancienne app Windows
(`apps/desktop`, Rust + WebView2) et l'ancienne app Android Capacitor (`apps/mobile`), remplacées par `apps/tauri`, ont été
retirées : leur code reste dans l'historique git.
