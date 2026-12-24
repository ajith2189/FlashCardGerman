#!/usr/bin/env bash
# Replaces the database and the stored media with a backup made by deploy/backup.sh.
# The current state is backed up first, and the backup is loaded next to the live database before anything is replaced.
# Usage: deploy/restore.sh backups/manual/<time>
set -euo pipefail
dir=$(cd "${1:?usage: deploy/restore.sh backups/manual/<time>}" && pwd)
cd "$(dirname "$0")/.."

[[ -s "$dir/db.dump" && -s "$dir/media.tar" ]] || { echo "No complete backup in $dir" >&2; exit 1; }
tar -tf "$dir/media.tar" >/dev/null

read -rp "This REPLACES all current data with $dir. Type RESTORE to continue: " answer
[[ "$answer" == RESTORE ]] || { echo "Nothing was changed."; exit 1; }

echo "1/4 Backing up the current state"
deploy/backup.sh

echo "2/4 Loading the backup into a separate database"
docker compose exec -T postgres sh -c '
  dropdb -U "$POSTGRES_USER" --if-exists "${POSTGRES_DB}_restore" &&
  createdb -U "$POSTGRES_USER" "${POSTGRES_DB}_restore"' </dev/null
docker compose exec -T postgres sh -c '
  pg_restore -U "$POSTGRES_USER" -d "${POSTGRES_DB}_restore" --exit-on-error --no-owner' <"$dir/db.dump"

echo "3/4 Replacing the data"
docker compose stop api
docker compose exec -T postgres sh -c '
  dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" &&
  psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q \
    -c "ALTER DATABASE \"${POSTGRES_DB}_restore\" RENAME TO \"$POSTGRES_DB\""' </dev/null
docker compose run --rm --no-deps -T --entrypoint sh api -c '
  find /app/data/media -mindepth 1 -delete && tar -C /app/data/media -xf -' <"$dir/media.tar"

echo "4/4 Starting the app"
docker compose start api
echo "Restored from $dir. The previous state is the newest folder in backups/manual."
