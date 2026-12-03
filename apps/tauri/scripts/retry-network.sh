#!/usr/bin/env bash
# Relance une commande de build Android quand elle échoue sur une erreur réseau de Gradle (portail de plugins,
# Maven Central, Google Maven) : le portail de plugins Gradle refuse ou coupe parfois les téléchargements depuis les
# runners GitHub (« Plugin [id: 'org.gradle.kotlin.kotlin-dsl'] was not found », « Could not GET », délai dépassé).
# Une erreur de compilation ou de test n'est pas relancée : elle échoue tout de suite.
#
# Usage : retry-network.sh <commande> [arguments...]
# Variables : RETRY_ATTEMPTS (3 par défaut), RETRY_DELAY (30 s, doublé à chaque essai).
set -uo pipefail

attempts="${RETRY_ATTEMPTS:-3}"
delay="${RETRY_DELAY:-30}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

pattern='was not found in any of the following sources|Could not resolve|could not resolve plugin artifact|Could not (GET|HEAD|download)|Read timed out|Connect timed out|Connection reset|Remote host terminated the handshake|Received status code (408|425|429|500|502|503|504)|Downloading https://services\.gradle\.org/.*(Exception|failed)'

for attempt in $(seq 1 "$attempts"); do
  "$@" 2>&1 | tee "$log"
  status="${PIPESTATUS[0]}"
  [ "$status" -eq 0 ] && exit 0
  if [ "$attempt" -ge "$attempts" ] || ! grep -Eq "$pattern" "$log"; then
    exit "$status"
  fi
  echo "::warning::Erreur réseau Gradle (essai $attempt sur $attempts), nouvel essai dans ${delay} s"
  sleep "$delay"
  delay=$((delay * 2))
done
