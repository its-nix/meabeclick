#!/usr/bin/env bash
set -euo pipefail
# Run from the source checkout matching the image. Only tracked test inputs
# travel into the disposable container.
cd "$(git rev-parse --show-toplevel)"
image=${1:?Pass a release image}
export COPYFILE_DISABLE=1
git ls-files -z -- tests/characterization/{student-games.test,harness}.mjs \
  tests/{booking-slot,simulated-lesson-review,visual-deck-fixture,central-drive-fixture,drive-access-fixture,lesson-provider-preload,lesson-author-fixture,next-lesson-author-fixture,learning-archive-fixture}.mjs |
  tar -czf - --null -T - |
  docker run --rm -i --network none --tmpfs /tmp:exec "$image" sh -ec '
    mkdir /tmp/lesson && cd /tmp/lesson
    tar xzf -
    for dir in node_modules build static templates; do ln -s "/app/$dir" "$dir"; done
    if [ -f /app/next/frontend/server.js ]; then
      ln -s /app/build-next-api build-next-api
      export MEABECLICK_TEST_RUNTIME=next
      export MEABECLICK_TEST_NEXT_STANDALONE=/app/next/frontend/server.js
    fi
    node --test tests/characterization/student-games.test.mjs
  '
