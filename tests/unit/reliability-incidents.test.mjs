import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { hermesWebhook, reconcileIncidents } from '../../scripts/monitoring/incidents.mjs';

const repository = 'nix/synthetic';
const jobUrl = (run, id) => `https://github.com/${repository}/actions/runs/${run}/job/${id}`;

const at = seconds => new Date(Date.UTC(2026, 11, 1) + seconds * 1000).toISOString().replace('.000', '');

// Synthetic GitHub Actions history. Each run lists its attempts; an attempt lists the jobs GitHub shows
// for it. `reuse` reproduces what GitHub returned for a partial rerun of this repository's Deploy to VPS
// run 47431648746: the reused job appears on the attempt-2 page with a new job ID and run_attempt 2, a
// later created_at, and the original runner and start/completion times.
function syntheticGitHub() {
  const runs = new Map();
  const queries = [];
  const job = (run, id, name, conclusion, runAttempt = 1) => ({
    id, name, run_id: run, run_attempt: runAttempt, status: 'completed', conclusion, html_url: jobUrl(run, id),
    created_at: at(id * 60), started_at: at(id * 60 + 2), completed_at: at(id * 60 + 90), runner_id: id,
  });
  const reuse = (original, id, runAttempt) => ({
    ...original, id, run_attempt: runAttempt, created_at: at(id * 60), html_url: jobUrl(original.run_id, id),
  });
  const addRun = (id, attempts, event = 'schedule', created_at = at(0), runNumber = id) => {
    runs.set(id, { id, event, attempts, created_at, runNumber });
  };
  const page = (jobs, query) => {
    const size = Number(query.get('per_page'));
    const start = (Number(query.get('page')) - 1) * size;
    return { total_count: jobs.length, jobs: jobs.slice(start, start + size) };
  };
  async function github(path) {
    queries.push(path);
    const url = new URL(path, 'https://api.github.test');
    const prefix = `/repos/${repository}/actions/`;
    assert.ok(url.pathname.startsWith(prefix), path);
    const rest = url.pathname.slice(prefix.length).split('/');
    if (rest[0] === 'workflows') {
      assert.equal(rest[1], 'reliability.yml');
      const event = url.searchParams.get('event');
      assert.ok(['schedule', 'workflow_dispatch'].includes(event), 'PR runs are filtered at the source');
      assert.equal(url.searchParams.get('branch'), 'main');
      const created = url.searchParams.get('created');
      assert.match(created, /^>=/);
      const from = Date.parse(created.slice(2));
      const matches = [...runs.values()]
        .filter(run => run.event === event && Date.parse(run.created_at) >= from);
      const visible = matches.slice(0, Number(url.searchParams.get('per_page')))
        .map(run => ({ id: run.id, run_number: run.runNumber, event: run.event, head_branch: 'main', created_at: run.created_at }));
      return { total_count: matches.length, workflow_runs: visible };
    }
    const run = runs.get(Number(rest[1]));
    if (!run) throw Error(`unknown run ${path}`);
    if (rest.length === 2) {
      return {
        id: run.id, event: run.event, head_branch: 'main', path: '.github/workflows/reliability.yml',
        run_number: run.runNumber, run_attempt: run.attempts.length, created_at: run.created_at,
      };
    }
    if (rest[2] === 'attempts') return page(run.attempts[Number(rest[3]) - 1], url.searchParams);
    assert.equal(url.searchParams.get('filter'), 'all');
    const all = new Map(run.attempts.flat().map(entry => [entry.id, entry]));
    return page([...all.values()], url.searchParams);
  }
  return { github, job, reuse, addRun, queries };
}

const now = Date.UTC(2026, 11, 2);
const day = 24 * 60 * 60 * 1000;

// Synthetic Todoist that behaves like API v1: REST reads, and Sync writes whose command UUIDs are
// remembered once the command succeeds. A repeated UUID answers "ok" without applying anything, even
// with different arguments, and a repeated create returns its original temp ID mapping. Failed commands
// are not remembered. `faults` injects, by the index of the command sent, either a response lost after
// Todoist committed the command (`lost`) or a 503 before it ran (`unavailable`, no sync_status).
function syntheticTodoist(faults = new Map()) {
  const state = { tasks: [], closedTasks: [], notes: [], writes: [], closed: [] };
  const succeeded = new Map();
  const comments = new Map();
  let next = 0;
  let sent = 0;
  state.request = async path => {
    if (path.startsWith('/comments?')) {
      const id = new URLSearchParams(path.split('?')[1]).get('task_id');
      return { results: comments.get(id) ?? [], next_cursor: null };
    }
    assert.ok(path.startsWith('/tasks?'), path);
    assert.equal(new URLSearchParams(path.split('?')[1]).get('project_id'), 'drill');
    return { results: state.tasks.map(task => ({ ...task })), next_cursor: null };
  };
  const apply = ({ type, args }) => {
    const open = id => state.tasks.find(task => task.id === id);
    if (type === 'item_add') {
      const task = { id: `drill-${next++}`, ...args };
      state.tasks.push(task);
      return task.id;
    }
    if (type === 'item_update') {
      if (!open(args.id)) return { error_tag: 'ITEM_NOT_FOUND', error_code: 22, http_code: 404 };
      open(args.id).description = args.description;
      return undefined;
    }
    if (type === 'note_add') {
      if (!open(args.item_id) && !state.closedTasks.some(task => task.id === args.item_id)) {
        return { error_tag: 'ITEM_NOT_FOUND', error_code: 22, http_code: 404 };
      }
      state.notes.push(args.content);
      comments.set(args.item_id, [...(comments.get(args.item_id) ?? []), { content: args.content }]);
      return undefined;
    }
    if (type === 'item_close') {
      const task = open(args.id);
      if (!task) return { error_tag: 'ITEM_NOT_FOUND', error_code: 22, http_code: 404 };
      state.closed.push(task.id);
      state.closedTasks.push(task);
      state.tasks = state.tasks.filter(other => other !== task);
      return undefined;
    }
    throw Error(`unsupported command ${type}`);
  };
  state.sync = async commands => {
    assert.ok(Array.isArray(commands) && commands.length >= 1 && commands.length <= 100);
    const response = { sync_status: {}, temp_id_mapping: {} };
    for (const command of commands) {
      assert.match(command.uuid, /^[0-9a-f-]{36}$/);
      const fault = faults.get(sent++);
      state.writes.push({ type: command.type, uuid: command.uuid, args: command.args });
      if (fault === 'unavailable') throw Error('Todoist incident sync returned HTTP 503');
      const earlier = succeeded.get(command.uuid);
      if (earlier) {
        response.sync_status[command.uuid] = 'ok';
        if (earlier.tempId) response.temp_id_mapping[earlier.tempId] = earlier.id;
      } else {
        const result = apply(command);
        if (result && typeof result === 'object') {
          response.sync_status[command.uuid] = result;
        } else {
          response.sync_status[command.uuid] = 'ok';
          succeeded.set(command.uuid, { tempId: command.temp_id, id: result });
          if (command.temp_id) response.temp_id_mapping[command.temp_id] = result;
        }
      }
      if (fault === 'lost') throw Error('synthetic response lost after Todoist committed the command');
    }
    return response;
  };
  state.forgetUUIDs = () => succeeded.clear();
  return state;
}

const observe = (github, todoist, runId, attempt = '1', notify, at = now) => reconcileIncidents({
  repository, runId: String(runId), attempt: String(attempt), project: 'drill', github,
  request: todoist.request, sync: todoist.sync, notify, now: at,
});

test('a backend incident failure still lets the public incident open and deliver its wake', async t => {
  const backend = `monitor:${repository}:isolated-backend`;
  const valid = `${backend}\nLatest failure: 10/1`;
  for (const [name, descriptions, faults, expected] of [
    ['duplicate', [valid, valid], new Map(), /Duplicate incident tasks/],
    ['edited', [backend], new Map(), /Missing latest failure/],
    ['provider error', [], new Map([[0, 'unavailable']]), /HTTP 503/],
  ]) {
    await t.test(name, async () => {
      const gh = syntheticGitHub();
      const todoist = syntheticTodoist(faults);
      const notified = [];
      todoist.tasks.push(...descriptions.map((description, index) => ({ id: `backend-${index}`, description })));
      gh.addRun(10, [[gh.job(10, 101, 'isolated-backend', 'failure'), gh.job(10, 102, 'public', 'failure')]]);
      await assert.rejects(observe(gh.github, todoist, 10, 1, async event => {
        notified.push(event.monitor);
        return 'public-admission';
      }), expected);
      assert.deepEqual(notified, ['public']);
      const publicTasks = todoist.tasks.filter(task => task.description.startsWith(`monitor:${repository}:public\n`));
      assert.equal(publicTasks.length, 1);
      assert.match(publicTasks[0].description, /Lead notification admitted: public-admission/);
      assert.deepEqual(todoist.tasks.filter(task => task.id.startsWith('backend-')).map(task => task.description), descriptions);
    });
  }
});

test('a truncated workflow-run listing cannot close an incident with stale evidence', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, todoist, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  gh.addRun(12, [[gh.job(12, 121, 'public', 'failure')]]);
  const truncated = async path => {
    const reply = await gh.github(path);
    return path.includes('event=schedule') ? { ...reply, workflow_runs: reply.workflow_runs.slice(1) } : reply;
  };
  await assert.rejects(observe(truncated, todoist, 11), /Incomplete GitHub workflow history/);
  assert.equal(todoist.writes.length, 1);
  assert.equal(todoist.tasks.length, 1);
});

test('a later scheduled success continues an interrupted recovery without another note', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist(new Map([[1, 'lost']]));
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, todoist, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  await assert.rejects(observe(gh.github, todoist, 11), /response lost/);
  todoist.forgetUUIDs();
  gh.addRun(12, [[gh.job(12, 121, 'public', 'success')]]);
  await observe(gh.github, todoist, 12);
  assert.equal(todoist.notes.length, 1);
  assert.match(todoist.notes[0], new RegExp(jobUrl(11, 111)));
  assert.equal(todoist.closedTasks.length, 1);
});

test('a full page cannot hide later runs outside the bounded history', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, todoist, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  for (let id = 12; id < 32; id++) gh.addRun(id, [[gh.job(id, id * 10, 'public', 'skipped')]]);
  gh.addRun(32, [[gh.job(32, 321, 'public', 'failure')]]);
  await assert.rejects(observe(gh.github, todoist, 11), /refusing to order this replay/);
  assert.equal(todoist.writes.length, 1);
  assert.equal(todoist.tasks.length, 1);
});

test('an open failure is ordered by workflow run number when GitHub IDs are reversed', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(400, [[gh.job(400, 4001, 'public', 'failure')]], 'schedule', at(0), 1);
  await observe(gh.github, todoist, 400);
  gh.addRun(399, [[gh.job(399, 3991, 'public', 'success')]], 'schedule', at(1), 2);
  await observe(gh.github, todoist, 399);
  assert.equal(todoist.closedTasks.length, 1);
  assert.match(todoist.notes[0], new RegExp(jobUrl(399, 3991)));
});

test('an isolated failure opens one incident and only a later concluded success for that check closes it', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  const deliveries = [];
  let failNotification = true;
  const notify = async (event, id) => {
    deliveries.push({ event, id });
    if (failNotification) throw Error('synthetic Hermes failure');
    return `admission-${id.slice(0, 8)}`;
  };
  const failed = gh.job(10, 101, 'public', 'failure');
  gh.addRun(10, [[failed, gh.job(10, 102, 'isolated-browser', 'success')]]);
  await assert.rejects(observe(gh.github, todoist, 10, 1, notify), /notifications did not complete/);

  // Only the incident writer is re-run: attempt 2 lists a reused copy of the attempt-1 monitor job.
  gh.addRun(10, [[failed], [gh.reuse(failed, 105, 2)]]);
  failNotification = false;
  await observe(gh.github, todoist, 10, 2, notify);
  assert.equal(deliveries[0].id, deliveries[1].id, 'a writer-only rerun replays the same wake');
  assert.equal(deliveries[1].event.incident_id, 'drill-0');
  assert.equal(deliveries[1].event.run_url, jobUrl(10, 101), 'evidence is the executing job, not attempt 2');
  assert.match(todoist.tasks[0].description, /\nLatest failure: 10\/1\n/);
  assert.match(todoist.tasks[0].description, /\nLead notification admitted: admission-/);
  const creates = todoist.writes.filter(write => write.type === 'item_add');
  assert.equal(creates.length, 1, 'the replay finds the open incident');
  // Had the first create been lost after Todoist admitted it, the replay reuses its command UUID.
  const lost = syntheticTodoist();
  await observe(gh.github, lost, 10, 2);
  assert.equal(lost.writes[0].uuid, creates[0].uuid, 'Todoist creation is idempotent across attempts');

  gh.addRun(11, [[gh.job(11, 111, 'public', 'failure')]]);
  await observe(gh.github, todoist, 11, 1, notify);
  assert.equal(deliveries.length, 2, 'the durable receipt suppresses later wakes');
  assert.equal(todoist.tasks.length, 1);
  assert.equal(todoist.tasks[0].priority, 4);
  assert.match(todoist.tasks[0].description, /\nLatest failure: 11\/1\n/);

  gh.addRun(12, [[gh.job(12, 121, 'public', 'skipped'), gh.job(12, 122, 'isolated-browser', 'success')]]);
  await observe(gh.github, todoist, 12);
  assert.equal(todoist.tasks.length, 1, 'a skipped or unrelated check does not close the incident');

  gh.addRun(13, [[gh.job(13, 131, 'public', 'cancelled')]]);
  await observe(gh.github, todoist, 13);
  assert.equal(todoist.tasks.length, 1, 'a cancelled check does not close the incident');

  gh.addRun(14, [[gh.job(14, 141, 'public', 'success')]]);
  await observe(gh.github, todoist, 14);
  assert.equal(todoist.tasks.length, 0);
  assert.deepEqual(todoist.notes, [`The same monitored job passed in ${jobUrl(14, 141)}.\nRecovery for failure 11/1.`]);
});

test('reused jobs are attributed to the attempt and job that executed them', async () => {
  const gh = syntheticGitHub();
  gh.addRun(19, [[gh.job(19, 191, 'public', 'failure')]]);
  const openIncident = () => {
    const todoist = syntheticTodoist();
    todoist.tasks.push({ id: 'open', description: `monitor:${repository}:public\nOpened by x\nLatest failure: 19/1\nLatest evidence: x` });
    return todoist;
  };
  // Attempt 1: public passed and recovers the run-19 incident.
  const passed = gh.job(20, 201, 'public', 'success');
  const backend = gh.job(20, 202, 'isolated-backend', 'failure');
  gh.addRun(20, [[passed, backend]]);
  const first = openIncident();
  await observe(gh.github, first, 20, 1);
  assert.deepEqual(first.notes, [`The same monitored job passed in ${jobUrl(20, 201)}.\nRecovery for failure 19/1.`]);

  // Attempt 2 re-ran only the backend. GitHub lists a copy of the public job with a new ID and
  // run_attempt 2. Replaying the recovery must cite job 201 and reuse its request IDs.
  gh.addRun(20, [[passed, backend], [gh.reuse(passed, 205, 2), gh.job(20, 206, 'isolated-backend', 'failure', 2)]]);
  const replay = openIncident();
  await observe(gh.github, replay, 20, 2);
  assert.deepEqual(replay.notes, first.notes);
  const publicWrites = todoist => todoist.writes.filter(write => ['note_add', 'item_close'].includes(write.type));
  assert.equal(publicWrites(first).length, 2);
  assert.deepEqual(publicWrites(replay), publicWrites(first));

  // Attempt 3 re-ran public, which failed (job 207). Attempt 4 re-ran only the backend and lists a copy of
  // that failure; it is the recorded 20/3 failure, not a new attempt-4 failure with a new link.
  const failed = gh.job(20, 207, 'public', 'failure', 3);
  gh.addRun(20, [[passed, backend], [gh.reuse(passed, 205, 2), gh.job(20, 206, 'isolated-backend', 'failure', 2)],
    [failed], [gh.reuse(failed, 208, 4), gh.job(20, 209, 'isolated-backend', 'success', 4)]]);
  const later = syntheticTodoist();
  await observe(gh.github, later, 20, 3);
  const before = later.tasks.find(task => task.description.startsWith(`monitor:${repository}:public`)).description;
  assert.match(before, /\nLatest failure: 20\/3\n/);
  await observe(gh.github, later, 20, 4);
  const after = later.tasks.find(task => task.description.startsWith(`monitor:${repository}:public`)).description;
  assert.equal(after, before);
  assert.match(after, new RegExp(`Latest evidence: ${jobUrl(20, 207)}`));
  assert.ok(gh.queries.includes(`/repos/${repository}/actions/runs/20/attempts/4/jobs?per_page=100&page=1`));

  // An older listing shape that repeats the original job object resolves the same way.
  gh.addRun(21, [[gh.job(21, 211, 'public', 'failure')], [gh.job(21, 211, 'public', 'failure')]]);
  const repeated = syntheticTodoist();
  await observe(gh.github, repeated, 21, 2);
  assert.match(repeated.tasks[0].description, /\nLatest failure: 21\/1\n/);
});

test('an unattributable reused job fails before any incident side effect', async () => {
  const gh = syntheticGitHub();
  // A copy that "started" before it was created but repeats no earlier job.
  const orphan = { ...gh.job(22, 229, 'public', 'success', 2), created_at: at(229 * 60 + 600) };
  gh.addRun(22, [[gh.job(22, 221, 'isolated-backend', 'failure')], [orphan]]);
  await assert.rejects(reconcileIncidents({
    repository, runId: '22', attempt: '2', project: 'drill', github: gh.github,
    request: async () => assert.fail('must not read or mutate Todoist'),
  }), /Cannot attribute reused public job/);
});

test('reused jobs omitted from a later attempt page keep their original evidence and replay', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  const deliveries = [];
  const notify = async (event, id) => {
    deliveries.push({ event, id });
    if (deliveries.length === 1) throw Error('synthetic Hermes failure');
    return 'admitted-2';
  };
  const writer = (run, id, attempt) => ({ ...gh.job(run, id, 'incidents', 'success', attempt) });
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')]]);
  await assert.rejects(observe(gh.github, todoist, 25, 1, notify), /notifications did not complete/);
  // Attempt 2 re-ran only the writer and GitHub lists only that job on the attempt-2 page.
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')], [writer(25, 259, 2)]]);
  await observe(gh.github, todoist, 25, 2, notify);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].id, deliveries[1].id);
  assert.equal(deliveries[1].event.run_url, jobUrl(25, 251));
  assert.match(todoist.tasks[0].description, /\nLatest failure: 25\/1\n/);

  // Attempt 3 re-ran public, which passed; attempt 4 re-ran only the writer and omits public again.
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')], [writer(25, 259, 2)],
    [gh.job(25, 253, 'public', 'success', 3)], [writer(25, 254, 4)]]);
  await observe(gh.github, todoist, 25, 4);
  assert.equal(todoist.tasks.length, 0);
  assert.deepEqual(todoist.notes, [`The same monitored job passed in ${jobUrl(25, 253)}.\nRecovery for failure 25/1.`]);
});

test('a newer concluded observation supersedes a stale success, a stale failure, and an earlier attempt', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(30, [[gh.job(30, 301, 'public', 'success'), gh.job(30, 302, 'isolated-backend', 'failure')]]);
  gh.addRun(31, [[gh.job(31, 311, 'public', 'failure')]], 'workflow_dispatch');
  gh.addRun(32, [[gh.job(32, 321, 'isolated-backend', 'success')]]);
  // A replayed run-30 writer must not record its public success over run 31's failure, nor its backend
  // failure over run 32's success.
  await observe(gh.github, todoist, 30);
  assert.deepEqual(todoist.writes, []);

  await observe(gh.github, todoist, 31);
  assert.equal(todoist.tasks.length, 1);

  // The newest actual observation supersedes whatever its own writer did: run 33's writer failed, so it
  // recorded nothing, and a replay of run 31 still must not record its older failure over run 33's pass.
  gh.addRun(33, [[gh.job(33, 331, 'public', 'success'), gh.job(33, 332, 'incidents', 'failure')]]);
  const before = todoist.writes.length;
  await observe(gh.github, todoist, 31);
  await observe(gh.github, todoist, 30);
  assert.equal(todoist.writes.length, before);
  assert.match(todoist.tasks[0].description, /Latest failure: 31\/1/);

  // Attempt 2 of run 40 re-ran public; a delayed attempt-1 writer must not act on the superseded result.
  gh.addRun(40, [[gh.job(40, 401, 'public', 'success')], [gh.job(40, 402, 'public', 'failure', 2)]]);
  await observe(gh.github, todoist, 40, 1);
  assert.equal(todoist.tasks.length, 1);
  assert.match(todoist.tasks[0].description, /Latest failure: 31\/1/);
});

test('newer results of other checks do not supersede a check that has no newer observation', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(34, [[gh.job(34, 341, 'public', 'failure')]]);
  // Run 35 concluded only other monitors and its writer failed; run 36 skipped public.
  gh.addRun(35, [[gh.job(35, 351, 'isolated-browser', 'success'), gh.job(35, 352, 'isolated-backend', 'failure'),
    gh.job(35, 353, 'incidents', 'failure')]]);
  gh.addRun(36, [[gh.job(36, 361, 'public', 'skipped')]], 'workflow_dispatch');
  await observe(gh.github, todoist, 34);
  assert.equal(todoist.tasks.length, 1);
  assert.match(todoist.tasks[0].description, /Latest failure: 34\/1/);
});

test('recovery is not suppressed by newer runs that skipped or cancelled the check, or concluded only other checks', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(49, [[gh.job(49, 491, 'public', 'failure')]]);
  todoist.tasks.push({
    id: 'open', description: `monitor:${repository}:public\nOpened by x\nLatest failure: 49/1\nLatest evidence: x`,
  });
  gh.addRun(50, [[gh.job(50, 501, 'public', 'success')]]);
  gh.addRun(51, [[gh.job(51, 511, 'public', 'cancelled'), gh.job(51, 512, 'isolated-browser', 'failure')]]);
  gh.addRun(52, [[gh.job(52, 521, 'public', 'skipped')]], 'workflow_dispatch');
  await observe(gh.github, todoist, 50);
  assert.deepEqual(todoist.closed, ['open']);
  assert.ok(gh.queries.some(path => path.includes('event=schedule')));
  assert.ok(gh.queries.some(path => path.includes('event=workflow_dispatch')));
});

test('a monitor timeout is a failure', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  gh.addRun(60, [[gh.job(60, 601, 'isolated-backend', 'timed_out')]]);
  await observe(gh.github, todoist, 60);
  assert.equal(todoist.tasks.length, 1);
  assert.equal(todoist.tasks[0].priority, 3);
});

test('unbounded history and non-monitor runs have no incident side effects', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  const noWrites = async () => assert.fail('must not read or mutate Todoist');
  gh.addRun(70, [[gh.job(70, 701, 'public', 'failure')]]);
  for (let id = 71; id <= 92; id++) gh.addRun(id, [[]]);
  await assert.rejects(reconcileIncidents({
    repository, runId: '70', attempt: '1', project: 'drill', github: gh.github, request: noWrites,
  }), /refusing to order this replay/);

  gh.addRun(100, [[gh.job(100, 1001, 'public', 'failure')]], 'pull_request');
  await reconcileIncidents({ repository, runId: '100', attempt: '1', project: 'drill', github: gh.github, request: noWrites });
  assert.deepEqual(todoist.writes, []);
});

test('incomplete or inconsistent GitHub job pages fail before any Todoist call', async () => {
  const noTodoist = async () => assert.fail('must not read or mutate Todoist');
  const cases = [
    ['a short page before the reported total', body => ({ ...body, total_count: body.total_count + 1 }), /ended before its reported total/],
    ['an empty page before the reported total', body => ({ ...body, jobs: [], total_count: 1 }), /ended before its reported total/],
    ['more jobs than the reported total', body => ({ ...body, total_count: 0 }), /more jobs than its reported total/],
    ['the same job listed twice', body => ({ ...body, jobs: [body.jobs[0], body.jobs[0]], total_count: 2 }), /same job twice/],
    ['a missing total', body => ({ jobs: body.jobs }), /Invalid GitHub job page/],
  ];
  for (const [name, tamper, error] of cases) {
    const gh = syntheticGitHub();
    gh.addRun(110, [[gh.job(110, 1101, 'public', 'failure')]]);
    const github = async path => {
      const body = await gh.github(path);
      return path.includes('/runs/110/attempts/1/jobs') ? tamper(body) : body;
    };
    await assert.rejects(reconcileIncidents({
      repository, runId: '110', attempt: '1', project: 'drill', github, request: noTodoist, sync: noTodoist, now,
    }), error, name);
  }

  // A total that changes between pages: page 1 is full, page 2 reports a different total.
  const gh = syntheticGitHub();
  const many = Array.from({ length: 101 }, (_, index) => gh.job(111, 1200 + index, `other-${index}`, 'success'));
  gh.addRun(111, [[gh.job(111, 1111, 'public', 'failure'), ...many]]);
  const github = async path => {
    const body = await gh.github(path);
    return path.endsWith('page=2') ? { ...body, total_count: body.total_count + 5 } : body;
  };
  await assert.rejects(reconcileIncidents({
    repository, runId: '111', attempt: '1', project: 'drill', github, request: noTodoist, sync: noTodoist, now,
  }), /changed while it was read/);
});

test('invalid Todoist task pages fail before any write', async () => {
  const gh = syntheticGitHub();
  gh.addRun(115, [[gh.job(115, 1151, 'public', 'failure')]]);
  const noWrites = async () => assert.fail('must not write');
  for (const page of [
    { results: [], next_cursor: 7 },
    { results: [], next_cursor: '' },
    { results: [{ id: 'x' }], next_cursor: null },
    { results: [{ id: 'bad id', description: '' }], next_cursor: null },
    { next_cursor: null },
  ]) {
    await assert.rejects(reconcileIncidents({
      repository, runId: '115', attempt: '1', project: 'drill', github: gh.github,
      request: async () => page, sync: noWrites, now,
    }), /Invalid Todoist task/);
  }
});

test('replays older than the Todoist command UUID window fail before any Todoist call', async () => {
  const gh = syntheticGitHub();
  const noTodoist = async () => assert.fail('must not read or mutate Todoist');
  gh.addRun(120, [[gh.job(120, 1201, 'public', 'failure')]]);
  const replay = at => reconcileIncidents({
    repository, runId: '120', attempt: '1', project: 'drill', github: gh.github, request: noTodoist, sync: noTodoist, now: at,
  });
  // GitHub allows reruns for 30 days; Todoist only guarantees UUID deduplication for 14.
  await assert.rejects(replay(Date.UTC(2026, 11, 1) + 13 * day), /older than the Todoist command replay window/);
  await assert.rejects(replay(Date.UTC(2026, 11, 1) + 29 * day), /older than the Todoist command replay window/);
  const undated = syntheticGitHub();
  undated.addRun(121, [[undated.job(121, 1211, 'public', 'failure')]], 'schedule', null);
  await assert.rejects(reconcileIncidents({
    repository, runId: '121', attempt: '1', project: 'drill', github: undated.github, request: noTodoist, sync: noTodoist, now,
  }), /no valid creation time/);
  // Within the window the replay proceeds.
  const todoist = syntheticTodoist();
  await observe(gh.github, todoist, 120, 1, undefined, Date.UTC(2026, 11, 1) + 11 * day);
  assert.equal(todoist.tasks.length, 1);
});

test('a rejected or unconfirmed Sync command stops the writer and its retry completes once', async () => {
  const gh = syntheticGitHub();
  gh.addRun(125, [[gh.job(125, 1251, 'public', 'failure')]]);
  const todoist = syntheticTodoist();
  const sync = todoist.sync;
  todoist.sync = async commands => ({ sync_status: { [commands[0].uuid]: { error_tag: 'INVALID_ARGUMENT_VALUE', http_code: 400 } } });
  await assert.rejects(observe(gh.github, todoist, 125), /rejected item_add \(INVALID_ARGUMENT_VALUE, HTTP 400\)/);
  todoist.sync = async () => ({});
  await assert.rejects(observe(gh.github, todoist, 125), /no status for item_add/);
  todoist.sync = async commands => ({ sync_status: { [commands[0].uuid]: 'ok' }, temp_id_mapping: {} });
  await assert.rejects(observe(gh.github, todoist, 125), /no identity for the created incident/);
  todoist.sync = sync;
  await observe(gh.github, todoist, 125);
  assert.equal(todoist.tasks.length, 1);
});

test('a replayed create of an incident that was closed meanwhile is not used for wakes', async () => {
  const gh = syntheticGitHub();
  gh.addRun(130, [[gh.job(130, 1301, 'public', 'failure')]]);
  const todoist = syntheticTodoist(new Map([[0, 'lost']]));
  const notify = async () => assert.fail('must not wake for a closed incident');
  await assert.rejects(observe(gh.github, todoist, 130, 1, notify), /response lost/);
  // Someone closes the incident by hand before the writer is re-run.
  todoist.closedTasks.push(...todoist.tasks);
  todoist.tasks = [];
  await assert.rejects(observe(gh.github, todoist, 130, 1, notify), /not the open incident/);
  assert.equal(todoist.writes.filter(write => write.type === 'item_add').length, 2);
  assert.equal(todoist.closedTasks.length, 1, 'the replayed create made no second task');
});

// Every Todoist write in a failure, a newer failure and a recovery is made ambiguous in turn: Todoist
// commits it and the response is lost, or Todoist answers 503 before running it. The writer then fails and
// is re-run as a writer-only attempt. In every case the end state matches an uninterrupted sequence: one
// task, one update, one Lead wake receipt, one recovery comment, one close.
test('lockstep: an ambiguous write at any position and its writer-only rerun produce no duplicates', async () => {
  const sequence = async faults => {
    const gh = syntheticGitHub();
    const todoist = syntheticTodoist(faults);
    const deliveries = new Set();
    const notify = async (event, id) => {
      deliveries.add(id);
      return `admission-${id.slice(0, 8)}`;
    };
    const steps = [[200, 'failure'], [201, 'failure'], [202, 'success']];
    let failures = 0;
    for (const [run, conclusion] of steps) {
      const monitorJob = gh.job(run, run * 10 + 1, 'public', conclusion);
      gh.addRun(run, [[monitorJob]]);
      try {
        await observe(gh.github, todoist, run, 1, notify);
      } catch (error) {
        // A lost receipt write surfaces as an incomplete notification.
        assert.match(error.message, /response lost|HTTP 503|notifications did not complete/);
        failures++;
        // Only the incident writer is re-run; attempt 2 lists just the writer.
        gh.addRun(run, [[monitorJob], [gh.job(run, run * 10 + 9, 'incidents', 'success', 2)]]);
        await observe(gh.github, todoist, run, 2, notify);
      }
    }
    return { todoist, deliveries, failures };
  };

  const clean = await sequence(new Map());
  const commandCount = clean.todoist.writes.length;
  assert.deepEqual(clean.todoist.writes.map(write => write.type),
    ['item_add', 'item_update', 'item_update', 'note_add', 'item_close']);
  const summary = ({ todoist, deliveries }) => ({
    open: todoist.tasks.length,
    closed: todoist.closed,
    notes: todoist.notes,
    descriptions: todoist.closedTasks.map(task => task.description),
    deliveries: deliveries.size,
  });
  const expected = summary(clean);
  assert.deepEqual(expected.notes, [`The same monitored job passed in ${jobUrl(202, 2021)}.\nRecovery for failure 201/1.`]);
  assert.equal(expected.deliveries, 1);
  assert.match(expected.descriptions[0], /\nLatest failure: 201\/1\n/);
  assert.match(expected.descriptions[0], /\nLead notification admitted: admission-/);

  for (let position = 0; position < commandCount; position++) {
    for (const mode of ['lost', 'unavailable']) {
      const result = await sequence(new Map([[position, mode]]));
      assert.equal(result.failures, 1, `${mode} at ${position}`);
      assert.deepEqual(summary(result), expected, `${mode} at ${position}`);
      const uuids = result.todoist.writes.map(write => write.uuid);
      assert.equal(new Set(uuids).size, commandCount, `${mode} at ${position} repeats only the same command UUIDs`);
    }
  }
});

test('Hermes delivery is off unless activated, signed, and requires durable canonical admission', async () => {
  assert.equal(hermesWebhook('https://lead.example.test/hook', 'synthetic-key', { send: () => assert.fail() }), undefined);
  assert.throws(() => hermesWebhook(undefined, undefined, { active: 'true' }), /requires a webhook URL/);
  const event = { event_type: 'reliability-failure', monitor: 'public', incident: `${repository}:public:drill-0` };
  const reply = body => hermesWebhook('https://lead.example.test/webhooks/reliability', 'synthetic-key', {
    active: 'true',
    async send(url, request) {
      assert.equal(url.pathname, '/webhooks/reliability');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers['X-Request-ID'], 'synthetic-delivery');
      const raw = JSON.stringify(event);
      assert.equal(request.body, raw);
      const expected = createHmac('sha256', 'synthetic-key').update(`${request.headers['X-Webhook-Timestamp']}.${raw}`).digest('hex');
      assert.equal(request.headers['X-Webhook-Signature-V2'], expected);
      return Response.json(body);
    },
  });
  await assert.rejects(reply({ status: 'ignored' })(event, 'synthetic-delivery'), /did not durably admit/);
  await assert.rejects(reply({ status: 'accepted' })(event, 'synthetic-delivery'), /did not durably admit/,
    'an in-memory native acknowledgement is not admission');
  await assert.rejects(reply({ status: 'accepted', admission: { durable: true, id: 'a1', delivery_id: 'synthetic-delivery', incident: 'other' } })(event, 'synthetic-delivery'), /did not durably admit/);
  assert.equal(await reply({
    status: 'duplicate', admission: { durable: true, id: 'a1', delivery_id: 'synthetic-delivery', incident: event.incident },
  })(event, 'synthetic-delivery'), 'a1');
});

test('an unadmitted wake leaves no receipt and does not stop other incidents or wakes', async () => {
  const gh = syntheticGitHub();
  const todoist = syntheticTodoist();
  const notified = [];
  gh.addRun(80, [[gh.job(80, 801, 'public', 'failure'), gh.job(80, 802, 'isolated-backend', 'failure')]]);
  await assert.rejects(observe(gh.github, todoist, 80, 1, async event => {
    notified.push(event.monitor);
    if (event.monitor === 'public') throw Error('Hermes did not durably admit the reliability event');
    return 'admitted-1';
  }), /notifications did not complete/);
  assert.equal(todoist.tasks.length, 2);
  assert.deepEqual(notified, ['public', 'isolated-backend']);
  const [publicTask, backendTask] = todoist.tasks;
  assert.doesNotMatch(publicTask.description, /Lead notification admitted/);
  assert.match(backendTask.description, /\nLead notification admitted: admitted-1$/);
});
