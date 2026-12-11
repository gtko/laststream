#!/usr/bin/env bash
# Vérifie qu'un APK peut charger toutes ses bibliothèques C++ : pour chaque ABI, chaque symbole de libc++ (`std::__ndk1`)
# demandé par une bibliothèque de l'APK doit être fourni par le libc++_shared.so empaqueté.
#
# Pourquoi : libVLC et libmpv livrent chacun leur libc++_shared.so, et l'APK n'en garde qu'un. Jusqu'à la v1.0.222, c'était
# celui de libVLC, plus ancien : libmpv.so ne trouvait pas `std::from_chars` / `std::to_chars` au chargement, mpv était
# déclaré indisponible et l'app Android ouvrait toujours l'ancien lecteur natif, à l'interface différente du web et de Windows.
#
# Usage : check-apk-natives.sh chemin/vers/app.apk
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
    # Symboles de la bibliothèque standard C++ du NDK demandés par cette bibliothèque.
    missing="$(nm -D --undefined-only "$so" | awk '{print $NF}' | sed 's/@.*//' | grep '__ndk1' | sort -u | comm -23 - "$work/defined" || true)"
    if [ -n "$missing" ]; then
      echo "::error::$abi/$name ne se chargera pas : symboles absents du libc++_shared.so empaqueté :"
      echo "$missing" | head -n 10
      status=1
    fi
    checked=$((checked + 1))
  done
  # Le lecteur unifié (mpv sous la page web) doit être présent dans chaque ABI.
  if [ ! -f "$dir/libmpv.so" ]; then echo "::error::$abi : libmpv.so absent de l'APK"; status=1; fi
done

if [ "$checked" -eq 0 ]; then echo "::error::aucune bibliothèque native trouvée dans $apk"; exit 1; fi
[ "$status" -eq 0 ] && echo "OK : $checked bibliothèques natives chargeables (libc++_shared.so compatible)."
exit "$status"
