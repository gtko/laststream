# Prototype : que sait-on d'un film grâce au réseau DHT ?

Prototype isolé (LAST-1679). Il n'est branché sur aucune partie de Laststream : ni l'app, ni le serveur, ni les builds.
Il sert à **mesurer**, pas à être mis en production.

## Ce qu'il faut savoir sur le DHT

Le DHT est l'annuaire que les logiciels de torrent utilisent entre eux. Il ne connaît que des **empreintes** de torrents
(infohash), jamais des titres. On ne peut donc pas lui demander « as-tu Matrix ? ». Deux usages sont possibles :

1. **Vérifier** des torrents dont on connaît déjà l'empreinte : combien de pairs sont joignables, en combien de temps,
   avec une estimation des seeds et des leechs.
2. **Découvrir** des torrents en écoutant le réseau, puis lire leur nom auprès d'un pair pour reconnaître le film.
   C'est ce que fait Bitmagnet. Il faut des jours ou des semaines d'écoute pour obtenir un index utile.

La recherche par titre de ce prototype passe donc par une étape intermédiaire : Cinemeta (titre vers identifiant IMDb)
puis Torrentio sans clé (identifiant vers empreintes), ou l'index local produit par l'écoute.

## Installer

```
cd poc/dht-index
npm install
npm test        # réseau simulé sur 127.0.0.1, sans Internet
```

Il faut Node 22 et un réseau qui laisse sortir l'UDP (ce n'est pas le cas des environnements cloud verrouillés).

## Taper un titre

```
node src/search.mjs "the matrix"
node src/search.mjs "game of thrones" --episode 1:1
node src/search.mjs "dune" --lang fr --max 20 --meta
node src/search.mjs --imdb tt0133093 --json
```

Pour chaque copie : qualité, langues, taille, site d'origine, sources annoncées par Torrentio, pairs trouvés sur le DHT,
estimation des seeds et des leechs, temps avant le premier pair. Puis un tableau des temps de chaque étape.

| Option | Effet |
| --- | --- |
| `--max N` | Nombre de copies vérifiées (12 par défaut) |
| `--seconds S` | Attente maximale par copie sur le DHT (6 par défaut) |
| `--lang fr` | Ne garde que les copies dans cette langue (ou multi) |
| `--meta` | Lit le vrai nom et la vraie taille auprès d'un pair, et mesure le temps que ça prend |
| `--episode S:E` | Épisode à chercher pour une série (1:1 par défaut) |
| `--index fichier.jsonl` | Ajoute les copies de l'index local |
| `--json` | Sortie brute, pour comparer des mesures |

Les seeds et les leechs sont des **estimations** (extension BEP 33). Un « ? » veut dire qu'aucun nœud visité ne la
fournit pour ce torrent. Le nombre de pairs DHT est un minimum, chaque nœud n'en renvoie qu'un extrait.

## Écouter le réseau

```
node src/crawl.mjs --minutes 10 --out resultats.jsonl
```

Affiche un bilan : torrents aperçus, noms lus, vidéos reconnues, part de français, copies cinéma, et un débit par heure.
Chaque vidéo reconnue est ajoutée à `resultats.jsonl`, que `search.mjs --index` sait relire.

## Ce que le prototype fait et ne fait pas sur le réseau

- Il ne télécharge et ne partage aucun contenu. Il lit des noms et des tailles de fichiers, et compte des pairs.
- Il n'annonce jamais la machine comme source d'un torrent.
- En revanche, l'adresse IP de la machine devient visible comme nœud du DHT, et `--meta` comme `crawl.mjs` ouvrent
  de courtes connexions vers des pairs pour lire les métadonnées. Sur une connexion personnelle, c'est à lancer en
  connaissance de cause. Un serveur loué est plus neutre.

## État

- Testé sur un réseau simulé local (10 tests) : annonce, recherche des pairs, lecture et contrôle des métadonnées,
  échantillonnage, reconnaissance du film.
- **Pas encore lancé sur le vrai réseau** : l'environnement de développement bloque l'UDP. Les chiffres réels (temps,
  taux de réponse BEP 33 et BEP 51, part de français) restent à mesurer.
