## Tests visuels : 94/97 captures conformes

| Capture | Problème |
|---|---|
| `mobile/fiche-film.png` | capture différente de la référence : 0.82 % des pixels (max 0.2 %) |
| `mobile/fiche-serie.png` | capture différente de la référence : 0.99 % des pixels (max 0.2 %) |
| `tablet/fiche-film.png` | capture différente de la référence : 0.74 % des pixels (max 0.2 %) |
| (exceptions) | classe « is-available » gelée mais plus rencontrée : la retirer de visual-unstyled-classes (scripts/arch/baselines.json) |

Hôtes coupés par le réseau factice : api.tvmaze.com, github.com, imkaptain.github.io, o4511078519078912.ingest.de.sentry.io, query.wikidata.org, raw.githubusercontent.com, upload.wikimedia.org

Captures, références et différences : artefact « captures-visuelles » du run (index.html).