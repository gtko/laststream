# Clés d'invitation de la bêta

Page publique : `https://laststream.app/beta/` (`apps/site/public/beta/`, `beta.css`, `beta.js`). Elle distribue un stock
limité de clés d'invitation, une par adresse e-mail. Une clé est un lien d'invitation sans parrain (`invites`), au format
`LS-XXXX-XXXX-XXXX` : elle sert sur l'écran « Rejoindre » de l'app, collée à la main ou par le lien `/?invite=<clé>` de l'e-mail.

## Routes (publiques, montées sous `/user`)

- `GET /user/beta/keys` → `{ open, total, remaining, ttlDays, siteKey }`.
- `POST /user/beta/keys` avec `{ email, lang?, token? }` → `{ sent: true, remaining }`. La clé n'est jamais dans la réponse :
  elle part par e-mail (binding `EMAIL`, comme le lien d'inscription du paiement sans compte).

Erreurs : `400 invalid_email` (adresse mal formée ou jetable), `403 captcha_failed`, `404 beta_closed` (stock à 0 ou pas de
service d'e-mail), `409 beta_key_used` (cette adresse a déjà créé son compte), `410 beta_sold_out`, `429 rate_limited`,
`502 mail_unavailable` (la clé reste réservée, la demande suivante la renvoie).

## Règles

- Une clé par boîte : l'adresse est normalisée (casse, suffixe `+…`, points de Gmail) avant le contrôle d'unicité.
- Une clé non utilisée expire au bout de 1 an (365 jours) et retourne dans le stock ; une clé révoquée dans /admin aussi.
- Redemander avec la même adresse renvoie la même clé, au plus une fois toutes les 10 minutes.
- Le stock ne peut pas être dépassé : l'attribution se fait dans une transaction.
- Une clé bêta crée un compte même quand les inscriptions par invitation sont fermées dans /admin.

## Réglages

- Stock : `LASTADDON_BETA_KEYS` (100 dans `wrangler.jsonc`) donne la valeur de départ ; ensuite /admin > Réglages >
  « Clés bêta » la remplace, sans release. 0 ferme la distribution. Sans rien de réglé (auto-hébergé) : fermé.
- Captcha Cloudflare Turnstile : actif quand `TURNSTILE_SITE_KEY` (publique) et `TURNSTILE_SECRET_KEY` (secret) sont posés
  sur le Worker. Sans eux, la protection repose sur la limite de débit par IP, le champ piège et la règle d'une clé par adresse.

## Liste d'attente

Stock vide : `POST /user/beta/keys` répond `{ sent: false, waitlisted: true, remaining: 0 }` et l'adresse entre dans la table
`beta_waitlist` (une place par boîte, 20 000 au plus ; au-delà, `410 beta_sold_out`). Aucun e-mail ne part à ce moment-là.

À la réouverture (stock relevé dans /admin, clé expirée ou révoquée), les adresses en attente reçoivent leur clé par e-mail
dans l'ordre d'arrivée, par paquets de 20 : tout de suite après le changement du stock, puis à chaque lecture du compteur
par la page. Tant que la liste n'est pas vide, les clés libres lui sont réservées : le compteur public les déduit et un
nouveau venu passe derrière. Un e-mail en échec repart au passage suivant.

