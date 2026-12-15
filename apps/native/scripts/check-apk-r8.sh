#!/usr/bin/env bash
# Vérifie l'APK publié (R8 activé) sans appareil : ce que R8 ne doit pas casser et ce qui accélère le démarrage.
#  - MainActivity présente (point d'entrée déclaré dans le manifeste) ;
#  - pont JNI de libmpv intact : dev.jdtech.mpv.MPVLib et les méthodes appelées PAR NOM depuis le code natif
#    (event, eventProperty, eventEndFile, logMessage, nativeCreate…) ni renommées ni retirées ;
#  - sérialiseurs kotlinx des modèles du domaine présents (méthode serializer() des compagnons @Serializable) ;
#  - profil de référence compilé (assets/dexopt/baseline.prof + .profm) et ProfileInstaller embarqué pour l'installer
#    hors Play Store ;
#  - code réellement réduit (mapping R8 non vide).
# Usage : check-apk-r8.sh app-release.apk [mapping.txt]
set -euo pipefail

apk="${1:?usage: check-apk-r8.sh app-release.apk [mapping.txt]}"
mapping="${2:-$(dirname "$0")/../androidApp/build/outputs/mapping/release/mapping.txt}"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android-sdk}}"
dexdump="$(ls -1 "$sdk"/build-tools/*/dexdump 2>/dev/null | sort -V | tail -n 1)"
[ -x "$dexdump" ] || { echo "::error::dexdump introuvable dans $sdk/build-tools"; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unzip -q -o "$apk" 'classes*.dex' 'assets/dexopt/*' -d "$work" 2>/dev/null || true
for dex in "$work"/classes*.dex; do "$dexdump" "$dex"; done > "$work/dump.txt" 2>/dev/null

status=0
fail() { echo "::error::$1"; status=1; }
has_class() { grep -q "Class descriptor  : 'L$1;'" "$work/dump.txt"; }
# Méthode $2 déclarée dans la classe $1 (bloc de la classe dans la sortie de dexdump).
has_method() {
  awk -v cls="L$1;" -v m="$2" '
    /Class descriptor/ { inside = index($0, "'"'"'" cls "'"'"'") > 0 }
    inside && /name          :/ && index($0, "'"'"'" m "'"'"'") > 0 { found = 1 }
    END { exit found ? 0 : 1 }' "$work/dump.txt"
}

has_class app/laststream/android/MainActivity || fail "MainActivity absente de l'APK"
has_class dev/jdtech/mpv/MPVLib || fail "dev.jdtech.mpv.MPVLib retirée ou renommée : le lecteur ne démarrera pas"
for m in event eventProperty eventEndFile logMessage nativeCreate nativeInit nativeCommand; do
  has_method dev/jdtech/mpv/MPVLib "$m" || fail "MPVLib.$m absente ou renommée (appelée par nom depuis le code natif)"
done
# Sérialiseurs générés des modèles du domaine (décodage des réponses de l'API) : présents dans le code réduit (R8 les
# renomme, le mapping dit lesquels ont survécu).
serializers="$(grep -c '^app\.laststream\.core\..*\$\$serializer -> ' "$mapping" 2>/dev/null || true)"
[ "${serializers:-0}" -gt 0 ] || fail "aucun sérialiseur kotlinx (\$\$serializer) des modèles app.laststream.core dans l'APK"
[ -s "$work/assets/dexopt/baseline.prof" ] || fail "profil de référence absent (assets/dexopt/baseline.prof)"
[ -s "$work/assets/dexopt/baseline.profm" ] || fail "métadonnées du profil de référence absentes (assets/dexopt/baseline.profm)"
has_class androidx/profileinstaller/ProfileInstallReceiver || fail "ProfileInstaller absent : le profil ne sera pas installé hors Play Store"
[ -s "$mapping" ] || fail "mapping R8 absent ($mapping) : R8 n'a pas tourné"

if [ "$status" -eq 0 ]; then
  classes="$(grep -c "Class descriptor" "$work/dump.txt")"
  echo "OK : APK réduit par R8 ($classes classes), pont JNI libmpv intact, $serializers sérialiseurs du domaine, profil de référence de $(stat -c %s "$work/assets/dexopt/baseline.prof") octets."
fi
exit "$status"
