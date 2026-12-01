import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = await mkdtemp(join(tmpdir(), 'runtime-health-'));
process.env.DB_PATH = join(tmp, 'results.db');

const RH = await import('../../src/lib/server/runtime-health.ts');

test('sanitized runtime health exposes deployment identity without secrets', () => {
  process.env.BUILD_SHA = 'abc123';
  process.env.STAGING_IMAGE = 'ghcr.io/its-nix/meabeclick@sha256:deadbeef';
  process.env.SITE_URL = 'https://meabeclick.com';
  process.env.NATIVE_LESSON_AUTHORING_ENABLED = 'true';
  process.env.LEARNING_FEEDBACK_ENABLED = 'false';

  const h = RH.sanitizedRuntimeHealth(new Date('2026-11-30T17:00:00Z'));
  assert.equal(h.buildSha, 'abc123');
  assert.equal(h.image, 'ghcr.io/its-nix/meabeclick@sha256:deadbeef');
  assert.equal(h.siteUrl, 'https://meabeclick.com');
  assert.equal(h.workers.nativeLesson.enabled, true);
  assert.equal(h.workers.learningFeedback.enabled, false);
  assert.ok(!JSON.stringify(h).includes('CRON_KEY'));
});

test('marketing worker health is sanitized and distinguishes healthy from ready', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'content-state-'));
  process.env.CONTENT_MACHINE_STATE = stateDir;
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
  process.env.CONTENT_MACHINE_STATE = stateDir;
  const h = RH.readMarketingWorkerHealth();
  assert.equal(h.available, false);
  assert.equal(h.healthy, false);
  assert.equal(h.ready, null);
});

test('non-object JSON leaves the runtime report available and marks the worker unavailable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'content-state-invalid-'));
  process.env.CONTENT_MACHINE_STATE = directory;
  for (const value of [null, [], true, 42, 'running']) {
    await writeFile(join(directory, 'worker-health.json'), JSON.stringify(value));
    const { marketingWorker } = RH.sanitizedRuntimeHealth();
    assert.equal(marketingWorker.available, false);
    assert.equal(marketingWorker.healthy, false);
    assert.equal(marketingWorker.ready, null);
  }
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