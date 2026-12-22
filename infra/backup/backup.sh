#!/usr/bin/env bash
# Writes one dated, compressed dump of the database and keeps the newest BACKUP_KEEP of them.
# Exits non-zero on any failure, and a failed run never deletes an older dump.
#
# Runs inside the `backup` service (infra/docker-compose.yml), which sets PGHOST, PGUSER, PGPASSWORD and PGDATABASE:
#   docker compose -f infra/docker-compose.yml exec backup bash /scripts/backup.sh
set -euo pipefail
# Dumps hold wallet addresses, usernames and session hashes: readable by their owner only.
umask 077

dir="${BACKUP_DIR:-/backups}"
keep="${BACKUP_KEEP:-14}"

if ! [[ "$keep" =~ ^[1-9][0-9]*$ ]]; then
  echo "backup: BACKUP_KEEP must be a whole number from 1, got '$keep'" >&2
  exit 1
fi
if [[ ! -d "$dir" ]]; then
  echo "backup: $dir does not exist" >&2
  exit 1
fi

name="telcoinpoker-$(date -u +%Y%m%dT%H%M%SZ).dump"
partial="$dir/$name.partial"
trap 'rm -f -- "$partial"' EXIT

# The custom format is compressed, and pg_restore can list and check it.
pg_dump --format=custom --compress=9 --no-owner --no-privileges --file="$partial"
# A dump that cannot be listed is not a backup.
pg_restore --list "$partial" >/dev/null
mv -- "$partial" "$dir/$name"

# The names sort by time, so the newest come last.
shopt -s nullglob
dumps=("$dir"/telcoinpoker-*.dump)
excess=$((${#dumps[@]} - keep))
for ((i = 0; i < excess; i++)); do
  rm -- "${dumps[i]}"
done

echo "backup: wrote $dir/$name ($(stat -c %s "$dir/$name") bytes)"
