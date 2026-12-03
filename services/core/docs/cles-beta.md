# Clés d'invitation de la bêta

Page publique : `https://laststream.app/beta/` (`apps/site/public/beta/`, `beta.css`, `beta.js`). Elle distribue un stock
limité de clés d'invitation, une par adresse e-mail. Une clé est un lien d'invitation sans parrain (`invites`), au format
`LS-XXXX-XXXX-XXXX` : elle sert sur l'écran « Rejoindre » de l'app, collée à la main ou par le lien `/?invite=<clé>` de l'e-mail.

## Routes (publiques, montées sous `/user`)

- `GET /user/beta/keys` → `{ open, total, remaining, ttlHours, accessMonths, siteKey }`.
- `POST /user/beta/keys` avec `{ email, lang?, token?, device?, fp? }` → `{ sent: true, remaining }`. La clé n'est jamais dans la réponse :
  elle part par e-mail (binding `EMAIL`, comme le lien d'inscription du paiement sans compte).

Erreurs : `400 invalid_email` (adresse mal formée ou jetable), `403 captcha_failed`, `404 beta_closed` (stock à 0 ou pas de
service d'e-mail), `403 beta_vpn` / `403 beta_tor` (VPN, proxy, hébergeur, Tor), `409 beta_already_claimed` (appareil, connexion ou empreinte déjà
liés à une autre adresse), `409 beta_key_used` (cette adresse a déjà créé son compte), `410 beta_sold_out`, `429 rate_limited`,
`502 mail_unavailable` (la clé reste réservée, la demande suivante la renvoie).

## Règles

- Une clé par boîte : l'adresse est ramenée à sa boîte réelle avant le contrôle d'unicité (casse, suffixe `+…`, points de
  Gmail, `-…` de Yahoo, points/tirets/soulignés de Proton, domaines alias `googlemail.com`, `proton.me`, `pm.me`, `me.com`…).
- Une clé non activée expire au bout de 72 h et retourne dans le stock ; une clé révoquée dans /admin aussi.
- Une clé activée (compte créé avec elle) donne 1 an d'accès offert (`comp_until`), utile quand le flag `beta` sera coupé.
- Redemander avec la même adresse renvoie la même clé, au plus une fois toutes les 10 minutes.
- Le stock ne peut pas être dépassé : l'attribution se fait dans une transaction.
- Une clé bêta crée un compte même quand les inscriptions par invitation sont fermées dans /admin.

## Une clé par personne (LAST-1745)

Tout est gratuit à l'usage (`src/beta/guard.ts`). Un service extérieur injoignable ne bloque personne.

- Adresses jetables : liste publique disposable-email-domains (~10 500 domaines, sous-domaines compris) et relais d'alias
  (duck.com, Firefox Relay, SimpleLogin, addy.io, Proton Pass, Relais Apple…). Le domaine est aussi interrogé en DNS over HTTPS
  (cloudflare-dns.com) : domaine inexistant ou sans courrier refusé, serveur de courrier d'un service jetable refusé.
- Réseau : Tor (pays `T1` de Cloudflare et liste publique `check.torproject.org/torbulkexitlist`, relue chaque heure),
  hébergeurs, centres de données et VPN (numéros d'AS de X4BNet/lists_vpn + WARP, Relais privé iCloud, M247, Datacamp… et
  nom d'opérateur). L'opérateur vient de `request.cf` ; derrière `laststream-edge`, des en-têtes `x-laststream-client-asn`,
  `-asorg`, `-country`, crus seulement avec le secret du relais.
- Une seule adresse par connexion (IP, ou /64 en IPv6, 30 jours), par appareil (identifiant aléatoire gardé en cookie et en
  localStorage par la page, 1 an) et par empreinte de navigateur liée à l'opérateur (90 jours). Table `beta_guards` :
  uniquement des HMAC (secret `LASTADDON_SECRET`), lignes échues effacées à la demande suivante. Redemander l'envoi de sa
  propre clé reste possible de partout. La liste d'attente suit la même règle.
- La page retient aussi l'adresse servie sur l'appareil : une autre adresse y est refusée avant même l'appel.
- `LASTADDON_BETA_GUARDS=off` coupe ces garde-fous (tests manuels de l'administrateur, auto-hébergé).
- Listes à rafraîchir de temps en temps : `node scripts/beta-blocklists.mjs` (réécrit `src/beta/blocklists.generated.ts`).

## Réglages

- Stock : `LASTADDON_BETA_KEYS` (100 dans `wrangler.jsonc`) donne la valeur de départ ; ensuite /admin > Réglages >
  « Clés bêta » la remplace, sans release. 0 ferme la distribution. Sans rien de réglé (auto-hébergé) : fermé.
- Captcha Cloudflare Turnstile : actif quand `TURNSTILE_SITE_KEY` (publique) et `TURNSTILE_SECRET_KEY` (secret) sont posés
  sur le Worker. Sans eux, la protection repose sur la limite de débit par IP, le champ piège et les garde-fous ci-dessus.

## Effacer une clé (administration)

/admin > Système > « Clés bêta » liste les clés distribuées (adresse, date, état, nombre de traces), jamais la clé elle-même.
« Effacer » (`DELETE /admin/beta/keys/:emailKey`, ré-authentification exigée, journal d'audit `beta.key.delete`) supprime la
clé, son lien s'il n'a pas servi, sa place en liste d'attente et ses traces `beta_guards` (connexion, appareil, empreinte) :
la place retourne dans le stock et l'adresse comme l'appareil peuvent redemander une clé. Un lien déjà utilisé est gardé,
le compte créé reste valide. La page retient aussi l'adresse servie dans le navigateur (cookie et localStorage) : pour un
nouveau test depuis le même navigateur, effacer aussi les données du site laststream.app.

## Liste d'attente

Stock vide : `POST /user/beta/keys` répond `{ sent: false, waitlisted: true, remaining: 0 }` et l'adresse entre dans la table
`beta_waitlist` (une place par boîte, 20 000 au plus ; au-delà, `410 beta_sold_out`). Aucun e-mail ne part à ce moment-là.

À la réouverture (stock relevé dans /admin, clé expirée ou révoquée), les adresses en attente reçoivent leur clé par e-mail
dans l'ordre d'arrivée, par paquets de 20 : tout de suite après le changement du stock, puis à chaque lecture du compteur
par la page. Tant que la liste n'est pas vide, les clés libres lui sont réservées : le compteur public les déduit et un
nouveau venu passe derrière. Un e-mail en échec repart au passage suivant.

