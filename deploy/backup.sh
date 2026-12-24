#!/usr/bin/env bash
# Full backup (database and stored media) into backups/manual/<time>. The stack has to be running.
# Usage: deploy/backup.sh
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

dir="backups/manual/$(date +%Y%m%d-%H%M%S)"
if ! mkdir -p backups/manual 2>/dev/null || [[ ! -w backups/manual ]]; then
  echo "The folder backups/ belongs to another user. Fix it once: sudo chown \"\$(id -u):\$(id -g)\" backups" >&2
  exit 1
fi
mkdir "$dir" # fails if it exists: a backup is never overwritten
chmod 700 "$dir" # it holds everything; umask alone is not enough on folders with default ACLs

docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  </dev/null >"$dir/db.dump"
# A one-off container, so this also works while the API is stopped.
docker compose run --rm --no-deps -T --entrypoint tar api -C /app/data/media -cf - . \
  </dev/null >"$dir/media.tar"

# Both files must be readable from start to end.
docker compose exec -T postgres sh -c 'pg_restore --file=/dev/null' <"$dir/db.dump"
tar -tf "$dir/media.tar" >/dev/null

echo "Backup written to $dir"
echo "Copy it to another machine, and keep .env (ENCRYPTION_KEY) somewhere safe, separately."
