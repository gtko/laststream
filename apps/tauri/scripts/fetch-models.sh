#!/usr/bin/env bash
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
