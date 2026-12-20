#!/usr/bin/env bash
set -euo pipefail

# Forced SSH command for production promotion.
# Reads the exact commit SHA and CI-verified image digest from stdin,
# verifies the checkout and GHCR image under an exclusive lock, deploys without
# pulling an unverified tag, and confirms the running container image ID.
#
# TRANSITIONAL (lean-loop cutover, 2026-12): the readiness check and the lease
# wait accept both the old image (/api/me, /booking, results.db) and the new
# one (/healthz, /book, meabeclick.db), so this can be installed before the
# cutover merge and still deploy or roll back the old image. The old branch is
# removed in a follow-up after the cutover (runbook step D1).
if ! IFS= read -r -n 41 -t 5 commit || [[ ! "$commit" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Expected a full Git commit SHA' >&2
  exit 2
fi
if ! IFS= read -r -n 72 -t 5 digest || [[ ! "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]; then
  echo 'Expected one sha256 image digest' >&2
  exit 2
fi

repo_dir=${PRODUCTION_REPO_DIR:-/home/meabeclick/mea-beclick}
lock_file=${PRODUCTION_LOCK_FILE:-/home/meabeclick/.production-deploy.lock}
repository=${PRODUCTION_IMAGE_REPO:-ghcr.io/its-nix/meabeclick}

cd "$repo_dir"
# Recreating the app container kills a background job in flight (an old
# native lesson preparation, 10-45 minutes of Codex work, or a new practice
# generation). Before taking the lock, wait, bounded, while a job in the
# running app holds a live lease. Waiting outside the lock keeps
# newer requests queued on it within their own deadline, and the origin/main
# check below still runs afterwards. The worker recovers expired leases, so
# deploying after the cap only costs that job a retry. A missing app or a
# failed check never blocks the deploy. Logs counts only.
lesson_wait_cap=1800
lesson_poll=30
if [[ "${PRODUCTION_LESSON_WAIT_SECONDS:-}" =~ ^(0|[1-9][0-9]{0,3})$ ]]; then lesson_wait_cap=$PRODUCTION_LESSON_WAIT_SECONDS; fi
if [[ "${PRODUCTION_LESSON_POLL_SECONDS:-}" =~ ^[1-9][0-9]{0,2}$ ]]; then lesson_poll=$PRODUCTION_LESSON_POLL_SECONDS; fi
# Leases are counted in both databases; a missing file or table counts as 0.
lease_check='const { DatabaseSync } = require("node:sqlite");
const { existsSync } = require("node:fs");
const now = new Date().toISOString();
function count(file, sql, ...args) {
  if (!existsSync(file)) return 0;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try { return Number(db.prepare(sql).get(...args).live); }
  catch (e) { if (/no such table/.test(String(e && e.message))) return 0; throw e; }
  finally { db.close(); }
}
const live = count("/app/data/results.db", "SELECT COUNT(*) AS live FROM native_lesson_jobs WHERE state = ? AND lease_until > ?", "preparing", now)
  + count("/app/data/meabeclick.db", "SELECT COUNT(*) AS live FROM jobs WHERE state = ? AND lease_until > ?", "running", now);
process.stdout.write(String(live));'
lesson_waited=0
lesson_started=$SECONDS
while :; do
  current_app=$(timeout --kill-after=5s 10s docker ps --quiet \
    --filter label=com.docker.compose.project=mea-beclick \
    --filter label=com.docker.compose.service=app </dev/null 2>/dev/null) || current_app='?'
  if [[ -z "$current_app" ]]; then
    echo 'No running production app; not waiting for background jobs'
    break
  fi
  # Name which step failed, so a permanently broken check shows in the log.
  check_problem=''
  if ! [[ "$current_app" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    check_problem='container lookup failed'
  else
    live_leases=$(timeout --kill-after=5s 15s docker exec "$current_app" node --no-warnings -e "$lease_check" </dev/null 2>/dev/null) ||
      check_problem="lease query exited $?"
    if [[ -z "$check_problem" && ! "$live_leases" =~ ^[0-9]+$ ]]; then check_problem='lease query returned no count'; fi
  fi
  if [[ -n "$check_problem" ]]; then
    printf 'Could not check background jobs in the running production app (%s); deploying without waiting\n' "$check_problem"
    break
  fi
  if (( live_leases == 0 )); then
    if (( lesson_waited > 0 )); then
      printf 'Job leases cleared after %ss; deploying\n' "$lesson_waited"
    fi
    break
  fi
  if (( lesson_waited >= lesson_wait_cap )); then
    printf '%s live job lease(s) remain after %ss; deploying anyway\n' "$live_leases" "$lesson_waited"
    break
  fi
  printf '%s waiting for %s live job lease(s) before recreating production (%ss of %ss)\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$live_leases" "$lesson_waited" "$lesson_wait_cap"
  sleep "$lesson_poll"
  # Wall-clock time, so slow docker checks count against the cap too.
  lesson_waited=$((SECONDS - lesson_started))
done

exec 9>"$lock_file"
flock --exclusive --wait 240 9

bounded() {
  # Keep the lock in this shell even if a child starts other processes.
  timeout --kill-after=5s "$@" 9>&-
}

# Fetch main and confirm this commit is still the tip before changing the box.
bounded 30s git fetch --quiet origin main </dev/null
tip=$(bounded 10s git rev-parse origin/main)
if [[ ! "$tip" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Could not resolve origin/main commit SHA' >&2
  exit 1
fi
if [[ "$tip" != "$commit" ]]; then
  printf 'Skipped production commit %s because main is %s\n' "$commit" "$tip"
  exit 0
fi

# Fast-forward strictly to the verified commit SHA, never past it.
bounded 20s git merge --ff-only "$commit" </dev/null
head_sha=$(bounded 10s git rev-parse HEAD)
if [[ "$head_sha" != "$commit" ]]; then
  printf 'Expected checkout HEAD %s, got %s\n' "$commit" "$head_sha" >&2
  exit 1
fi

umask 077
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

# Pull the immutable CI-verified digest and the commit tag, and verify
# both resolve to the exact same image ID before Compose starts the app.
digest_ref="$repository@$digest"
tag_ref="$repository:$commit"
if ! bounded 5s docker image inspect "$digest_ref" >/dev/null 2>&1; then
  bounded 90s docker pull "$digest_ref"
fi
expected_id=$(bounded 5s docker image inspect "$digest_ref" --format '{{.Id}}')
if [[ -z "$expected_id" ]]; then
  printf 'Could not inspect pulled digest image %s\n' "$digest_ref" >&2
  exit 1
fi

bounded 90s docker pull "$tag_ref"
tag_id=$(bounded 5s docker image inspect "$tag_ref" --format '{{.Id}}')
if [[ "$tag_id" != "$expected_id" ]]; then
  printf 'Commit tag %s (%s) does not match verified digest %s (%s)\n' \
    "$tag_ref" "$tag_id" "$digest_ref" "$expected_id" >&2
  exit 1
fi

# Pin the effective Compose app image to the immutable verified digest in a
# final override file so a host-local docker-compose.override.yml cannot
# substitute another cached image when Compose starts.
pin_compose="$work_dir/pin-image.compose.yml"
printf 'services:\n  app:\n    image: %s\n' "$digest_ref" > "$pin_compose"
compose=(docker compose -f docker-compose.yml)
if [[ -f docker-compose.override.yml ]]; then
  compose+=(-f docker-compose.override.yml)
fi
compose+=(-f "$pin_compose")

export APP_TAG="$commit"
effective_image=$(bounded 15s "${compose[@]}" config --format json | node --input-type=module -e '
  import fs from "node:fs";
  const cfg = JSON.parse(fs.readFileSync(0, "utf8"));
  process.stdout.write(cfg?.services?.app?.image ?? "");
')
if [[ "$effective_image" != "$digest_ref" ]]; then
  printf 'Effective Compose app image %s does not match verified digest %s\n' \
    "${effective_image:-missing}" "$digest_ref" >&2
  exit 1
fi

# `up` runs with --pull never, so every other image the stack names (Caddy is
# pinned by digest) has to be on the box first, or the whole update fails.
other_images=$(bounded 15s "${compose[@]}" config --format json | node --input-type=module -e '
  import fs from "node:fs";
  const cfg = JSON.parse(fs.readFileSync(0, "utf8"));
  for (const [name, service] of Object.entries(cfg?.services ?? {})) {
    if (name !== "app" && service?.image) console.log(service.image);
  }
')
while IFS= read -r image; do
  [[ -n "$image" ]] || continue
  if ! bounded 5s docker image inspect "$image" >/dev/null 2>&1; then
    bounded 90s docker pull "$image"
  fi
done <<<"$other_images"

bounded 45s "${compose[@]}" up -d --no-build --pull never

container=$(bounded 5s "${compose[@]}" ps --quiet app)
running_id=$(bounded 5s docker inspect "$container" --format '{{.Image}}')
if [[ "$running_id" != "$expected_id" ]]; then
  printf 'Running production container image %s does not match verified image %s\n' \
    "$running_id" "$expected_id" >&2
  exit 1
fi

bounded 90s docker exec -i "$container" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const app = 'http://127.0.0.1:3000';
const request = path => fetch(app + path, { redirect: 'manual', signal: AbortSignal.timeout(3000) });

// New image: /healthz and /book. Old image (until the cutover settles): /api/me and /booking.
async function newReady() {
  const health = await request('/healthz');
  if (!health.ok || JSON.stringify(await health.json()) !== '{"ok":true}') return false;
  const book = await request('/book');
  return book.status === 200 && /<h1(?:\s[^>]*)?>קביעת שיעור<\/h1>/.test(await book.text());
}
async function oldReady() {
  const me = await request('/api/me');
  if (!me.ok || JSON.stringify(await me.json()) !== '{"authenticated":false}') return false;
  const booking = await request('/booking');
  return booking.status === 200 && /<h1(?:\s[^>]*)?>הזמנת שיעור<\/h1>/.test(await booking.text());
}

let ready = false;
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    // Each check stands alone: the old image answers /healthz with an HTML 404.
    ready = (await newReady().catch(() => false)) || (await oldReady().catch(() => false));
    if (ready) break;
  } catch {}
  await delay(1000);
}
assert.ok(ready, 'production app started: /healthz and /book (or the old /api/me and /booking) answer');
JS

printf 'Deployed and verified production commit %s (%s)\n' "$commit" "$digest"
