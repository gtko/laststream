#!/usr/bin/env bash
# Le paquet de bureau embarque un Java réduit (jlink) : un module oublié ne casse que l'app INSTALLÉE (ex. lecteur
# « java/lang/management/ManagementFactory » le 2026-12-15), jamais les tests qui tournent sur un JDK complet.
# Échoue si un module suggéré par jdeps manque dans modules(...) de desktopApp/build.gradle.kts.
set -euo pipefail
cd "$(dirname "$0")/.."
suggested="$(./gradlew -q :desktopApp:suggestRuntimeModules 2>/dev/null | grep -o 'modules(.*)' | grep -o '"[^"]*"' | tr -d '"' || true)"
configured="$(grep -o 'modules(.*)' desktopApp/build.gradle.kts | grep -o '"[^"]*"' | tr -d '"')"
missing=0
for m in $suggested; do
  if ! grep -qx "$m" <<<"$configured"; then echo "Module Java manquant dans le paquet : $m"; missing=1; fi
done
[ "$missing" = 0 ] && echo "OK : modules du runtime embarqué complets (${suggested//$'\n'/ })"
exit "$missing"
