// The in-process job runner: one pass at a time, failures retried, unknown kinds left queued.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { enqueueJob, getJob } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs, startJobRunner } from '../../../../frontend/lib/server/jobs/runner.ts';
import { NOW } from '../helpers.mjs';

const now = new Date(NOW);
const job = (kind, key) => ({ kind, key, studentId: null, payload: {} });

function setup(handlers) {
  const db = openDatabase(':memory:');
  const log = [];
  return { db, log, deps: { db, handlers, now: () => now, log: l => log.push(l) } };
}

test('due jobs run and finish', async () => {
  const seen = [];
  const { db, deps } = setup({ 't.ok': async j => { seen.push(j.id); } });
  const a = enqueueJob(db, job('t.ok', 'a'), now), b = enqueueJob(db, job('t.ok', 'b'), now);
  assert.deepEqual(await runDueJobs(deps), { ran: 2, failed: 0 });
  assert.deepEqual(seen, [a, b]);
  assert.equal(getJob(db, a).state, 'done');
  assert.equal(getJob(db, b).state, 'done');
});

test('a throwing handler is retried later', async () => {
  const { db, deps, log } = setup({ 't.bad': async () => { throw Object.assign(new Error('Dana Cohen'), { code: 'drive:network' }); } });
  const id = enqueueJob(db, job('t.bad', 'a'), now);
  assert.deepEqual(await runDueJobs(deps), { ran: 1, failed: 0 });
  const row = getJob(db, id);
  assert.equal(row.state, 'queued');
  assert.equal(row.lastError, 'drive:network');
  assert.equal(log.length, 1);
  assert.match(log[0], new RegExp(`^job ${id} t\\.bad attempt 1: drive:network$`));
  assert.doesNotMatch(log.join('\n'), /Dana/);
});

test('a job that fails its last attempt counts as failed', async () => {
  const { db, deps } = setup({ 't.bad': async () => { throw new Error('x'); } });
  const id = enqueueJob(db, job('t.bad', 'a'), now);
  db.prepare('UPDATE jobs SET attempts = 7 WHERE id = ?').run(id);
  assert.deepEqual(await runDueJobs(deps), { ran: 1, failed: 1 });
  assert.equal(getJob(db, id).state, 'failed');
});

test('a kind without a handler stays queued', async () => {
  const { db, deps } = setup({ 'report.notes': async () => {} });
  const id = enqueueJob(db, job('report.games', 'g'), now);
  assert.deepEqual(await runDueJobs(deps), { ran: 0, failed: 0 });
  const row = getJob(db, id);
  assert.equal(row.state, 'queued');
  assert.equal(row.attempts, 0);
});

test('a pass stops at its limit', async () => {
  const { db, deps } = setup({ 't.ok': async () => {} });
  for (const k of ['a', 'b', 'c']) enqueueJob(db, job('t.ok', k), now);
  assert.deepEqual(await runDueJobs(deps, 2), { ran: 2, failed: 0 });
  assert.deepEqual(await runDueJobs(deps, 2), { ran: 1, failed: 0 });
});

test('kicks never run two passes at once', async () => {
  let inFlight = 0, maxInFlight = 0, calls = 0;
  let release;
  const gate = new Promise(r => { release = r; });
  const { db, deps } = setup({
    't.slow': async () => {
      calls++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await gate;
      inFlight--;
    },
  });
  enqueueJob(db, job('t.slow', 'a'), now);
  const runner = startJobRunner({ ...deps, intervalMs: 3_600_000 });
  runner.kick();
  await new Promise(r => setTimeout(r, 5));
  assert.equal(inFlight, 1);
  enqueueJob(db, job('t.slow', 'b'), now);
  runner.kick();
  runner.kick();
  runner.kick();
  await new Promise(r => setTimeout(r, 5));
  assert.equal(inFlight, 1);
  let stopped = false;
  const stopping = runner.stop().then(() => { stopped = true; });
  await new Promise(r => setTimeout(r, 5));
  assert.equal(stopped, false);
  release();
  await stopping;
  assert.equal(stopped, true);
  assert.equal(maxInFlight, 1);
  assert.ok(calls >= 1 && calls <= 2);
});

test('a pass that throws is logged and the runner goes on', async () => {
  const { db, log } = setup({});
  let n = 0;
  const handlers = { 't.ok': async () => { n++; } };
  const broken = { db: { prepare() { throw new Error('database is locked'); }, get isTransaction() { return false; }, exec() { throw new Error('database is locked'); } },
    handlers, now: () => now, log: l => log.push(l) };
  const runner = startJobRunner({ ...broken, intervalMs: 10 });
  runner.kick();
  await new Promise(r => setTimeout(r, 40));
  await runner.stop();
  assert.ok(log.length >= 2, 'every tick logs and the timer keeps going');
  assert.match(log[0], /^jobs: pass failed: /);
  void db;
  assert.equal(n, 0);
});
