# Flags PostHog : couper ou activer des fonctions sans release

Les interrupteurs de Laststream vivent dans le projet PostHog **Laststream** (EU) :
https://eu.posthog.com/project/379924/feature-flags

Une bascule dans PostHog s'applique en **une minute au plus**, sans release : le serveur relit les flags chaque minute,
les apps et le site lisent le serveur.

## Les flags

| Flag | État au lancement | Effet |
| --- | --- | --- |
| `beta` | actif | Phase bêta : accès sans abonnement (raison d'accès `beta`), tarifs masqués partout. L'inscription reste sur invitation. |
| `tarifs` | coupé | Prix et paiement visibles : section tarif du site, page `/paiement/`, encart « Laststream en ligne », carte d'abonnement des réglages. Sans effet tant que `beta` est actif. |
| `inscription-libre` | coupé | Création de compte sans billet ni clé d'invitation (écran « Créer un compte » dans l'app). |
| `youtube-twitch` | actif | Chaînes YouTube et Twitch suivies : tuiles de la médiathèque, rangées « En direct maintenant » et « Nouvelles vidéos » de l'accueil, lecteurs officiels, chat Twitch, mode TV. Coupé : tout disparaît de l'app et les routes `lt/channels/*` répondent 404. Repli : `LASTADDON_CHAINES=1`. |

Un flag supprimé ou désactivé vaut « coupé ». Les flags valent pour tout le service : pas de ciblage par personne.

## Comment ça marche

- **Serveur** (`services/core/src/flags/flags.ts`) : lit `POST https://eu.i.posthog.com/flags/?v=2` avec la clé du projet,
  garde le résultat une minute, applique `beta` (accès) et `inscription-libre` (inscription) lui-même. PostHog injoignable :
  la dernière valeur lue reste ; jamais lue : repli `LASTADDON_BETA=1`, `LASTADDON_TARIFS=1`, `LASTADDON_OPEN_SIGNUP=1`
  (coupés sinon). Sans `POSTHOG_KEY` (serveur auto-hébergé), seul le repli compte : rien ne change.
- **`GET /flags`** (public, CORS ouvert, cache 60 s) : `{ beta, tarifs, inscriptionLibre, chaines, posthog: { key, host } | null }`.
- **App** (web, Windows, Android ; `apps/web/src/data/flags.ts`) : lit `/flags` au démarrage et au retour au premier plan,
  garde la dernière réponse sur l'appareil. Aucun SDK au démarrage.
- **Site** (`apps/site/src/worker.js`) : lit `/flags` via le service APP. Prix visibles → retire `data-tarifs="bientot"` de
  `<body>` et sert `/paiement/` ; sinon la page reste en « Bientôt » et `/paiement/` renvoie vers `/#tarif`.

## Mesure d'audience

L'app charge `posthog-js` à la demande, après l'affichage, avec : `cookieless_mode: 'always'` (ni cookie ni stockage, le
projet est réglé en « cookieless » côté serveur), IP anonymisées, aucune personne (`person_profiles: 'never'`), ni
autocapture, ni enregistrement de session, ni sondage. Seules les pages vues partent, adresse réduite à la route
(`#/title`, jamais d'identifiant, de code d'invitation ni de paramètre) et l'environnement (web, windows, android). Rien
pour un profil enfant. Pas de bandeau de consentement (choix de gregoire, 2026-12-02).

## Réglages

`services/core/wrangler.jsonc` (vars, publiques) : `POSTHOG_KEY` (clé de projet `phc_…`), `POSTHOG_HOST`.

## Ajouter un flag

1. Le créer dans le projet PostHog (une condition « Tout le monde » à 100 %).
2. L'ajouter à `FLAG_KEYS` et `FeatureFlags` dans `services/core/src/flags/flags.ts`, puis à `Flags` dans
   `apps/web/src/data/flags.ts`.
3. Le lire avec `currentFlags()` (serveur) ou `flags()` / `onFlags()` (app).
