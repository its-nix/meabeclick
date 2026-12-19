#!/usr/bin/env bash
# The nightly backup of the site's database (meabeclick-backup.service).
#
# Runs on the host as the meabeclick user via systemd --user, and runs the
# backup INSIDE the app container: production has no Node on the host, and
# the container already holds the code, the database mount and the Drive
# settings. scripts/backend/backup-db.mjs writes a consistent snapshot
# (VACUUM INTO) to /app/data/backups — ./data/backups on the host — then
# uploads it to the owner's Drive, MeaBeclick/backups/. Each place keeps 14
# days. With Drive not connected the local copy still runs and the last line
# says "local only".
#
# The container is found by the deploy script's own selector: `docker
# compose exec` would need APP_TAG set to the running commit.
set -euo pipefail
cd "$(dirname "$0")/.."

c=$(docker ps -q \
  --filter label=com.docker.compose.project=mea-beclick \
  --filter label=com.docker.compose.service=app | head -n 1)
if [ -z "$c" ]; then
  echo "app container not running" >&2
  exit 1
fi
exec docker exec "$c" node scripts/backend/backup-db.mjs
