#!/usr/bin/env bash
# Restores a dump written by backup.sh.
#
#   bash /scripts/restore.sh --check <file>   restore drill: loads the dump into a scratch database, prints the row
#                                             counts and drops the scratch database. The live database is not touched.
#   bash /scripts/restore.sh <file>           replaces the live database. Stop the server first. The old database is
#                                             kept under a new name, which this script prints.
#
# Runs inside the `backup` service, for example:
#   docker compose -f infra/docker-compose.yml exec backup bash /scripts/restore.sh --check /backups/<file>
set -euo pipefail

usage() {
  echo "usage: restore.sh [--check] <file>" >&2
  exit 2
}

check=0
if [[ "${1:-}" == "--check" ]]; then
  check=1
  shift
fi
[[ $# -eq 1 ]] || usage
file="$1"
if [[ ! -f "$file" ]]; then
  echo "restore: no such file: $file" >&2
  exit 1
fi

# The server applies its migrations only when it starts, so it must not run on across a restore of an older dump.
# Postgres alone does not prevent that: it refuses to rename a database only while a connection to it is open.
if [[ $check -eq 0 ]] && timeout 5 bash -c ': </dev/tcp/server/4000' 2>/dev/null; then
  echo "restore: the server is running. Stop it first: docker compose -f infra/docker-compose.yml stop server" >&2
  exit 1
fi

live="${PGDATABASE:?PGDATABASE is not set}"
stamp="$(date -u +%Y%m%d%H%M%S)"
scratch="${live}_restore_${stamp}"
old="${live}_before_${stamp}"

# Commands that create, drop or rename a database must run from another one.
admin() { psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname=postgres "$@"; }

drop_scratch() { dropdb --if-exists --maintenance-db=postgres "$scratch"; }
trap drop_scratch EXIT

createdb --maintenance-db=postgres "$scratch"
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$scratch" "$file"

echo "restore: rows in $file"
for table in schema_migrations players sessions hands player_hand_facts; do
  echo "  $table: $(psql --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --dbname="$scratch" --command="select count(*) from $table")"
done

if [[ $check -eq 1 ]]; then
  echo "restore: check passed, the live database was not touched"
  exit 0
fi

# Both renames are one transaction: the live name never points at nothing.
admin --single-transaction \
  --command="alter database \"$live\" rename to \"$old\"" \
  --command="alter database \"$scratch\" rename to \"$live\""
trap - EXIT

echo "restore: done. The previous database is kept as $old."
echo "restore: when the restored one is checked, drop it with: dropdb --maintenance-db=postgres $old"
