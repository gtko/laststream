#!/usr/bin/env bash
# Modèle de floutage des scènes sensibles (LAST-1736) embarqué dans l'installeur Windows et l'APK : copié depuis la release
# `models-sensitive-v1` (workflow models.yml) dans <dossier>/models/, vérifié par son empreinte.
#
#   bash scripts/fetch-models.sh <dossier>
#
# Sans la release (workflow pas encore lancé) ou en cas d'erreur réseau, le build continue sans le modèle : l'app le
# télécharge alors à l'activation de l'option, comme sur le web. Code de sortie 0 dans tous les cas ; le fichier est
# présent si et seulement si son empreinte est la bonne.
set -uo pipefail

dir="${1:?dossier de destination}"
name="tinyclip40-vision-int8.onnx.gz"
sha="c87ef293477cc6c7931b07e662028b924cb81731e4bcb7940b5764cf0112c5b6"
repo="${GITHUB_REPOSITORY:-gtko/laststream}"
url="https://github.com/$repo/releases/download/models-sensitive-v1/$name"

mkdir -p "$dir/models"
out="$dir/models/$name"
if [ -s "$out" ] && echo "$sha  $out" | sha256sum -c --status; then
  echo "Modèle déjà présent : $out"
  exit 0
fi
rm -f "$out"
for attempt in 1 2 3; do
  if curl -fsSL --retry 2 -o "$out.part" "$url" && echo "$sha  $out.part" | sha256sum -c --status; then
    mv "$out.part" "$out"
    echo "Modèle embarqué : $out ($(wc -c < "$out") octets)"
    exit 0
  fi
  rm -f "$out.part"
  sleep $((attempt * 5))
done
echo "::warning::Modèle de floutage absent ($url) : l'app le téléchargera à l'activation de l'option."
exit 0
