#!/usr/bin/env bash
set -uo pipefail

attempts="${RETRY_ATTEMPTS:-3}"
delay="${RETRY_DELAY:-30}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

pattern='was not found in any of the following sources|Could not resolve|could not resolve plugin artifact|Could not (GET|HEAD|download)|Read timed out|Connect timed out|Connection reset|Remote host terminated the handshake|Received status code (408|425|429|500|502|503|504)|http status: (408|425|429|500|502|503|504)|Downloading https://services\.gradle\.org/.*(Exception|failed)'

for attempt in $(seq 1 "$attempts"); do
  "$@" 2>&1 | tee "$log"
  status="${PIPESTATUS[0]}"
  [ "$status" -eq 0 ] && exit 0
  if [ "$attempt" -ge "$attempts" ] || ! grep -Eq "$pattern" "$log"; then
    exit "$status"
  fi
  echo "::warning::Erreur réseau (essai $attempt sur $attempts), nouvel essai dans ${delay} s"
  sleep "$delay"
  delay=$((delay * 2))
done
