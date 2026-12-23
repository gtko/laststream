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

Le workflow `.github/workflows/release.yml` publie **une release par jour, à 9 h heure de Paris**, seulement s'il y a eu
des commits sur `main` depuis la dernière release (sinon le run s'arrête sans rien publier). Il fait : bump de version
(patch par défaut, label `release:minor` ou `release:major` sur une des PR du jour pour monter d'un cran), `CHANGELOG.md` à
la racine (une ligne par PR fusionnée depuis la dernière release), commit `release: vX.Y.Z` et tag annoté `vX.Y.Z` sur
`main`, build de l'app Tauri (`apps/tauri`) pour Windows et Linux (`tauri-release.yml` appelé en `workflow_call`), de son
APK Android, de l'AAB Google Play (envoyé à Google Play si `PLAY_SERVICE_ACCOUNT_JSON` est posé) et du paquet LG webOS
(`apps/webos`), puis release GitHub publiée avec bannière, changelog et assets (`.setup.exe`, `.AppImage`, `.deb`, flux
`tauri-<plateforme>-latest.json` + `.sig`, APK, `android-latest.json`, `Laststream-X.Y.Z-webos.ipk`). La version est écrite
dans `apps/tauri/src-tauri/Cargo.toml` et `Cargo.lock` (`scripts/release/version.mjs`). Une PR portant le label
`release:skip` ne compte pas : ni dans le changelog, ni pour déclencher la release du lendemain à elle seule.

Heure d'été et d'hiver : les crons GitHub sont en UTC. Le workflow en déclare deux (7 h UTC = 9 h l'été, 8 h UTC = 9 h
l'hiver) et `scripts/release/daily.mjs` ne garde que celui qui tombe à 9 h à Paris ce jour-là. GitHub retarde souvent les
tâches planifiées de quelques minutes (parfois plus d'une heure) : la release part donc à 9 h ou un peu après.

Release à la main, tout de suite (mêmes règles : rien de neuf depuis la dernière release = rien de publié) :

```sh
gh workflow run release.yml --repo gtko/laststream --ref main
# monter la version mineure ou majeure : -f bump=minor   (auto par défaut : labels release:* des PR)
```

Ou Actions → Release → Run workflow, champ `tag` vide. Relance des builds d'un tag existant, sans nouveau bump :
`gh workflow run release.yml --repo gtko/laststream --ref main -f tag=vX.Y.Z`.

Reprise et limites :

- Si l'étape `prepare` échoue après le push du tag, « Re-run » ne refait rien : `main` pointe déjà sur le commit `release: vX.Y.Z`.
  Relancer avec `gh workflow run release.yml --repo gtko/laststream --ref main -f tag=vX.Y.Z` (rejoue les builds et la
  publication, sans nouveau bump).
- Un job qui n'obtient jamais de machine GitHub (« The job was not acquired by Runner ») laisse la
  release en brouillon. `release-retry.yml` relance alors les jobs annulés (2 fois au plus), sauf si une release plus récente
  est en cours ou publiée. Un vrai échec de build n'est jamais relancé.
- Une PR fusionnée pendant qu'une release est en cours part dans la release du lendemain (ou une release manuelle).

Réglages requis sur le dépôt :

- Secrets : `ANDROID_DEBUG_KEYSTORE_B64` (keystore de signature de l'APK, en base64) et `LASTSTREAM_UPDATE_SIGNING_KEY` (clé ed25519
  de signature des flux de mise à jour).
- APK Android : chaque release joint `android-latest.json` (versionCode, URL de l'APK de la release, SHA-256). Le Worker
  `laststream-edge` le relit sur `releases/latest/download/` et le sert sur `https://app.laststream.app/app/android/latest.json`
  (bouton « Télécharger l'APK » du site, mise à jour en un tap de l'app). Aucun secret supplémentaire.
- App native Kotlin (`apps/native`) : jobs `native-android` et `native-windows`, fichiers `Laststream-Natif-X.Y.Z.apk` et
  `Laststream-Natif-X.Y.Z-windows.exe`, plus `native-latest.json` (`scripts/release/native-feed.mjs`), relu par l'app elle-même
  pour sa mise à jour intégrée. Un échec de ces jobs n'empêche pas la release. L'APK porte le même identifiant et la même clé que
  l'app actuelle : l'installer la remplace.
- Settings → Actions → General → Workflow permissions : « Read and write permissions ».
- Si `main` est protégée, autoriser GitHub Actions à contourner la protection (bypass) : le workflow pousse le commit de release
  et le tag directement.

Pour toutes les plateformes, le Worker `laststream-edge` relit le flux de version et l'installeur sur la dernière release publiée : le site et la mise à jour automatique suivent chaque release quotidienne, une fois le Worker déployé.

## Historique du dépôt

Ce mono-repo réunit d'anciens dépôts (`gtko/laststream-app`, `gtko/laststream-shell-ng`, `gtko/laststream-site`,
`gtko/lastaddon`, `gtko/laststream-edge`, `gtko/laststream-protocol`) dont l'historique est conservé. L'ancienne app Windows
(`apps/desktop`, Rust + WebView2) et l'ancienne app Android Capacitor (`apps/mobile`), remplacées par `apps/tauri`, ont été
retirées : leur code reste dans l'historique git.
