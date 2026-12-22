#!/usr/bin/env bash
# Main process of the `backup` service: takes a dump when the newest one is older than a day, and looks again every hour.
# So a restart does not add a dump, and a failed dump is tried again after an hour. The service's healthcheck turns
# unhealthy when no dump is younger than 26 hours.
set -uo pipefail

dir="${BACKUP_DIR:-/backups}"
MAX_AGE_MINUTES=1435
CHECK_SECONDS=3600

trap 'exit 0' TERM INT

while true; do
  if [[ -z "$(find "$dir" -maxdepth 1 -name 'telcoinpoker-*.dump' -mmin "-$MAX_AGE_MINUTES" -print -quit)" ]]; then
    bash "$(dirname "$0")/backup.sh" || echo "backup: FAILED, next try in $CHECK_SECONDS s" >&2
  fi
  # In the background, so that a stop signal ends the wait at once.
  sleep "$CHECK_SECONDS" &
  wait $!
done
