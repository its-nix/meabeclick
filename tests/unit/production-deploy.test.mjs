import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { on, once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const currentCommit = 'a'.repeat(40);
const currentDigest = 'sha256:' + 'b'.repeat(64);
const newerCommit = 'c'.repeat(40);

async function fixture(t, {
  mainTip = currentCommit,
  tagImageId = 'sha256:verified-id',
  runningImageId = 'sha256:verified-id',
  overrideImage = null,
  forcedConfigImage = null,
  sidecarImage = null,
  sidecarCached = true,
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'prod-deploy-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'deploy-production.sh');
  const log = join(directory, 'ops.log');
  await copyFile(new URL('../../server/deploy-production.sh', import.meta.url), script);
  await writeFile(join(directory, 'docker-compose.yml'),
    'services:\n  app:\n    image: ghcr.io/its-nix/meabeclick:${APP_TAG}\n');
  if (overrideImage) {
    await writeFile(join(directory, 'docker-compose.override.yml'),
      `services:\n  app:\n    image: ${overrideImage}\n`);
  }

  await writeFile(join(directory, 'git'), `#!/bin/bash
printf 'git %s\\n' "$*" >> "$OPS_LOG"
case "$1" in
  fetch) exit 0 ;;
  rev-parse)
    if [[ "$2" == "origin/main" ]]; then printf '%s\\n' '${mainTip}'; else printf '%s\\n' '${currentCommit}'; fi
    ;;
  merge) exit 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  await writeFile(join(directory, 'docker'), `#!/bin/bash
printf 'docker APP_TAG=%s %s\\n' "\${APP_TAG:-}" "$*" >> "$OPS_LOG"
case "$1" in
  pull) exit 0 ;;
  image)
    if [[ -n '${sidecarImage ?? ''}' && "$3" == '${sidecarImage ?? ''}' ]]; then
      ${sidecarCached ? "printf 'sha256:sidecar-id\\n'" : 'exit 1'}
    elif [[ "$3" == *"@"* ]]; then
      printf 'sha256:verified-id\\n'
    else
      printf '%s\\n' '${tagImageId}'
    fi
    ;;
  compose)
    if [[ " $* " == *' config --format json'* ]]; then
      if [[ -n '${forcedConfigImage ?? ''}' ]]; then
        printf '{"services":{"app":{"image":"%s"}}}\\n' '${forcedConfigImage ?? ''}'
        exit 0
      fi
      # Resolve services.app.image across -f files in Compose merge order (last wins).
      shift
      files=()
      while [[ $# -gt 0 ]]; do
        if [[ "$1" == "-f" ]]; then
          files+=("$2")
          shift 2
        else
          shift
        fi
      done
      resolved=""
      for f in "\${files[@]}"; do
        img=$(awk '/^[[:space:]]*image:[[:space:]]*/ { sub(/^[[:space:]]*image:[[:space:]]*/, ""); print; exit }' "$f")
        if [[ -n "$img" ]]; then
          resolved="\${img//\\$\\{APP_TAG\\}/\${APP_TAG:-}}"
        fi
      done
      sidecar='${sidecarImage ? `,"caddy":{"image":"${sidecarImage}"}` : ''}'
      printf '{"services":{"app":{"image":"%s"}%s}}\\n' "$resolved" "$sidecar"
      exit 0
    fi
    if [[ " $* " == *' ps '* ]]; then printf 'prod-container\\n'; fi
    ;;
  inspect)
    printf '%s\\n' '${runningImageId}'
    ;;
  ps)
    [[ "\${FAIL_LOOKUP:-}" != 1 ]] || exit 1
    [[ "\${NO_RUNNING_APP:-}" == 1 ]] || printf 'prod-container\\n'
    ;;
  exec)
    if [[ "$2" == "-i" ]]; then
      cat >/dev/null
    else
      shift 2
      db="\${LEASE_DB:-$PWD/missing.db}"
      exec "\${@//\\/app\\/data\\/results.db/$db}"
    fi
    ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  function start(commit, digest, env = {}) {
    const child = spawn('bash', [script], {
      cwd: directory,
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        OPS_LOG: log,
        PRODUCTION_REPO_DIR: directory,
        PRODUCTION_LOCK_FILE: join(directory, '.prod.lock'),
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    t.after(() => { child.kill(); });
    child.stdin.end([commit, digest, ''].join('\n'));
    const result = once(child, 'close').then(([code]) => ({ code, stdout, stderr }));
    return { child, result };
  }
  const run = (commit, digest, env) => start(commit, digest, env).result;

  return { directory, start, run, log };
}

async function waitForLine({ child, result }, text) {
  const chunks = on(child.stdout, 'data', { signal: AbortSignal.timeout(8000), close: ['end'] });
  let stdout = '';
  for await (const [chunk] of chunks) {
    stdout += chunk;
    if (text.test(stdout)) return;
  }
  const { stderr } = await result;
  assert.fail('Command exited before reporting ' + text + '. ' + stderr);
}

function leaseDb(directory, rows) {
  const path = join(directory, 'results.db');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE native_lesson_jobs (id INTEGER PRIMARY KEY, state TEXT NOT NULL, lease_until TEXT)');
  const insert = db.prepare('INSERT INTO native_lesson_jobs (state, lease_until) VALUES (?, ?)');
  for (const [state, leaseUntil] of rows) insert.run(state, leaseUntil);
  db.close();
  return path;
}
const inMinutes = minutes => new Date(Date.now() + minutes * 60_000).toISOString();
const fastPoll = { PRODUCTION_LESSON_POLL_SECONDS: '1', PRODUCTION_LESSON_WAIT_SECONDS: '60' };

test('production deploy pins checkout and container to the exact verified SHA and digest',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t);
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`^Deployed and verified production commit ${currentCommit} \\(${currentDigest}\\)$`, 'm'));
    const opsLog = await readFile(log, 'utf8');
    assert.ok(opsLog.includes(`git merge --ff-only ${currentCommit}`));
    assert.match(opsLog, new RegExp(`docker APP_TAG=${currentCommit} compose -f docker-compose\\.yml -f .+pin-image\\.compose\\.yml config --format json`));
    assert.match(opsLog, new RegExp(`docker APP_TAG=${currentCommit} compose -f docker-compose\\.yml -f .+pin-image\\.compose\\.yml up -d --no-build --pull never`));
  });

const caddyImage = 'caddy:2-alpine@sha256:' + 'd'.repeat(64);

test('production deploy pulls a pinned sidecar image that is not on the box yet, before starting Compose',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { sidecarImage: caddyImage, sidecarCached: false });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 0, result.stderr);
    const opsLog = await readFile(log, 'utf8');
    const pulled = opsLog.indexOf(`pull ${caddyImage}`);
    assert.ok(pulled >= 0, 'the missing image is pulled');
    assert.ok(pulled < opsLog.indexOf(' up -d '), 'and before Compose starts, which never pulls');
  });

test('production deploy does not pull a sidecar image that is already on the box',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { sidecarImage: caddyImage, sidecarCached: true });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(await readFile(log, 'utf8'), new RegExp(`pull ${caddyImage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  });

test('a host-local docker-compose.override.yml setting another app image cannot bypass the verified digest pin',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { overrideImage: 'ghcr.io/its-nix/meabeclick:unverified-cached' });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 0, result.stderr);
    const opsLog = await readFile(log, 'utf8');
    // The generated pin file must follow docker-compose.override.yml so the
    // effective app image resolves to the verified immutable digest before up.
    assert.match(opsLog, /compose -f docker-compose\.yml -f docker-compose\.override\.yml -f .+pin-image\.compose\.yml config --format json/);
    assert.match(opsLog, /compose -f docker-compose\.yml -f docker-compose\.override\.yml -f .+pin-image\.compose\.yml up -d --no-build --pull never/);
  });

test('production deploy aborts before starting Compose if effective app image differs from the verified digest',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { forcedConfigImage: 'ghcr.io/its-nix/meabeclick:unverified-cached' });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Effective Compose app image .* does not match verified digest/);
    const opsLog = await readFile(log, 'utf8');
    assert.doesNotMatch(opsLog, / up -d /);
  });

test('production deploy skips without mutating the box when main moved ahead',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { mainTip: newerCommit });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Skipped production commit ${currentCommit} because main is ${newerCommit}`));
    const opsLog = await readFile(log, 'utf8');
    assert.doesNotMatch(opsLog, /git merge|docker compose/);
  });

test('production deploy refuses rollout when commit tag image ID differs from verified digest',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run, log } = await fixture(t, { tagImageId: 'sha256:tampered-id' });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /does not match verified digest/);
    const opsLog = await readFile(log, 'utf8');
    assert.doesNotMatch(opsLog, /docker compose/);
  });

test('production deploy fails if running container image ID differs from verified digest',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { run } = await fixture(t, { runningImageId: 'sha256:stale-id' });
    const result = await run(currentCommit, currentDigest);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Running production container image .* does not match verified image/);
  });

test('production deploys at once when no native lesson job holds a live lease',
  { skip: process.platform !== 'linux', timeout: 10_000 }, async (t) => {
    const { directory, run, log } = await fixture(t);
    const LEASE_DB = leaseDb(directory, [['preparing', inMinutes(-1)], ['ready', null], ['failed', inMinutes(5)]]);
    const result = await run(currentCommit, currentDigest, { ...fastPoll, LEASE_DB });
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /native lesson/i);
    assert.match(result.stdout, /Deployed and verified production commit/);
    const opsLog = await readFile(log, 'utf8');
    assert.match(opsLog, /ps --quiet --filter label=com\.docker\.compose\.project=mea-beclick --filter label=com\.docker\.compose\.service=app/);
    assert.ok(opsLog.indexOf('exec prod-container node --no-warnings -e') < opsLog.indexOf(' up -d '));
  });

test('production waits for a live native lesson lease to clear before touching the box',
  { skip: process.platform !== 'linux', timeout: 15_000 }, async (t) => {
    const { directory, start, log } = await fixture(t);
    const LEASE_DB = leaseDb(directory, [['preparing', inMinutes(10)]]);
    const deploy = start(currentCommit, currentDigest, { ...fastPoll, LEASE_DB });
    await waitForLine(deploy, /waiting for 1 live native lesson lease\(s\) before recreating production \([1-9]\d*s of 60s\)/);
    // main is checked only after the wait, so a newer commit still wins.
    assert.doesNotMatch(await readFile(log, 'utf8'), /git | up -d /);
    const db = new DatabaseSync(LEASE_DB);
    db.exec("UPDATE native_lesson_jobs SET state = 'ready', lease_until = NULL");
    db.close();
    const result = await deploy.result;
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Native lesson leases cleared after \d+s; deploying\n/);
    assert.match(result.stdout, /Deployed and verified production commit/);
    assert.match(await readFile(log, 'utf8'), / up -d /);
  });

test('production deploys after the native lesson wait cap even if a lease stays live',
  { skip: process.platform !== 'linux', timeout: 15_000 }, async (t) => {
    const { directory, run } = await fixture(t);
    const LEASE_DB = leaseDb(directory, [['preparing', inMinutes(10)], ['preparing', inMinutes(10)]]);
    const result = await run(currentCommit, currentDigest, {
      LEASE_DB, PRODUCTION_LESSON_POLL_SECONDS: '1', PRODUCTION_LESSON_WAIT_SECONDS: '2',
    });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /waiting for 2 live native lesson lease/);
    assert.match(result.stdout, /2 live native lesson lease\(s\) remain after [2-9]\d*s; deploying anyway\n/);
    assert.match(result.stdout, /Deployed and verified production commit/);
  });

test('production deploys without waiting when the native lesson check cannot run',
  { skip: process.platform !== 'linux', timeout: 15_000 }, async (t) => {
    const { directory, run } = await fixture(t);
    const unreadable = await run(currentCommit, currentDigest, fastPoll);
    assert.equal(unreadable.code, 0, unreadable.stderr);
    assert.match(unreadable.stdout, /Could not check native lesson jobs in the running production app \(lease query exited 1\); deploying without waiting\n/);

    const emptyDb = join(directory, 'empty.db');
    new DatabaseSync(emptyDb).close();
    const noTable = await run(currentCommit, currentDigest, { ...fastPoll, LEASE_DB: emptyDb });
    assert.equal(noTable.code, 0, noTable.stderr);
    assert.match(noTable.stdout, /Could not check native lesson jobs/);

    const lookup = await run(currentCommit, currentDigest, { ...fastPoll, FAIL_LOOKUP: '1' });
    assert.equal(lookup.code, 0, lookup.stderr);
    assert.match(lookup.stdout, /\(container lookup failed\); deploying without waiting\n/);

    const stopped = await run(currentCommit, currentDigest, { ...fastPoll, NO_RUNNING_APP: '1' });
    assert.equal(stopped.code, 0, stopped.stderr);
    assert.match(stopped.stdout, /No running production app; not waiting for native lesson jobs\n/);
    assert.match(stopped.stdout, /Deployed and verified production commit/);
  });
