// The server's systemd units call the new cron routes, and the backup and restore scripts serve the new database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const units = readdirSync('server').filter((f) => f.endsWith('.service'));
const read = (f) => readFileSync(`server/${f}`, 'utf8');
/** The ExecStart command with its line continuations joined. */
const execStart = (text) => (text.replace(/\\\n\s*/g, ' ').match(/^ExecStart=(.*)$/m) ?? [])[1] ?? '';

test('every timer calls a cron route that exists', () => {
  const callers = units.filter((u) => u.startsWith('meabeclick-') && execStart(read(u)).includes('curl'));
  assert.deepEqual(callers.sort(), ['meabeclick-ops-health.service', 'meabeclick-remind-family.service', 'meabeclick-remind.service', 'meabeclick-report-prompt.service']);
  for (const unit of callers) {
    const cmd = execStart(read(unit));
    const url = cmd.match(/http:\/\/127\.0\.0\.1:3000(\/\S*)/);
    assert.ok(url, unit);
    const m = url[1].match(/^\/cron\/([a-z-]+)$/);
    assert.ok(m, `${unit} calls ${url[1]}`);
    const route = `frontend/app/cron/${m[1]}/route.ts`;
    assert.ok(existsSync(route), route);
    assert.match(readFileSync(route, 'utf8'), /export const POST/);
    assert.match(cmd, /-X POST/, unit);
    assert.match(cmd, /X-Cron-Key: \$\{CRON_KEY\}/, unit);
    assert.match(cmd, /--fail/, unit);
    assert.match(read(unit), /^Type=oneshot$/m, unit);
    assert.match(read(unit), /^After=network-online\.target$/m, unit);
    assert.match(read(unit), /^EnvironmentFile=%h\/mea-beclick\/\.cron-key\.env$/m, unit);
  }
  const maxTime = (u) => Number(execStart(read(u)).match(/--max-time (\d+)/)[1]);
  assert.equal(maxTime('meabeclick-report-prompt.service'), 60);
  assert.equal(maxTime('meabeclick-remind-family.service'), 120);
  assert.equal(maxTime('meabeclick-remind.service'), 60);
  assert.equal(maxTime('meabeclick-ops-health.service'), 120);
  assert.match(read('meabeclick-ops-health.service'), /^OnFailure=meabeclick-health-alert@%n\.service$/m);
});

test('the server runs the public site check every hour and alerts when it fails', () => {
  const unit = read('meabeclick-public-check.service');
  assert.match(unit, /^ExecStart=\/bin\/bash server\/public-check\.sh$/m);
  assert.match(unit, /^OnFailure=meabeclick-health-alert@%n\.service$/m);
  assert.match(read('meabeclick-public-check.timer'), /^OnCalendar=\*-\*-\* \*:17:00$/m);
  // The same tests GitHub runs, from the checkout, so the two can never drift apart.
  const sh = readFileSync('server/public-check.sh', 'utf8');
  assert.ok(sh.includes('--config monitoring/supercheck/playwright.config.mjs'));
  assert.ok(!/--(grep|pass-with-no-tests|retries)/.test(sh));
  const installed = readFileSync('monitoring/supercheck/Dockerfile', 'utf8').match(/@playwright\/test@([\d.]+)/)[1];
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  assert.equal(installed, lock.packages['node_modules/@playwright/test'].version);
});

test('the alert quotes what the failed check printed, not systemd closing lines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alert-'));
  const run = (name, body) => writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  // journalctl as on the server: without the stdout filter it ends with systemd's own lines.
  run('journalctl', `case "$*" in *_TRANSPORT=stdout*) printf '  1 failed\\n    the button gets an answer ${'─'.repeat(150)}\\n  5 passed\\n';; *) echo "Failed with result exit-code";; esac`);
  run('curl', `while [ $# -gt 0 ]; do [ "$1" = --data-binary ] && printf %s "$2" > "${dir}/sent"; shift; done; cat >/dev/null; printf 200`);
  writeFileSync(join(dir, 'env'), 'OPS_DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/1/a\n');
  const r = spawnSync('bash', ['server/health-alert.sh', 'meabeclick-public-check.service'], {
    env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, HEALTH_ALERT_ENV: join(dir, 'env'), HEALTH_ALERT_STAMP: join(dir, 'stamp') }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const { content } = JSON.parse(readFileSync(join(dir, 'sent'), 'utf8'));
  rmSync(dir, { recursive: true });
  assert.match(content, /1 failed\n.*the button gets an answer\n.*5 passed/);
  assert.doesNotMatch(content, /exit-code|─/);
});

test('no unit calls the old API', () => {
  for (const unit of units) assert.ok(!read(unit).includes('/api/'), unit);
});

test('one report reminder only', () => {
  const files = readdirSync('server').filter((f) => /\.(service|timer)$/.test(f));
  assert.deepEqual(files.filter((f) => read(f).includes('report-prompt')), ['meabeclick-report-prompt.service']);
});

test('the backup runs the new script in the app container', () => {
  const sh = readFileSync('server/backup-db.sh', 'utf8');
  assert.ok(sh.includes('scripts/backend/backup-db.mjs'));
  assert.ok(sh.includes('com.docker.compose.service=app'));
  assert.ok(sh.includes('com.docker.compose.project=mea-beclick'));
  assert.ok(!sh.includes('results.db'));
  const unit = read('meabeclick-backup.service');
  assert.match(unit, /^ExecStart=\/bin\/bash server\/backup-db\.sh$/m);
  assert.match(unit, /^OnFailure=meabeclick-health-alert@%n\.service$/m);
});

test('the sync timer is gone', () => {
  assert.deepEqual(readdirSync('server').filter((f) => f.includes('central-drive-sync')), []);
});

test('the scripts parse', () => {
  for (const f of ['server/backup-db.sh', 'server/restore-db.sh', 'server/public-check.sh', 'server/health-alert.sh']) {
    const r = spawnSync('bash', ['-n', f]);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('the restore script restores the new database', () => {
  const sh = readFileSync('server/restore-db.sh', 'utf8');
  assert.ok(sh.includes('meabeclick-'));
  assert.ok(!sh.includes('results-'));
  assert.ok(sh.includes('PRAGMA integrity_check;'));
  assert.ok(sh.includes('PRAGMA foreign_key_check;'));
});
