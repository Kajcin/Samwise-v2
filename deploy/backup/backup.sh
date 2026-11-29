#!/bin/sh
# Nightly backups (the `backup` service in deploy/compose.yml, on the postgres:17 image):
#   /backups/db/samwise-YYYY-MM-DD.dump   pg_dump, custom format (pg_restore reads it)
#   /backups/photos/                      a copy of the uploaded photos (files are never
#                                         changed, only added or deleted, so new ones are copied)
# Keeps the last $KEEP_DAILY daily dumps, plus the dump of each month's 1st for
# $KEEP_MONTHLY months. Each dump is checked by listing its contents before it counts.
#
#   backup.sh          run now, then every day at $BACKUP_TIME (local time, TZ)
#   backup.sh --once   run now and stop
set -eu

: "${BACKUP_TIME:=02:30}"
: "${KEEP_DAILY:=14}"
: "${KEEP_MONTHLY:=12}"
export PGHOST="${PGHOST:-db}" PGUSER="${PGUSER:-samwise}" PGDATABASE="${PGDATABASE:-samwise}"

log() { echo "$(date '+%F %T') backup: $*"; }

backup() {
  mkdir -p /backups/db /backups/photos
  day=$(date +%F)
  file="/backups/db/samwise-$day.dump"
  pg_dump --format=custom --file="$file.partial"
  # A dump that can't be listed is no backup: keep the previous ones and say so.
  if ! pg_restore --list "$file.partial" >/dev/null; then
    log "the dump of $day is unreadable; kept the earlier ones"
    rm -f "$file.partial"
    return 1
  fi
  mv "$file.partial" "$file"
  log "database: $file ($(du -h "$file" | cut -f1))"

  if [ -d /photos ]; then
    cp -R -n /photos/. /backups/photos/
    log "photos: $(find /backups/photos -type f | wc -l) files"
  fi

  # Rotation: daily dumps older than KEEP_DAILY days go, except each month's 1st, which goes
  # after KEEP_MONTHLY months.
  find /backups/db -name 'samwise-*.dump' -mtime +"$KEEP_DAILY" ! -name 'samwise-*-01.dump' -delete
  find /backups/db -name 'samwise-*-01.dump' -mtime +"$((KEEP_MONTHLY * 31))" -delete
  find /backups/db -name '*.partial' -delete
}

seconds_until() {
  now=$(date +%s)
  next=$(date -d "today $1" +%s)
  [ "$next" -le "$now" ] && next=$(date -d "tomorrow $1" +%s)
  echo $((next - now))
}

if [ "${1:-}" = "--once" ]; then
  backup
  exit
fi

# The machine may have been off at backup time: back up now unless today's dump exists.
[ -f "/backups/db/samwise-$(date +%F).dump" ] || backup || true
while true; do
  wait=$(seconds_until "$BACKUP_TIME")
  log "next backup in $((wait / 3600))h $((wait % 3600 / 60))m"
  sleep "$wait"
  backup || true
done
