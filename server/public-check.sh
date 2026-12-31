#!/usr/bin/env bash
# Runs the public site checks (monitoring/supercheck/public.pw.ts) in a real
# browser against https://meabeclick.com, like a visitor. Exits non-zero when
# one fails, and meabeclick-public-check.service then sends the alert.
#
# The image is built on the first run. After changing the Dockerfile:
#   docker image rm meabeclick-public-check
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=meabeclick-public-check
docker image inspect "$IMAGE" >/dev/null 2>&1 \
  || docker build -q -t "$IMAGE" - < monitoring/supercheck/Dockerfile

exec docker run --rm --init --name "$IMAGE" --memory 1g \
  -v "$PWD/monitoring:/check/monitoring:ro" "$IMAGE" \
  node_modules/.bin/playwright test --config monitoring/supercheck/playwright.config.mjs \
  --reporter line --output /tmp/results
