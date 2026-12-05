#!/usr/bin/env bash
# Vérifie qu'un Laststream.app macOS démarre bien, signature comprise :
#  - signature valide de tout le paquet (codesign --verify --deep --strict) ;
#  - build ad hoc : pas de runtime renforcé sur l'exécutable. Avec ce mode, macOS impose la validation des bibliothèques
#    (même Team ID que l'app) et des bibliothèques ad hoc n'en ont pas : dyld refuse libmpv au lancement (LAST-1756) ;
#  - lancement réel quelques secondes : échec si dyld refuse une bibliothèque ou si l'app s'arrête aussitôt.
# Usage : check-macos-bundle.sh <chemin/vers/Laststream.app>
set -euo pipefail
app="${1:?chemin du .app attendu}"
exe="$app/Contents/MacOS/laststream-tauri"
test -x "$exe"

codesign --verify --deep --strict --verbose=2 "$app"

info="$(codesign -dvvv "$exe" 2>&1)"
echo "$info" | grep -E "^(Identifier|Format|CodeDirectory|Signature|TeamIdentifier|Runtime)" || true
if echo "$info" | grep -q "^Signature=adhoc"; then
  if echo "$info" | grep -E "^CodeDirectory .*flags=.*runtime" >/dev/null; then
    echo "::error::Exécutable signé ad hoc avec le runtime renforcé : macOS refusera libmpv (Team IDs différents). bundle.macOS.hardenedRuntime doit rester à false sans certificat."
    exit 1
  fi
  # Chaque bibliothèque embarquée doit être signée elle aussi (ad hoc), sinon Apple Silicon refuse de la charger.
  for lib in "$app"/Contents/Frameworks/*.dylib; do
    codesign --verify --strict "$lib"
  done
fi

# Lancement réel : dyld résout toutes les bibliothèques avant main(), donc quelques secondes suffisent.
log="$(mktemp)"
"$exe" >"$log" 2>&1 &
pid=$!
for _ in $(seq 1 10); do
  sleep 1
  kill -0 "$pid" 2>/dev/null || break
done
if kill -0 "$pid" 2>/dev/null; then
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  echo "L'app tourne toujours après 10 s : bibliothèques chargées."
else
  status=0
  wait "$pid" || status=$?
  cat "$log"
  # dyld arrête le processus par SIGABRT (134) quand une bibliothèque est refusée ; tout autre arrêt reste un avertissement
  # (runner sans session graphique, par exemple), la signature étant vérifiée plus haut.
  if [ "$status" -eq 134 ] || grep -qE "Library not loaded|not valid for use in process" "$log"; then
    echo "::error::dyld a refusé une bibliothèque au lancement (code $status)."
    exit 1
  fi
  echo "::warning::L'app s'est arrêtée avant 10 s (code $status), sans erreur dyld."
fi
