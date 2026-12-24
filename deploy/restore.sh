#!/usr/bin/env bash
# Replaces the data with a backup:
#   deploy/restore.sh backups/manual/<time>               database and stored media, made by deploy/backup.sh
#   deploy/restore.sh backups/daily/gvs-<date>.sql.gz     database only, made every day; the media stay as they are
# The current state is backed up first, and the backup is loaded next to the live database before anything is replaced.
set -euo pipefail
usage='usage: deploy/restore.sh backups/manual/<time> | backups/daily/gvs-<date>.sql.gz'
source=$(realpath -ms -- "${1:?$usage}")
cd "$(dirname "$0")/.."

# The daily files belong to root. Without access to them, they are read through the backup container.
read_daily() {
  if [[ -r "$source" ]]; then
    gunzip -c "$source"
  else
    docker compose exec -T backup gunzip -c "/backups/${source#"$PWD/backups/"}" </dev/null
  fi
}

if [[ "$source" == *.sql.gz ]]; then
  kind=daily
  read_daily | tail -n 5 | grep 'PostgreSQL database dump complete' >/dev/null ||
    { echo "Not a complete daily backup: $source" >&2; exit 1; }
else
  kind=full
  [[ -s "$source/db.dump" && -s "$source/media.tar" ]] || { echo "No complete backup in $source" >&2; exit 1; }
  tar -tf "$source/media.tar" >/dev/null
fi

read -rp "This REPLACES all current data with $source. Type RESTORE to continue: " answer
[[ "$answer" == RESTORE ]] || { echo "Nothing was changed."; exit 1; }

echo "1/4 Backing up the current state"
deploy/backup.sh

echo "2/4 Loading the backup into a separate database"
docker compose exec -T postgres sh -c '
  dropdb -U "$POSTGRES_USER" --if-exists "${POSTGRES_DB}_restore" &&
  createdb -U "$POSTGRES_USER" "${POSTGRES_DB}_restore"' </dev/null
if [[ $kind == daily ]]; then
  read_daily | docker compose exec -T postgres sh -c '
    psql -U "$POSTGRES_USER" -d "${POSTGRES_DB}_restore" -v ON_ERROR_STOP=1 -q -o /dev/null'
else
  docker compose exec -T postgres sh -c '
    pg_restore -U "$POSTGRES_USER" -d "${POSTGRES_DB}_restore" --exit-on-error --no-owner' <"$source/db.dump"
fi
# Without fresh statistics the first searches take many seconds.
docker compose exec -T postgres sh -c '
  psql -U "$POSTGRES_USER" -d "${POSTGRES_DB}_restore" -q -c ANALYZE' </dev/null

echo "3/4 Replacing the data"
docker compose stop api
docker compose exec -T postgres sh -c '
  dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" &&
  psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q \
    -c "ALTER DATABASE \"${POSTGRES_DB}_restore\" RENAME TO \"$POSTGRES_DB\""' </dev/null
if [[ $kind == full ]]; then
  docker compose run --rm --no-deps -T --entrypoint sh api -c '
    find /app/data/media -mindepth 1 -delete && tar -C /app/data/media -xf -' <"$source/media.tar"
fi

echo "4/4 Starting the app"
docker compose start api
echo "Restored from $source. The previous state is the newest folder in backups/manual."
