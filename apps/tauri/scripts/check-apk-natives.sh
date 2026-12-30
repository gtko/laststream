#!/usr/bin/env bash
set -euo pipefail

apk="${1:?usage: check-apk-natives.sh app.apk}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unzip -q -o "$apk" 'lib/*' -d "$work"

status=0
checked=0
for dir in "$work"/lib/*/; do
  abi="$(basename "$dir")"
  cxx="$dir/libc++_shared.so"
  [ -f "$cxx" ] || continue
  nm -D --defined-only "$cxx" | awk '{print $NF}' | sed 's/@.*//' | sort -u > "$work/defined"
  for so in "$dir"*.so; do
    name="$(basename "$so")"
    [ "$name" = "libc++_shared.so" ] && continue
    missing="$(nm -D --undefined-only "$so" | awk '{print $NF}' | sed 's/@.*//' | grep '__ndk1' | sort -u | comm -23 - "$work/defined" || true)"
    if [ -n "$missing" ]; then
      echo "::error::$abi/$name ne se chargera pas : symboles absents du libc++_shared.so empaqueté :"
      echo "$missing" | head -n 10
      status=1
    fi
    checked=$((checked + 1))
  done
  if [ ! -f "$dir/libmpv.so" ]; then echo "::error::$abi : libmpv.so absent de l'APK"; status=1; fi
done

if [ "$checked" -eq 0 ]; then echo "::error::aucune bibliothèque native trouvée dans $apk"; exit 1; fi
[ "$status" -eq 0 ] && echo "OK : $checked bibliothèques natives chargeables (libc++_shared.so compatible)."
exit "$status"
