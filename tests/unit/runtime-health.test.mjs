import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = await mkdtemp(join(tmpdir(), 'runtime-health-'));
process.env.DB_PATH = join(tmp, 'results.db');

const RH = await import('../../src/lib/server/runtime-health.ts');

test('sanitized runtime health exposes deployment identity without secrets', () => {
  process.env.BUILD_SHA = 'a'.repeat(40);
  process.env.STAGING_IMAGE = `ghcr.io/its-nix/meabeclick@sha256:${'b'.repeat(64)}`;
  process.env.SITE_URL = 'https://meabeclick.com';
  process.env.NATIVE_LESSON_AUTHORING_ENABLED = 'true';
  process.env.LEARNING_FEEDBACK_ENABLED = 'false';

  const h = RH.sanitizedRuntimeHealth(new Date('2026-11-30T17:00:00Z'));
  assert.equal(h.buildSha, 'a'.repeat(40));
  assert.equal(h.image, `ghcr.io/its-nix/meabeclick@sha256:${'b'.repeat(64)}`);
  assert.equal(h.siteUrl, 'https://meabeclick.com');
  assert.equal(h.workers.nativeLesson.enabled, true);
  assert.equal(h.workers.learningFeedback.enabled, false);
  assert.ok(!JSON.stringify(h).includes('CRON_KEY'));
});

test('marketing worker health is sanitized and distinguishes healthy from ready', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'content-state-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = stateDir;
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(stateDir, 'worker-health.json'), JSON.stringify({
    checked_at: new Date().toISOString(),
    status: 'ok',
    ready: false,
    blocker_codes: ['buffer_rate_limited', 'feedback_sync_failed'],
  }));

  const h = RH.readMarketingWorkerHealth();
  assert.equal(h.available, true);
  assert.equal(h.status, 'ok');
  assert.equal(h.ready, false);
  assert.deepEqual(h.blockerCodes, ['buffer_rate_limited', 'feedback_sync_failed']);
  assert.equal(h.healthy, true);
});

test('marketing worker health reports unavailable without throwing', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'content-state-missing-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = stateDir;
  const h = RH.readMarketingWorkerHealth();
  assert.equal(h.available, false);
  assert.equal(h.healthy, false);
  assert.equal(h.ready, null);
});

test('native lesson job counts are aggregate only', async () => {
  const { handle } = await import('../../src/lib/server/db.ts');
  const db = handle();
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`CREATE TABLE IF NOT EXISTS native_lesson_jobs (id INTEGER PRIMARY KEY, booking_id INTEGER, student_id INTEGER, state TEXT, snapshot TEXT, attempts INTEGER, created_at TEXT, updated_at TEXT)`);
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (1, 1, 'queued', '{}', 0, '2026-01-01', '2026-01-01')`).run();
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (2, 2, 'queued', '{}', 0, '2026-01-01', '2026-01-01')`).run();
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (3, 3, 'review', '{}', 0, '2026-01-01', '2026-01-01')`).run();

  const counts = RH.nativeLessonJobCounts();
  assert.equal(counts.total, 3);
  assert.equal(counts.byState.queued, 2);
  assert.equal(counts.byState.review, 1);
});
test('marketing reader rejects null and non-object state with a fixed unavailable result', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'bounded-health-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = dir;
  process.env.CONTENT_MACHINE_STATE = dir;
  for (const value of ['null', '[]', '{}', '"private"']) {
    writeFileSync(join(dir, 'worker-health.json'), value);
    const h = RH.readMarketingWorkerHealth();
    assert.equal(h.available, false);
    assert.equal(h.reason, 'invalid_export');
    assert.equal(h.ready, null);
  }
});

test('identity and marketing strings are bounded allowlisted projections', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'sanitized-health-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = dir;
  process.env.CONTENT_MACHINE_STATE = dir;
  process.env.BUILD_SHA = 'private-token';
  process.env.STAGING_IMAGE = 'https://user:secret@example.org/image?secret';
  process.env.SITE_URL = 'https://user:secret@meabeclick.com/private?token=secret#secret';
  writeFileSync(join(dir, 'worker-health.json'), JSON.stringify({checked_at: '2026-11-30T17:00:00Z', status: 'secret', ready: true, blocker_codes: ['secret', 'buffer_rate_limited', 'buffer_rate_limited', 'x'.repeat(1000)]}));
  const h = RH.sanitizedRuntimeHealth(new Date('2026-11-30T17:00:00Z'));
  assert.equal(h.buildSha, null);
  assert.equal(h.image, null);
  assert.equal(h.siteUrl, 'https://meabeclick.com');
  assert.equal(h.marketingWorker.status, null);
  assert.deepEqual(h.marketingWorker.blockerCodes, ['unknown', 'buffer_rate_limited']);
  assert.ok(!JSON.stringify(h).includes('secret'));
  process.env.BUILD_SHA = 'a'.repeat(40);
  process.env.STAGING_IMAGE = `ghcr.io/its-nix/meabeclick@sha256:${'b'.repeat(64)}`;
  assert.equal(RH.sanitizedRuntimeHealth().buildSha, 'a'.repeat(40));
  assert.equal(RH.sanitizedRuntimeHealth().image, process.env.STAGING_IMAGE);
});

test('future and stale heartbeats cannot claim current readiness', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'fresh-health-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = dir;
  process.env.CONTENT_MACHINE_STATE = dir;
  const now = new Date('2026-11-30T17:00:00Z');
  for (const checked_at of ['2026-11-30T17:00:01Z', '2026-11-30T15:00:00Z', 'private-string']) {
    writeFileSync(join(dir, 'worker-health.json'), JSON.stringify({checked_at, status: 'ok', ready: true, blocker_codes: []}));
    const h = RH.readMarketingWorkerHealth(now);
    assert.equal(h.healthy, false);
    assert.equal(h.ready, null);
    if (checked_at !== '2026-11-30T15:00:00Z') {
      assert.equal(h.available, false);
      assert.equal(h.reason, 'invalid_export');
    }
    assert.ok(!JSON.stringify(h).includes('private-string'));
  }
});

test('DB failure and unknown states never appear as an empty or arbitrary queue', async () => {
  const { handle } = await import('../../src/lib/server/db.ts');
  const db = handle();
  db.exec("PRAGMA ignore_check_constraints=ON");
  db.prepare("UPDATE native_lesson_jobs SET state=? WHERE booking_id=1").run('private learner detail');
  assert.deepEqual(RH.nativeLessonJobCounts(), {available: false, byState: null, total: null});
  db.prepare("UPDATE native_lesson_jobs SET state='queued' WHERE booking_id=1").run();
  db.exec("PRAGMA ignore_check_constraints=OFF");
  db.exec('ALTER TABLE native_lesson_jobs RENAME TO unavailable_jobs');
  try { assert.deepEqual(RH.nativeLessonJobCounts(), {available: false, byState: null, total: null}); }
  finally { db.exec('ALTER TABLE unavailable_jobs RENAME TO native_lesson_jobs'); }
});

test('queue request timestamps never claim completed worker cycles', () => {
  RH.markNativeLessonWorkerRequest('2026-11-30T17:00:00Z');
  RH.markLearningFeedbackWorkerRequest('2026-11-30T17:00:00Z');
  const h = RH.sanitizedRuntimeHealth();
  for (const w of Object.values(h.workers)) {
    assert.equal(w.lastQueueRequestedAt, '2026-11-30T17:00:00.000Z');
    assert.equal('lastCycleAt' in w, false);
  }
});

test('reader follows atomic directory updates and never falls back to private state', async () => {
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync, symlinkSync, unlinkSync } = await import('node:fs');
  const shared = await mkdtemp(join(tmpdir(), 'shared-health-'));
  const privateDir = await mkdtemp(join(tmpdir(), 'private-health-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = shared;
  process.env.CONTENT_MACHINE_STATE = privateDir;
  writeFileSync(join(privateDir, 'worker-health.json'), JSON.stringify({checked_at:new Date().toISOString(), status:'ok', ready:true, blocker_codes:[]}));
  assert.equal(RH.readMarketingWorkerHealth().available, false);
  for (const status of ['running', 'ok']) {
    const result = spawnSync('python3', ['-c', `
import importlib.util, json, pathlib, sys
from datetime import datetime, timezone
spec=importlib.util.spec_from_file_location('worker', 'marketing/content-library/vps/run-worker.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
fields={'tick_started_at':datetime.now(timezone.utc).isoformat()} if sys.argv[2]=='running' else {}
m.heartbeat(pathlib.Path(sys.argv[1]),status=sys.argv[2],ready=False,
            blocker_codes=['feedback_after_scheduling']*32+sorted(m.HEALTH_CODES),
            problems=['private Buffer post ID'],**fields)
print(json.dumps(sorted(m.HEALTH_CODES)))
`, privateDir, status], {env: process.env, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const h = RH.readMarketingWorkerHealth();
    assert.equal(h.status, status);
    assert.equal(h.ready, status === 'ok' ? false : null);
    assert.deepEqual(h.blockerCodes.sort(), JSON.parse(result.stdout));
    assert.ok(!JSON.stringify(h).includes('private Buffer post ID'));
  }
  unlinkSync(join(shared, 'worker-health.json'));
  symlinkSync(join(privateDir, 'worker-health.json'), join(shared, 'worker-health.json'));
  assert.equal(RH.readMarketingWorkerHealth().reason, 'unreadable_export');
});


test('a valid 10MB JSON document is unavailable rather than read as healthy', async () => {
  const { writeFileSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'oversized-health-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = dir;
  process.env.CONTENT_MACHINE_STATE = dir;
  writeFileSync(join(dir, 'worker-health.json'), JSON.stringify({
    checked_at: new Date().toISOString(), status: 'ok', ready: true,
    blocker_codes: [], private: 'x'.repeat(10 * 1024 * 1024),
  }));
  const h = RH.readMarketingWorkerHealth();
  assert.equal(h.available, false);
  assert.equal(h.reason, 'invalid_export');
});

test('non-object JSON leaves the runtime report available and marks the worker unavailable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'content-state-invalid-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = directory;
  for (const value of [null, [], true, 42, 'running']) {
    await (await import('node:fs/promises')).writeFile(join(directory, 'worker-health.json'), JSON.stringify(value));
    const { marketingWorker } = RH.sanitizedRuntimeHealth();
    assert.equal(marketingWorker.available, false);
    assert.equal(marketingWorker.healthy, false);
    assert.equal(marketingWorker.ready, null);
  }
});
