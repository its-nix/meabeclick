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
  db.exec(`CREATE TABLE IF NOT EXISTS native_lesson_jobs (id INTEGER PRIMARY KEY, booking_id INTEGER, student_id INTEGER, state TEXT, snapshot TEXT, attempts INTEGER, created_at TEXT, updated_at TEXT, error_code TEXT)`);
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (1, 1, 'queued', '{}', 0, '2026-01-01', '2026-01-01')`).run();
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (2, 2, 'queued', '{}', 0, '2026-01-01', '2026-01-01')`).run();
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, attempts, created_at, updated_at) VALUES (3, 3, 'review', '{}', 0, '2026-01-01', '2026-01-01')`).run();

  const counts = RH.nativeLessonJobCounts();
  assert.equal(counts.total, 3);
  assert.equal(counts.byState.queued, 2);
  assert.equal(counts.byState.review, 1);
  assert.equal(counts.leaseExpired,0);
  db.exec("UPDATE native_lesson_jobs SET state='failed',error_code='native_lease_expired' WHERE booking_id=1");
  db.exec("UPDATE native_lesson_jobs SET state='failed',error_code='fixture-sensitive-value' WHERE booking_id=2");
  const withFailures=RH.nativeLessonJobCounts();
  assert.equal(withFailures.byState.failed,2);
  assert.equal(withFailures.leaseExpired,1);
  assert.doesNotMatch(JSON.stringify(withFailures),/fixture-sensitive-value/);
});
test('questionnaire health reports only recent aggregate outcomes',async()=>{
  const {handle}=await import('../../src/lib/server/db.ts');
  const db=handle();
  db.exec('PRAGMA foreign_keys=OFF');
  const insert=db.prepare(`INSERT INTO booking_questionnaires
    (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,created_at,generation_started_at,generation_finished_at,generation_failure)
    VALUES(?,701,702,'{}','synthetic',?,?,?,?,?)`);
  for(const [index,source,failure,at,started,finished,outcome] of [
    [101,'skipped',null,'2026-11-30 16:00:00'],
    [102,'model',null,'2026-11-30 16:00:00'],
    [103,'fallback','engine-quota','2026-11-30 16:00:00'],
    [104,'fallback','fixture-private-marker','2026-11-30 16:00:00'],
    [105,'fallback','engine-quota','2026-11-28 16:00:00'],
    [106,'fallback','in-progress','2026-11-30 16:00:00','2026-11-30 16:00:00'],
    [107,'fallback','in-progress','2026-11-30 16:00:00','2026-11-30 16:00:00','2026-11-30 16:01:00','engine-timeout'],
    [108,'fallback','in-progress','2026-11-30 16:59:00','2026-11-30 16:59:00'],
    [109,'fallback','in-progress','2026-11-30 16:00:00'],
  ])insert.run(index,JSON.stringify({source,failure}),at,started??null,finished??null,outcome??null);
  const {questionnaires}=RH.sanitizedRuntimeHealth(new Date('2026-11-30T17:00:00Z'));
  assert.deepEqual(questionnaires,{skipped:1,model:1,fallback:6,engineFallback:2,stalled:1});
  assert.doesNotMatch(JSON.stringify(questionnaires),/fixture-private-marker|701|702/);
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
    assert.equal(h.reason, 'unavailable');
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
    if (checked_at !== '2026-11-30T15:00:00Z') assert.equal(h.available, false);
    assert.ok(!JSON.stringify(h).includes('private-string'));
  }
});

test('DB failure and unknown states never appear as an empty or arbitrary queue', async () => {
  const { handle } = await import('../../src/lib/server/db.ts');
  const db = handle();
  db.exec("PRAGMA ignore_check_constraints=ON");
  db.prepare("UPDATE native_lesson_jobs SET state=? WHERE booking_id=1").run('private learner detail');
  assert.deepEqual(RH.nativeLessonJobCounts(), {available: false, byState: null, total: null, leaseExpired: null});
  db.prepare("UPDATE native_lesson_jobs SET state='queued' WHERE booking_id=1").run();
  db.exec("PRAGMA ignore_check_constraints=OFF");
  db.exec('ALTER TABLE native_lesson_jobs RENAME TO unavailable_jobs');
  try { assert.deepEqual(RH.nativeLessonJobCounts(), {available: false, byState: null, total: null, leaseExpired: null}); }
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
import importlib.util, pathlib, sys
spec=importlib.util.spec_from_file_location('worker', 'marketing/content-library/vps/run-worker.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
m.heartbeat(pathlib.Path(sys.argv[1]),status=sys.argv[2],ready=False,blocker_codes=['feedback_sync_failed'])
`, privateDir, status], {env: process.env, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const h = RH.readMarketingWorkerHealth();
    assert.equal(h.status, status);
    assert.equal(h.ready, status === 'ok' ? false : null);
  }
  unlinkSync(join(shared, 'worker-health.json'));
  symlinkSync(join(privateDir, 'worker-health.json'), join(shared, 'worker-health.json'));
  assert.equal(RH.readMarketingWorkerHealth().available, false);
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
  assert.equal(h.reason, 'unavailable');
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
