// The durable job queue: leases fenced by attempt, backoff, and failure after 8 attempts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { DriveError } from '../../../../frontend/lib/server/drive/api.ts';
import {
  claimJob, enqueueJob, failedJobs, failJob, finishJob, getJob, jobsByKey, MAX_ATTEMPTS, retryDelayMs, retryJob, safeErrorCode,
} from '../../../../frontend/lib/server/jobs/queue.ts';
import { NOW } from '../helpers.mjs';

const now = new Date(NOW);
const at = ms => new Date(now.getTime() + ms);
const job = (kind, key, extra = {}) => ({ kind, key, studentId: null, payload: { reportId: 1 }, ...extra });
const count = db => Number(db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n);

test('a job is enqueued once per key', () => {
  const db = openDatabase(':memory:');
  const a = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  const b = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  assert.equal(a, b);
  assert.equal(count(db), 1);
  assert.deepEqual(getJob(db, a).payload, { reportId: 1 });
  assert.equal(getJob(db, a).state, 'queued');
  assert.deepEqual(jobsByKey(db, 'report:1:').map(j => j.id), [a]);
});

test('a claim takes only due jobs of known kinds', () => {
  const db = openDatabase(':memory:');
  const notes = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  enqueueJob(db, job('report.games', 'report:1:games'), now);
  const got = claimJob(db, ['report.notes'], now);
  assert.equal(got.id, notes);
  assert.equal(got.attempts, 1);
  assert.equal(got.state, 'running');
  assert.equal(got.leaseUntil, '2026-12-19T10:10:00.000Z');
  assert.equal(claimJob(db, ['report.notes'], now), null);

  const later = enqueueJob(db, job('report.notes', 'report:2:notes', { runAfter: at(60_000).toISOString() }), now);
  assert.equal(claimJob(db, ['report.notes'], at(59_999)), null);
  assert.equal(claimJob(db, ['report.notes'], at(60_000)).id, later);
});

test('a failure backs off and doubles', () => {
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(3), 240_000);
  assert.equal(retryDelayMs(10), 3_600_000);
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  const c = claimJob(db, ['report.notes'], now);
  assert.equal(failJob(db, id, c.attempts, 'drive:network', now), 'retry');
  const row = getJob(db, id);
  assert.equal(row.state, 'queued');
  assert.equal(row.runAfter, '2026-12-19T10:01:00.000Z');
  assert.equal(row.lastError, 'drive:network');
  assert.equal(row.leaseUntil, null);
});

test('a job that keeps failing stops after 8 attempts and can be retried by hand', () => {
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  let clock = now;
  let result;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const c = claimJob(db, ['report.notes'], clock);
    assert.equal(c.attempts, i);
    result = failJob(db, id, c.attempts, 'drive:network', clock);
    assert.equal(result, i < MAX_ATTEMPTS ? 'retry' : 'failed');
    clock = new Date(Date.parse(getJob(db, id).runAfter) + 1);
  }
  assert.equal(result, 'failed');
  assert.deepEqual(failedJobs(db).map(j => j.id), [id]);
  assert.equal(claimJob(db, ['report.notes'], at(86_400_000)), null);
  assert.equal(retryJob(db, id, clock), true);
  const row = getJob(db, id);
  assert.equal(row.state, 'queued');
  assert.equal(row.attempts, 0);
  assert.equal(row.runAfter, clock.toISOString());
  assert.equal(retryJob(db, id, clock), false);
});

test('an expired lease is claimed again with the next attempt', () => {
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  claimJob(db, ['report.notes'], now);
  const late = at(600_001);
  const again = claimJob(db, ['report.notes'], late);
  assert.equal(again.id, id);
  assert.equal(again.attempts, 2);
  assert.equal(finishJob(db, id, 1, late), false);
  assert.equal(failJob(db, id, 1, 'x', late), null);
  assert.equal(finishJob(db, id, 2, late), true);
  assert.equal(getJob(db, id).state, 'done');
});

test('a finish after the lease ran out is refused', () => {
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  claimJob(db, ['report.notes'], now);
  assert.equal(finishJob(db, id, 1, at(600_000)), false);
  assert.equal(getJob(db, id).state, 'running');
});

test('a job whose lease keeps expiring ends failed', () => {
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  claimJob(db, ['report.notes'], now);
  db.prepare('UPDATE jobs SET attempts = 8 WHERE id = ?').run(id);
  assert.equal(claimJob(db, ['report.notes'], at(600_001)), null);
  const row = getJob(db, id);
  assert.equal(row.state, 'failed');
  assert.equal(row.lastError, 'lease-expired');
});

test('error codes never carry messages', () => {
  assert.equal(safeErrorCode(new Error('Dana Cohen')), 'error');
  assert.equal(safeErrorCode(new DriveError('quota')), 'drive:quota');
  assert.equal(safeErrorCode(Object.assign(new Error('x'), { code: 'drive-unavailable' })), 'drive-unavailable');
  assert.equal(safeErrorCode('boom'), 'error');
  const db = openDatabase(':memory:');
  const id = enqueueJob(db, job('report.notes', 'report:1:notes'), now);
  claimJob(db, ['report.notes'], now);
  failJob(db, id, 1, 'Dana Cohen', now);
  assert.equal(getJob(db, id).lastError, 'error');
});
