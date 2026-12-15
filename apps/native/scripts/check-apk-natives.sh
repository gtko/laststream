#!/usr/bin/env bash
# Vérifie qu'un APK de l'app native peut charger toutes ses bibliothèques C++ (repris de apps/tauri/scripts).
#
# Pour chaque ABI : chaque symbole de libc++ (`std::__ndk1`) demandé par une bibliothèque de l'APK doit être fourni par le
# libc++_shared.so empaqueté, et ce libc++_shared.so doit être celui de libmpv (même empreinte que dans l'AAR). Avec une copie
# plus ancienne venue d'une autre dépendance, libmpv.so refuse de se charger (std::from_chars / std::to_chars absents) et le
# lecteur est indisponible. libmpv.so doit être présent pour arm64-v8a et armeabi-v7a (box Android TV, téléphones).
#
# Usage : check-apk-natives.sh chemin/vers/app.apk [libmpv.aar]
#   libmpv.aar : AAR de référence pour comparer libc++_shared.so ; par défaut, celui du cache Gradle (dev.jdtech.mpv:libmpv).
set -euo pipefail

apk="${1:?usage: check-apk-natives.sh app.apk [libmpv.aar]}"
aar="${2:-}"
if [ -z "$aar" ]; then
  version="$(sed -n 's/^libmpvAndroid *= *"\(.*\)"/\1/p' "$(dirname "$0")/../gradle/libs.versions.toml")"
  aar="$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/dev.jdtech.mpv/libmpv/$version" -name '*.aar' 2>/dev/null | head -n 1 || true)"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unzip -q -o "$apk" 'lib/*' -d "$work"
if [ -n "$aar" ] && [ -f "$aar" ]; then unzip -q -o "$aar" 'jni/*/libc++_shared.so' -d "$work/aar"; else echo "::warning::AAR libmpv introuvable : empreinte de libc++_shared.so non comparée"; fi

status=0
checked=0
for required in arm64-v8a armeabi-v7a; do
  [ -f "$work/lib/$required/libmpv.so" ] || { echo "::error::$required : libmpv.so absent de l'APK"; status=1; }
  [ -f "$work/lib/$required/libc++_shared.so" ] || { echo "::error::$required : libc++_shared.so absent de l'APK"; status=1; }
done

for dir in "$work"/lib/*/; do
  abi="$(basename "$dir")"
  cxx="$dir/libc++_shared.so"
  [ -f "$cxx" ] || continue
  ref="$work/aar/jni/$abi/libc++_shared.so"
  if [ -f "$ref" ] && ! cmp -s "$cxx" "$ref"; then
    echo "::error::$abi : libc++_shared.so de l'APK n'est pas celui de libmpv"
    status=1
  fi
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
done

if [ "$checked" -eq 0 ]; then echo "::error::aucune bibliothèque native trouvée dans $apk"; exit 1; fi
[ "$status" -eq 0 ] && echo "OK : $checked bibliothèques natives chargeables, libc++_shared.so de libmpv, libmpv.so en arm64-v8a et armeabi-v7a."
exit "$status"
