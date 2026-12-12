#!/usr/bin/env bash
# Vérifie qu'un APK ou un AAB prend en charge les pages mémoire de 16 Ko : chaque segment LOAD des bibliothèques natives
# 64 bits (arm64-v8a, x86_64) doit être aligné sur 16 Ko au moins.
#
# Pourquoi : Google Play refuse toute mise à jour d'une appli ciblant Android 15+ dont les .so 64 bits sont alignés sur
# 4 Ko (« L'appli doit prendre en charge les tailles de page de mémoire de 16 ko », bloquant depuis le 1er nov. 2025), et
# ces appareils ne chargent pas une telle bibliothèque. La v1.0.208 publiée sur Play avait la lib Rust alignée sur 4 Ko
# (corrigé dans build.rs, PR #306) ; ce contrôle tourne sur l'AAB réellement envoyé à Play, pas seulement sur celui de la CI.
#
# Les bibliothèques sont compressées dans l'archive (jniLibs.useLegacyPackaging = true) : l'alignement zip ne compte pas.
#
# Usage : check-16k-pages.sh chemin/vers/app.aab|app.apk
set -euo pipefail

archive="${1:?usage: check-16k-pages.sh app.aab|app.apk}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unzip -q -o "$archive" 'lib/arm64-v8a/*.so' 'lib/x86_64/*.so' 'base/lib/arm64-v8a/*.so' 'base/lib/x86_64/*.so' -d "$work" \
  2>/dev/null || true

mapfile -t libs < <(find "$work" -name '*.so' | sort)
if [ "${#libs[@]}" -eq 0 ]; then
  echo "::error::$archive : aucune bibliothèque native 64 bits trouvée"
  exit 1
fi

bad=0
for so in "${libs[@]}"; do
  for align in $(readelf -lW "$so" | awk '$1 == "LOAD" { print $NF }'); do
    if [ $((align)) -lt 16384 ]; then
      echo "::error::${so#"$work"/} : segment LOAD aligné sur $align (16 Ko exigés par Google Play)"
      bad=1
    fi
  done
done
[ "$bad" -eq 0 ] || exit 1
echo "Pages de 16 Ko : ${#libs[@]} bibliothèques 64 bits alignées ($archive)"
