## Tests visuels : 72/78 captures conformes

| Capture | Problème |
|---|---|
| `desktop/reglages-server.png` | taille de la capture changée : 821x320 → 821x321 |
| `desktop/reglages-sources.png` | taille de la capture changée : 821x2008 → 821x2534 |
| `mobile/reglages-server.png` | taille de la capture changée : 358x354 → 358x353 |
| `mobile/reglages-sources.png` | taille de la capture changée : 358x3084 → 358x3761 |
| `tv/reglages-server.png` | taille de la capture changée : 821x320 → 821x321 |
| `tv/reglages-sources.png` | taille de la capture changée : 821x2008 → 821x2534 |
| (exceptions) | violation « desktop/reglages-sources: aria-required-children » corrigée : la retirer de visual-a11y-violations (scripts/arch/baselines.json) |
| (exceptions) | violation « mobile/reglages-sources: aria-required-children » corrigée : la retirer de visual-a11y-violations (scripts/arch/baselines.json) |
| (exceptions) | violation « tv/reglages-sources: aria-required-children » corrigée : la retirer de visual-a11y-violations (scripts/arch/baselines.json) |

Hôtes coupés par le réseau factice : api.tvmaze.com, github.com, imkaptain.github.io, o4511078519078912.ingest.de.sentry.io, query.wikidata.org, raw.githubusercontent.com, upload.wikimedia.org

Captures, références et différences : artefact « captures-visuelles » du run (index.html).