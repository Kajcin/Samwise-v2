#!/bin/sh
# Restores a backup into the database, replacing what's there. Stop the API first:
#   docker compose -f deploy/compose.yml stop api
#   docker compose -f deploy/compose.yml run --rm --entrypoint sh backup /scripts/restore.sh /backups/db/samwise-2026-12-01.dump
#   docker compose -f deploy/compose.yml start api
# Photos: copy /backups/photos back into the photo volume if they were lost too
# (deploy/README.md, "Restoring").
set -eu
export PGHOST="${PGHOST:-db}" PGUSER="${PGUSER:-samwise}" PGDATABASE="${PGDATABASE:-samwise}"

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Usage: restore.sh /backups/db/samwise-YYYY-MM-DD.dump" >&2
  ls /backups/db >&2 2>/dev/null || true
  exit 1
fi

pg_restore --list "$file" >/dev/null
echo "Restoring $file into $PGDATABASE (replacing its contents)…"
pg_restore --clean --if-exists --no-owner --single-transaction --dbname="$PGDATABASE" "$file"
echo "Restored. Start the API again."
