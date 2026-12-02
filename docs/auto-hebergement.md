# Héberger Laststream chez soi

Laststream peut tourner sur votre propre machine (serveur, NAS, mini-PC, VPS) : le serveur `services/core` sert
l'interface web et garde les comptes, profils, listes et reprises dans une base SQLite. Sans clés Stripe, il ne demande
aucun abonnement.

> Plus simple : la version en ligne sur [app.laststream.app](https://app.laststream.app) (24 € par an pour tout le foyer)
> ne demande ni installation ni maintenance.

## Avec Docker (recommandé)

```bash
git clone --depth 1 https://github.com/gtko/laststream
cd laststream
docker compose up -d
```

L'image est construite depuis le dépôt (`Dockerfile` à la racine, quelques minutes la première fois) : interface web,
serveur en un seul fichier, et Node 22 sans autre dépendance. Elle écoute sur le port **7000**.

Sans cloner le dépôt :

```bash
docker build -t laststream https://github.com/gtko/laststream.git#main
docker run -d --name laststream --restart unless-stopped -p 7000:7000 -v laststream-data:/data laststream
```

### Premier compte

1. Ouvrez `http://localhost:7000`, ou `http://<adresse-du-serveur>:7000` depuis un autre appareil du réseau.
2. Cliquez sur « J'ai un lien d'invitation », puis « C'est le premier compte de ce serveur ».
3. Choisissez un identifiant et un mot de passe : ce compte est le propriétaire du serveur.

Les comptes suivants s'inscrivent avec un lien d'invitation envoyé depuis l'app. Pour ouvrir l'inscription à tous,
décommentez `LASTADDON_ALLOW_SIGNUP: "1"` dans `docker-compose.yml`. Pour protéger la création du premier compte sur un
serveur exposé, définissez `LASTADDON_BOOTSTRAP_TOKEN` : il sera demandé à l'inscription.

### Données et sauvegarde

Tout est dans le volume `laststream-data`, monté sur `/data` :

| Fichier | Contenu |
| --- | --- |
| `/data/laststream.db` | Comptes, profils, listes, reprises, réglages (SQLite) |
| `/data/.env` | `LASTADDON_SECRET`, la clé de chiffrement générée au premier démarrage |

**Gardez la clé.** Si elle change, les configurations chiffrées et les liens de lecture déjà émis deviennent invalides.
Sauvegarde du volume :

```bash
docker run --rm -v laststream-data:/data -v "$PWD":/backup busybox tar czf /backup/laststream-data.tgz -C /data .
```

### Mettre à jour

```bash
git pull
docker compose up -d --build
```

### Exposer sur Internet

Placez le serveur derrière un reverse proxy en https, puis dans `docker-compose.yml` :

```yaml
    environment:
      LASTADDON_PUBLIC_URL: https://laststream.example.com
      LASTADDON_TRUST_PROXY: "1"
      LASTADDON_PUBLIC: "1"   # refuse les sources amont pointant vers une adresse privée
```

Exemple avec Caddy (certificat https automatique) :

```
laststream.example.com {
  reverse_proxy localhost:7000
}
```

### Utiliser les apps avec votre serveur

Les apps Windows, macOS, Linux, Android et LG se connectent par défaut au service en ligne. Dans leurs réglages,
choisissez un serveur personnalisé et saisissez son adresse (`https://laststream.example.com`, ou
`http://192.168.1.20:7000` sur le réseau local).

## Sans Docker

Il faut Node.js 22.13 ou plus récent.

```bash
git clone --depth 1 https://github.com/gtko/laststream && cd laststream
(cd apps/web && npm ci && npm run build:ci)
(cd services/core && npm ci && npm run bundle)
node services/core/dist-bundle/lastaddon.cjs --port 7000 --ui apps/web/dist --data ./donnees
```

`services/core/dist-bundle/lastaddon.cjs` est autonome : il peut être copié seul avec le dossier `apps/web/dist`.

## Réglages

Toutes les variables d'environnement (clés de services TMDB, Fanart.tv…, CORS, mode public, Stripe) sont décrites dans
[services/core/README.md](../services/core/README.md#variables-denvironnement). Dans l'image Docker, ces valeurs sont
déjà réglées :

| Variable | Valeur |
| --- | --- |
| `PORT` | `7000` |
| `LASTADDON_DATA_DIR` | `/data` |
| `LASTADDON_ENV_FILE` | `/data/.env` |
| `LASTADDON_UI_DIR` | `/app/ui` |

L'image vérifie elle-même son état (`HEALTHCHECK` sur `/health`) : `docker ps` affiche `healthy` quand le serveur répond.
