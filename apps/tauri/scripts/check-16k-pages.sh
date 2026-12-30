#!/usr/bin/env bash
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
