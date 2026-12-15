#!/usr/bin/env bash
# Le paquet de bureau embarque un Java réduit (jlink) : un module oublié ne casse que l'app INSTALLÉE (ex. lecteur
# « java/lang/management/ManagementFactory » le 2026-12-15), jamais les tests qui tournent sur un JDK complet.
# Délègue à la tâche Gradle checkJlinkModules : elle compare la liste jlinkModules de desktopApp/build.gradle.kts
# aux modules que jdeps demande aux jars du runtime bureau, et échoue en nommant ceux qui manquent.
set -euo pipefail
cd "$(dirname "$0")/.."
./gradlew -q --no-daemon :desktopApp:checkJlinkModules
echo "OK : modules du runtime embarqué complets."