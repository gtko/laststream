# Abonnement de soutien (laststream.app)

Le code de Laststream est public : chacun peut l'installer sur son serveur, gratuitement et sans limite. Le service en
ligne (app.laststream.app) est financé par un **abonnement de soutien à 24 € par an** (2 € par mois), payé par Stripe.
L'abonnement paie le service (comptes, synchronisation, apps, serveurs). Laststream ne fournit ni n'installe aucune
extension Stremio : chaque compte ajoute lui-même ses sources.

Un abonnement qui donne accès à un service est une vente, pas un don : Stripe émet une facture, et la TVA se calcule
selon le pays du client (`STRIPE_AUTOMATIC_TAX=1` pour Stripe Tax). Des CGV sont à publier avant le passage en réel.

## Qui a accès

`accessReason()` (`src/billing/access.ts`) est la seule règle :

| Raison | Condition |
| --- | --- |
| `disabled` | Stripe non configuré (serveur auto-hébergé) : tout le monde a accès. |
| `owner` | Compte propriétaire du serveur. |
| `paid` | Abonnement Stripe `active`, `trialing` ou `past_due`, période en cours (plus 3 jours de grâce). |
| `comp` | Accès offert en cours (récompense de parrainage). |
| `free` | Avant `LASTADDON_BILLING_FREE_UNTIL` (période de lancement). |
| `null` | Pas d'accès : `402 subscription_required`. |

Le contrôle se fait dans `sessionOf()` (`src/user/session.ts`) : toute route qui ouvre une session est fermée sans
accès, sauf la connexion, le compte et `/user/billing*` (voir `isAccessExempt`). Les sessions verrouillées sur un profil
invité du foyer suivent l'abonnement du compte hôte. Limite connue : les routes `lt` et de flux s'authentifient par la
configuration chiffrée et non par la session ; un client qui garde une ancienne configuration en cache peut encore s'en
servir. L'app, elle, ne démarre pas sans accès.

## Réservé au titulaire du compte

Seul le titulaire gère l'abonnement : la requête porte `X-Profile-Id` = profil principal du compte (adulte), avec son
jeton de PIN (`X-Profile-Token`) s'il a un code. Un compte encore sans profil passe avec la session seule.

- `POST /user/billing/checkout`, `/cancel`, `/resume`, `/portal` : `403 profile_locked` depuis une session invitée du
  foyer, `403 main_profile_required` depuis un autre profil (adulte ou enfant) ou sans en-tête, `403 pin_required` si le
  code du principal n'est pas déverrouillé.
- `GET /user/billing` répond à tous, mais un non-titulaire ne reçoit que l'état d'accès (`enabled`, `access`, `reason`,
  `accessUntil`, `subscribed`, `status`, `canManage: false`) : ni prix, ni échéances, ni parrainage, ni moyen de paiement.
- L'app masque la carte « Abonnement de soutien » des réglages hors du profil principal ; sur l'écran « Activer ton
  accès », un profil principal protégé par un code se reconnaît par ce code (« Je suis le titulaire du compte »).
- Versions App Store et Google Play (`isStoreBuild`) : ni prix, ni tarif, ni lien vers Stripe, ni renvoi vers le site ;
  l'état de l'abonnement dans les réglages, et l'écran « Accès inactif » à la place de « Activer ton accès ».

## Deux tarifs

- **Soutenir** : le prix `STRIPE_PRICE_ID` (24 € par an).
- **Soutenir, J'adore** : la personne choisit son montant annuel, au moins le prix de base, sans autre plafond que la
  limite de Stripe (999 999,99 €). `POST /user/billing/checkout` reçoit `{ "amount": <centimes> }` ; Checkout crée alors
  un prix (`price_data`) sur le **produit** du prix de base, renouvelé chaque année au même montant. Un montant égal au
  prix de base revient au tarif « Soutenir ». La remise du filleul (moitié prix) ne vaut que pour le tarif de base. Le
  tarif choisi est noté dans `metadata.tier` (`standard` ou `jadore`). Pour changer de montant : résilier puis reprendre
  un abonnement à la fin de la période.

## Essai payant (48 h pour 0,50 €)

Quand `STRIPE_TRIAL_PRICE_ID` est défini (prix ponctuel de 0,50 €), le premier abonnement d'un compte commence par un
essai : Checkout facture tout de suite les 0,50 € (ligne ponctuelle ajoutée à l'abonnement) puis
`subscription_data.trial_period_days` (`LASTADDON_TRIAL_DAYS`, 2 par défaut) avant le premier prélèvement annuel. Résilier
pendant l'essai évite le prélèvement annuel. L'essai n'est proposé qu'une fois par compte : jamais si le compte a déjà
eu un abonnement ou payé, ni s'il a déjà un accès offert ou la période de lancement (le premier prélèvement attend alors
leur fin, sans frais d'essai). `GET /user/billing` renvoie `trial: { amount, currency, days }` quand l'essai s'applique,
et l'app l'affiche sur les tarifs. La facture de l'essai (`subscription_create`, `metadata.paid_trial=1`) ne compte pas
comme premier paiement : le parrain est récompensé au premier prélèvement annuel.

## Payer d'abord, sans compte (site)

Sur le service en ligne, l'inscription passe par un lien. Un visiteur du site peut payer avant d'avoir un compte : le
paiement lui donne son lien d'inscription.

1. Bouton du site : `GET /user/billing/subscribe` (tarif de base) ou `GET /user/billing/subscribe?euros=50`
   (« Soutenir, J'adore », montant annuel en euros entiers, au moins le prix de base). Redirige vers Stripe Checkout,
   essai payant compris. En JavaScript : `POST /user/billing/signup-checkout` `{ "amount": <centimes> }` → `{ url }`.
   Abandon : retour sur `LASTADDON_SITE_URL` (https://laststream.app par défaut).
2. Paiement terminé : Stripe renvoie sur `GET /user/billing/paid?session=cs_…`, qui crée le lien d'inscription (une
   invitation sans parrain, table `paid_signups`) et ouvre l'écran « Rejoindre » de l'app : `/?invite=<code>`.
3. Le webhook `checkout.session.completed` (`metadata.signup=1`) crée le même lien s'il n'existe pas encore et l'envoie
   une fois par e-mail à l'adresse saisie chez Stripe (Cloudflare Email Service, binding `EMAIL`, expéditeur
   `LASTADDON_MAIL_FROM`, `bonjour@laststream.app` par défaut).
4. L'inscription avec ce lien (même si les liens sont fermés dans /admin) donne au compte le client et l'abonnement
   Stripe, dans la même transaction ; l'abonnement est ensuite rattaché au compte chez Stripe (`metadata.account_id`).
   Le lien ne sert qu'une fois ; ensuite, le retour de Checkout mène à la connexion.

Mise en route de l'e-mail : dans le tableau de bord Cloudflare, Compute > Email Service > Email Sending, déclarer le
domaine `laststream.app` (Cloudflare ajoute SPF, DKIM et DMARC). Sans domaine déclaré, l'envoi échoue : le lien
s'affiche quand même après le paiement, et le webhook réessaie l'envoi.

### Page de paiement du site (laststream.app/paiement/)

Les boutons du tarif mènent à `https://laststream.app/paiement/` (`/en/payment/` et `/<langue>/payment/` pour les
autres langues), une page du site aux couleurs de Laststream : choix du tarif, déroulé « 0,50 € aujourd'hui, 24 € dans
48 h, puis chaque année », et formulaire de carte Stripe (Payment Element, Elements avec Checkout Sessions).

- La page appelle `POST /user/billing/signup-checkout` `{ "ui": "elements", "amount"?: <centimes> }`. Le serveur crée
  une session Checkout `ui_mode: custom` (version d'API `2025-09-30.clover` pour cet appel seulement, même contenu que
  la session hébergée, `return_url` vers `/user/billing/paid`) et répond
  `{ clientSecret, publishableKey, currency, today, yearly, trialDays, address }`.
- Il faut la clé publiable `STRIPE_PUBLISHABLE_KEY` (`pk_live_…`, publique par nature) :
  `npx wrangler secret put STRIPE_PUBLISHABLE_KEY` dans `services/core`. Sans elle, la réponse reste `{ url }` et la
  page envoie sur Stripe Checkout hébergé : rien ne casse.
- `https://laststream.app` est dans `LASTADDON_ALLOWED_ORIGINS` (CORS) ; le Worker du site sert les polices avec
  `Access-Control-Allow-Origin: *` pour que le formulaire Stripe les utilise.
- Apple Pay et Google Pay demandent d'enregistrer `laststream.app` dans Stripe (Paramètres > Moyens de paiement >
  Domaines de paiement).

## Parcours

1. L'app reçoit `402` au chargement des profils et affiche « Activer ton accès » (`apps/web/src/ui/subscribe-ui.js`).
2. `POST /user/billing/checkout` ouvre une session Stripe Checkout (abonnement annuel, compte dans `client_reference_id`
   et `metadata.account_id`). Si le compte a déjà un accès offert ou la période de lancement, le premier prélèvement
   attend sa fin (`subscription_data.trial_end`).
3. Stripe appelle `POST /billing/stripe/webhook`. La signature est vérifiée, chaque événement n'est traité qu'une fois
   (`billing_events`), et l'abonnement est toujours relu chez Stripe avant d'être enregistré (table `billing`).
4. `POST /user/billing/portal` ouvre le portail client Stripe (carte, factures).

## Résiliation

- Dans l'app (Réglages, carte « Abonnement de soutien ») : « Résilier » puis « Confirmer la résiliation » appelle
  `POST /user/billing/cancel` (`cancel_at_period_end` chez Stripe). Plus rien n'est prélevé, l'accès reste ouvert jusqu'à
  la fin de la période payée, puis l'app affiche « Activer ton accès ». Les profils et la bibliothèque sont gardés.
- Jusqu'à cette date, « Reprendre mon abonnement » (`POST /user/billing/resume`) annule la résiliation.
- Le portail Stripe permet aussi de résilier (à activer dans ses réglages) ; le webhook garde l'état à jour.
- Supprimer son compte arrête l'abonnement tout de suite chez Stripe. Si Stripe ne répond pas, la suppression est
  refusée (`502`) plutôt que de laisser un abonnement payant sans compte.

## Service en ligne seulement

Tout ce qui touche à l'abonnement est inactif sur un serveur auto-hébergé, c'est-à-dire tant que `STRIPE_SECRET_KEY` et
`STRIPE_PRICE_ID` ne sont pas définis :

- aucun contrôle d'accès (`accessReason` répond `disabled`), aucune route Stripe (`/user/billing/*` répond
  `404 billing_disabled`, sauf `GET /user/billing` qui répond `enabled: false`) ;
- l'app n'affiche ni l'écran « Activer ton accès » ni la carte « Abonnement de soutien » ;
- le parrainage reste celui du serveur (quota de billets réglé dans /admin), sans remise ni mois offerts.

La règle « 2 billets par compte » du service en ligne se règle dans /admin (quota par défaut). La migration 36 ne touche
plus aux quotas ; les serveurs mis à jour en v1.0.77 ont pu passer de 4 à 2 billets et peuvent remonter le réglage dans
/admin.

Événements à cocher sur le webhook : `checkout.session.completed`, `customer.subscription.created`,
`customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`,
`customer.subscription.resumed`, `invoice.paid` (le script `stripe:setup` les coche).

## Parrainage

- Chaque compte a **2 billets** sur le service en ligne (quota par défaut réglé dans /admin).
- Le **filleul** paie sa première année à moitié prix : coupon `STRIPE_REFERRAL_COUPON_ID` appliqué au Checkout tant
  qu'il n'a jamais payé. Créer ce coupon à **50 %, `duration=repeating`, `duration_in_months=12`** : un coupon `once`
  serait consommé par la facture à 0 € d'une période d'essai.
- Le **parrain** gagne 6 mois au **premier paiement non nul** de chaque filleul (`invoice.paid`), une seule fois par
  filleul (`referral_rewards`). Abonné en cours : sa prochaine échéance Stripe est repoussée de 6 mois (`trial_end`,
  sans prorata). Sinon : 6 mois d'accès offert (`comp_until`), et un abonnement pris ensuite ne prélève qu'à la fin.

## Mise en route

Le script `npm run stripe:setup` (`scripts/stripe-setup.ts`) configure le compte Stripe et le Worker. Il est idempotent :
le relancer ne recrée rien. Il refuse de toucher un compte autre que celui passé dans `--account`.

```sh
cd services/core
# 1. Simulation : lit le compte et liste ce qui serait créé, sans rien écrire.
npm run stripe:setup -- --account acct_… --key-ref "op://Coffre/Stripe/clé secrète" --dry-run
# 2. Pour de vrai : crée ce qui manque chez Stripe, puis envoie les secrets au Worker (wrangler secret put).
npm run stripe:setup -- --account acct_… --key-ref "op://Coffre/Stripe/clé secrète"
```

- La clé secrète est lue dans 1Password par `op read` (CLI 1Password connectée), ou dans `STRIPE_SECRET_KEY`. Elle n'est
  jamais affichée ni écrite sur disque. Une clé restreinte (`rk_…`) convient si elle a les droits d'écriture sur
  produits, prix, coupons, portail client et webhooks.
- Ce qui est créé : produit `laststream_online`, prix annuel 24 € (`lookup_key` `laststream_yearly`), prix d'essai 0,50 €
  (`laststream_trial_48h`), coupon filleul `laststream_filleul`, configuration du portail client (factures, carte,
  résiliation en fin de période), webhook vers `https://app.laststream.app/billing/stripe/webhook`.
- Secrets envoyés au Worker : `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_TRIAL_PRICE_ID`,
  `STRIPE_REFERRAL_COUPON_ID`, `STRIPE_PORTAL_CONFIGURATION_ID` et, à la création du webhook, `STRIPE_WEBHOOK_SECRET`
  (Stripe ne le redonne qu'une fois : si le webhook existait déjà, le copier depuis le tableau de bord). `--no-push`
  saute cet envoi. Wrangler doit être connecté au compte Cloudflare (`npx wrangler login`).
- Avant le réel : tester en mode test avec la carte `4242 4242 4242 4242`, publier les CGV, et activer Stripe Tax si
  voulu (`STRIPE_AUTOMATIC_TAX=1`). `LASTADDON_BILLING_FREE_UNTIL` ouvre une période offerte aux comptes existants.
