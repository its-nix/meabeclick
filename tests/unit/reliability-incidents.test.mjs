import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { hermesWebhook, reconcileIncidents } from '../../scripts/monitoring/incidents.mjs';

test('an isolated failure opens one incident and only a later success for that check closes it', async () => {
  let tasks = [];
  const notes = [];
  const deliveries = [];
  let failNotification = true;
  const observe = (runId, results, attempt = '1') => reconcileIncidents({
    repository: 'nix/synthetic', runId, attempt, results, project: 'drill',
    async notify(event, id) {
      deliveries.push({ event, id });
      if (failNotification) throw Error('synthetic Hermes failure');
    },
    async request(path, options) {
      if (path === '/tasks?project_id=drill&limit=200') return { results: tasks, next_cursor: null };
      if (path === '/tasks') {
        const task = { id: 'drill-task', ...options.body };
        tasks.push(task);
        return task;
      }
      else if (path === '/tasks/drill-task') tasks[0].description = options.body.description;
      else if (path === '/comments') notes.push(options.body.content);
      else if (path === '/tasks/drill-task/close') tasks = [];
      else throw Error(path);
    },
  });
  await assert.rejects(observe('10', { public: 'failure' }), /notifications did not complete/);
  failNotification = false;
  await observe('10', { public: 'failure' }, '2');
  assert.equal(deliveries[0].id, deliveries[1].id);
  assert.equal(deliveries[0].event.incident_id, 'drill-task');
  await observe('11', { public: 'failure' });
  assert.equal(deliveries.length, 2, 'the durable receipt suppresses later wakes');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].priority, 4);
  await observe('12', { public: 'skipped', 'isolated-browser': 'success' });
  await observe('9', { public: 'success' });
  await observe('10', { public: 'success' });
  await observe('11', { public: 'success' });
  assert.equal(tasks.length, 1);
  await observe('13', { public: 'success' });
  assert.equal(tasks.length, 0);
  assert.match(notes[0], /\/actions\/runs\/13\/attempts\/1/);
});

test('Hermes notifications sign a bounded event and reject ignored delivery', async () => {
  const body = { event_type: 'reliability-failure', monitor: 'public' };
  const notify = hermesWebhook('https://lead.example.test/webhooks/reliability', 'synthetic-key', async (url, request) => {
    assert.equal(url.pathname, '/webhooks/reliability');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers['X-Request-ID'], 'synthetic-delivery');
    const raw = JSON.stringify(body);
    assert.equal(request.body, raw);
    const expected = createHmac('sha256', 'synthetic-key').update(`${request.headers['X-Webhook-Timestamp']}.${raw}`).digest('hex');
    assert.equal(request.headers['X-Webhook-Signature-V2'], expected);
    return Response.json({ status: 'ignored' });
  });
  await assert.rejects(notify(body, 'synthetic-delivery'), /did not admit/);
});

test('a replay older than a completed workflow has no incident side effects', async () => {
  await reconcileIncidents({
    repository: 'nix/synthetic', runId: '10', runNumber: '2', attempt: '2',
    results: { public: 'failure' }, project: 'drill',
    latestCompletedRun: async () => 3,
    async request() { assert.fail('stale run must not read or mutate Todoist'); },
    async notify() { assert.fail('stale run must not wake Hermes'); },
  });
});

test('a failed Hermes wake does not stop incident creation or other wakes', async () => {
  const tasks = [];
  const notified = [];
  await assert.rejects(reconcileIncidents({
    repository: 'nix/synthetic', runId: '10', attempt: '1', project: 'drill',
    results: { public: 'failure', 'isolated-backend': 'failure' },
    async request(path, options) {
      if (path.startsWith('/tasks?')) return { results: [], next_cursor: null };
      if (path === '/tasks') {
        const task = { id: 'drill-' + tasks.length, ...options.body };
        tasks.push(task);
        return task;
      }
      assert.equal(path, '/tasks/drill-1');
    },
    async notify(event) {
      notified.push(event.monitor);
      if (event.monitor === 'public') throw Error('synthetic Hermes failure');
    },
  }), /notifications did not complete/);
  assert.equal(tasks.length, 2);
  assert.deepEqual(notified, ['public', 'isolated-backend']);
});
