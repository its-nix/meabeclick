#!/usr/bin/env bash
# Smoke-tests a release image before it is published: the app boots on an
# empty data directory, the public pages answer, the old booking link
# redirects, and the server scripts run inside the container.
# Usage: scripts/smoke-release-image.sh IMAGE
set -euo pipefail

image=${1:?Usage: smoke-release-image.sh IMAGE}
data=$(mktemp -d)
# The container runs as uid 1000 (node), which may not own this directory.
chmod 0777 "$data"

# No .env, no credentials, no published port, no outbound network.
container=$(docker run --detach --pull never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m \
  --volume "$data:/app/data" \
  --env PORT=3000 \
  --env SITE_URL=http://127.0.0.1:3000 \
  --env DATA_DIR=/app/data \
  --env CODEX_HOME=/app/data/ci-codex \
  --env MEABECLICK_JOBS=off \
  "$image")

cleanup() {
  local status=$?
  if [[ "$status" != 0 ]]; then docker logs "$container" >&2 || true; fi
  docker rm --force --volumes "$container" >/dev/null || true
  # Files the container wrote belong to its uid; remove them from inside a
  # throwaway container when the host user cannot.
  rm -rf "$data" 2>/dev/null || docker run --rm --network none --volume "$data:/d" --entrypoint sh "$image" -c 'rm -rf /d/* /d/.[!.]*' >/dev/null 2>&1 || true
  rm -rf "$data" 2>/dev/null || true
}
trap cleanup EXIT

# The checks run inside the container, so the app can stay on its own loopback.
docker exec -i "$container" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3000';
const request = (path) => fetch(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(5000) });

const deadline = Date.now() + 60_000;
let healthy = false;
while (Date.now() < deadline) {
  try {
    const res = await request('/healthz');
    if (res.ok && JSON.stringify(await res.json()) === '{"ok":true}') { healthy = true; break; }
  } catch {}
  await delay(500);
}
assert.ok(healthy, '/healthz answers {"ok":true} within 60 s');

const book = await request('/book');
assert.equal(book.status, 200, '/book renders');
assert.match(await book.text(), /<h1(?:\s[^>]*)?>קביעת שיעור<\/h1>/, '/book shows its heading');
assert.equal((await request('/signin')).status, 200, '/signin renders');
const old = await request('/booking?x=1');
assert.equal(old.status, 308, '/booking redirects permanently');
assert.equal(old.headers.get('location'), '/book?x=1', '/booking keeps its query');
const proof = await request('/googlee4e7a66298594aeb.html');
assert.equal(proof.status, 200, 'the Google domain ownership proof stays public');
console.log('pages: ok');
JS

docker exec "$container" sh -c 'mkdir -p "$CODEX_HOME" && codex --version' >/dev/null
docker exec "$container" node -e "process.exit(process.features.typescript ? 0 : 1)"
docker exec "$container" node scripts/backend/import-old-db.mjs --help >/dev/null
last=$(docker exec "$container" node scripts/backend/backup-db.mjs 2>/dev/null | tail -n 1)
[[ "$last" == "local only" ]] || { echo "backup-db.mjs ended with: $last" >&2; exit 1; }
echo "Release image smoke passed: health, /book, /signin, /booking redirect, codex, type stripping, backup"
