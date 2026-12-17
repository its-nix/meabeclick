import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { githubClient, githubIssues, hermesWebhook, reconcileIncidents } from '../../scripts/monitoring/incidents.mjs';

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
const bot = { login: 'github-actions[bot]', type: 'Bot' };
const record = (monitor, rest = '') => `<!-- monitor:${repository}:${monitor} -->${rest}`;

// Synthetic GitHub issues. Reads filter by state, author login and last update, as GitHub does. `faults` injects, by
// the index of the write sent, either a response lost after GitHub committed the write (`lost`) or a 503
// before it ran (`unavailable`). GitHub has no idempotency key, so a repeated create makes a second issue.
function syntheticIssues(faults = new Map()) {
  const state = { open: [], closed: [], writes: [] };
  const root = `/repos/${repository}/issues`;
  let next = 1;
  let sent = 0;
  const apply = (method, path, body) => {
    if (method === 'POST' && path === root) {
      const issue = { number: next++, state: 'open', user: bot, updated_at: at(0), ...body };
      state.open.push(issue);
      return issue;
    }
    const number = Number(path.match(/\/issues\/(\d+)$/)[1]);
    const issue = [...state.open, ...state.closed].find(other => other.number === number);
    assert.ok(issue, path);
    assert.equal(method, 'PATCH');
    Object.assign(issue, body);
    if (body.state === 'closed') state.close(issue);
    return issue;
  };
  state.reopen = issue => {
    issue.state = 'open';
    state.closed = state.closed.filter(other => other !== issue);
    if (!state.open.includes(issue)) state.open.push(issue);
  };
  state.close = issue => {
    issue.state = 'closed';
    state.open = state.open.filter(other => other !== issue);
    state.closed.unshift(issue);
  };
  state.seed = (body, extra = {}) => {
    const issue = { number: next++, state: 'open', user: bot, updated_at: at(0), body, ...extra };
    state.open.push(issue);
    return issue;
  };
  state.github = async (path, { method = 'GET', body } = {}) => {
    const url = new URL(path, 'https://api.github.test');
    if (method === 'GET') {
      assert.equal(url.pathname, root);
      state.beforeRead?.(url.searchParams.get('state'));
      const query = url.searchParams;
      const since = Date.parse(query.get('since') ?? at(-1));
      const matches = { open: state.open, all: [...state.open, ...state.closed] }[query.get('state')]
        .filter(issue => issue.user.login === query.get('creator') && Date.parse(issue.updated_at) >= since);
      return structuredClone(matches.slice(0, Number(query.get('per_page'))));
    }
    const fault = faults.get(sent++);
    const type = method === 'PATCH' ? (body.state ? 'close' : 'update') : 'create';
    state.writes.push(type);
    if (fault === 'unavailable') throw Error('GitHub POST returned HTTP 503');
    const result = structuredClone(apply(method, url.pathname, body));
    if (fault === 'lost') throw Error('synthetic response lost after GitHub committed the write');
    return result;
  };
  return state;
}

const observe = (github, issues, runId, attempt = '1', notify, options = {}) => reconcileIncidents({
  repository, runId: String(runId), attempt: String(attempt), github,
  issues: githubIssues(issues.github, repository), notify, now, ...options,
});
const recovered = (issue, run, id) => assert.ok(issue.body.endsWith(`\n\nThe same check passed in ${jobUrl(run, id)}`), issue.body);
const failure = (run, attempt, id) => `\nLatest failure: ${run}/${attempt} (run #${run}) ${jobUrl(run, id)}`;
const failedIn = (issue, run, attempt, id) => assert.ok(issue.body.includes(`${failure(run, attempt, id)}\n`), issue.body);
const untouchable = { github: async () => assert.fail('must not read or write issues') };

test('a backend incident failure still lets the public incident open and deliver its wake', async t => {
  const backend = record('isolated-backend');
  const valid = backend + failure(10, 1, 101);
  for (const [name, bodies, faults, expected] of [
    ['duplicate', [valid, valid], new Map(), /Duplicate incident issues/],
    ['edited', [backend], new Map(), /Missing latest failure/],
    ['provider error', [], new Map([[0, 'unavailable']]), /HTTP 503/],
  ]) {
    await t.test(name, async () => {
      const gh = syntheticGitHub();
      const issues = syntheticIssues(faults);
      const notified = [];
      const seeded = bodies.map(body => issues.seed(body));
      gh.addRun(10, [[gh.job(10, 101, 'isolated-backend', 'failure'), gh.job(10, 102, 'public', 'failure')]]);
      await assert.rejects(observe(gh.github, issues, 10, 1, async event => {
        notified.push(event.monitor);
        return 'public-admission';
      }), expected);
      assert.deepEqual(notified, ['public']);
      const publicIssues = issues.open.filter(issue => issue.body.startsWith(record('public', '\n')));
      assert.equal(publicIssues.length, 1);
      assert.match(publicIssues[0].body, /\nLead notification admitted\.$/);
      assert.deepEqual(seeded.map(issue => issue.body), bodies);
    });
  }
});

test('a truncated workflow-run listing cannot close an incident with stale evidence', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, issues, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  gh.addRun(12, [[gh.job(12, 121, 'public', 'failure')]]);
  const truncated = async path => {
    const reply = await gh.github(path);
    return path.includes('event=schedule') ? { ...reply, workflow_runs: reply.workflow_runs.slice(1) } : reply;
  };
  await assert.rejects(observe(truncated, issues, 11), /Incomplete GitHub workflow history/);
  assert.equal(issues.writes.length, 1);
  assert.equal(issues.open.length, 1);
});

test('a later scheduled success completes a recovery that failed', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues(new Map([[1, 'unavailable']]));
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, issues, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  await assert.rejects(observe(gh.github, issues, 11), /HTTP 503/);
  gh.addRun(12, [[gh.job(12, 121, 'public', 'success')]]);
  await observe(gh.github, issues, 12);
  assert.equal(issues.closed.length, 1);
  recovered(issues.closed[0], 12, 121);
});

test('a full page cannot hide later runs outside the bounded history', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, issues, 10);
  gh.addRun(11, [[gh.job(11, 111, 'public', 'success')]]);
  for (let id = 12; id < 32; id++) gh.addRun(id, [[gh.job(id, id * 10, 'public', 'skipped')]]);
  gh.addRun(32, [[gh.job(32, 321, 'public', 'failure')]]);
  await assert.rejects(observe(gh.github, issues, 11), /refusing to order this replay/);
  assert.equal(issues.writes.length, 1);
  assert.equal(issues.open.length, 1);
});

test('an open failure is ordered by workflow run number when GitHub IDs are reversed', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(400, [[gh.job(400, 4001, 'public', 'failure')]], 'schedule', at(0), 1);
  await observe(gh.github, issues, 400);
  gh.addRun(399, [[gh.job(399, 3991, 'public', 'success')]], 'schedule', at(1), 2);
  await observe(gh.github, issues, 399);
  assert.equal(issues.closed.length, 1);
  recovered(issues.closed[0], 399, 3991);
});

test('an isolated failure opens one incident and only a later concluded success for that check closes it', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  const deliveries = [];
  let failNotification = true;
  const notify = async (event, id) => {
    deliveries.push({ event, id });
    if (failNotification) throw Error('synthetic Hermes failure');
    return `admission-${id.slice(0, 8)}`;
  };
  const failed = gh.job(10, 101, 'public', 'failure');
  gh.addRun(10, [[failed, gh.job(10, 102, 'isolated-browser', 'success')]]);
  await assert.rejects(observe(gh.github, issues, 10, 1, notify), /notifications did not complete/);

  // Only the incident writer is re-run: attempt 2 lists a reused copy of the attempt-1 monitor job.
  gh.addRun(10, [[failed], [gh.reuse(failed, 105, 2)]]);
  failNotification = false;
  await observe(gh.github, issues, 10, 2, notify);
  assert.equal(deliveries[0].id, deliveries[1].id, 'a writer-only rerun replays the same wake');
  assert.equal(deliveries[1].event.incident_id, '1');
  assert.equal(deliveries[1].event.run_url, jobUrl(10, 101), 'evidence is the executing job, not attempt 2');
  failedIn(issues.open[0], 10, 1, 101);
  assert.match(issues.open[0].body, /\nLead notification admitted\.$/);
  assert.doesNotMatch(issues.open[0].body, /admission-/, 'the admission ID stays out of the public issue');
  assert.equal(issues.writes.filter(write => write === 'create').length, 1, 'the replay finds the open incident');

  gh.addRun(11, [[gh.job(11, 111, 'public', 'failure')]]);
  await observe(gh.github, issues, 11, 1, notify);
  assert.equal(deliveries.length, 2, 'the durable receipt suppresses later wakes');
  assert.equal(issues.open.length, 1);
  assert.equal(issues.open[0].title, 'Site check failed: Public booking and availability');
  failedIn(issues.open[0], 11, 1, 111);

  gh.addRun(12, [[gh.job(12, 121, 'public', 'skipped'), gh.job(12, 122, 'isolated-browser', 'success')]]);
  await observe(gh.github, issues, 12);
  assert.equal(issues.open.length, 1, 'a skipped or unrelated check does not close the incident');

  gh.addRun(13, [[gh.job(13, 131, 'public', 'cancelled')]]);
  await observe(gh.github, issues, 13);
  assert.equal(issues.open.length, 1, 'a cancelled check does not close the incident');

  gh.addRun(14, [[gh.job(14, 141, 'public', 'success')]]);
  await observe(gh.github, issues, 14);
  assert.equal(issues.open.length, 0);
  recovered(issues.closed[0], 14, 141);
});

test('reused jobs are attributed to the attempt and job that executed them', async () => {
  const gh = syntheticGitHub();
  gh.addRun(19, [[gh.job(19, 191, 'public', 'failure')]]);
  const openIncident = () => {
    const issues = syntheticIssues();
    issues.seed(record('public', failure(19, 1, 191)));
    return issues;
  };
  // Attempt 1: public passed and recovers the run-19 incident.
  const passed = gh.job(20, 201, 'public', 'success');
  const backend = gh.job(20, 202, 'isolated-backend', 'failure');
  gh.addRun(20, [[passed, backend]]);
  const first = openIncident();
  await observe(gh.github, first, 20, 1);
  recovered(first.closed[0], 20, 201);

  // Attempt 2 re-ran only the backend. GitHub lists a copy of the public job with a new ID and
  // run_attempt 2. Replaying the recovery must cite job 201.
  gh.addRun(20, [[passed, backend], [gh.reuse(passed, 205, 2), gh.job(20, 206, 'isolated-backend', 'failure', 2)]]);
  const replay = openIncident();
  await observe(gh.github, replay, 20, 2);
  assert.deepEqual(replay.closed, first.closed);
  assert.deepEqual(first.writes, ['close', 'create']);
  assert.deepEqual(replay.writes, first.writes);

  // Attempt 3 re-ran public, which failed (job 207). Attempt 4 re-ran only the backend and lists a copy of
  // that failure; it is the recorded 20/3 failure, not a new attempt-4 failure with a new link.
  const failed = gh.job(20, 207, 'public', 'failure', 3);
  gh.addRun(20, [[passed, backend], [gh.reuse(passed, 205, 2), gh.job(20, 206, 'isolated-backend', 'failure', 2)],
    [failed], [gh.reuse(failed, 208, 4), gh.job(20, 209, 'isolated-backend', 'success', 4)]]);
  const later = syntheticIssues();
  await observe(gh.github, later, 20, 3);
  const before = later.open.find(issue => issue.body.startsWith(record('public'))).body;
  failedIn({ body: before }, 20, 3, 207);
  await observe(gh.github, later, 20, 4);
  const after = later.open.find(issue => issue.body.startsWith(record('public'))).body;
  assert.equal(after, before);
  assert.ok(gh.queries.includes(`/repos/${repository}/actions/runs/20/attempts/4/jobs?per_page=100&page=1`));

  // An older listing shape that repeats the original job object resolves the same way.
  gh.addRun(21, [[gh.job(21, 211, 'public', 'failure')], [gh.job(21, 211, 'public', 'failure')]]);
  const repeated = syntheticIssues();
  await observe(gh.github, repeated, 21, 2);
  failedIn(repeated.open[0], 21, 1, 211);
});

test('an unattributable reused job fails before any incident side effect', async () => {
  const gh = syntheticGitHub();
  // A copy that "started" before it was created but repeats no earlier job.
  const orphan = { ...gh.job(22, 229, 'public', 'success', 2), created_at: at(229 * 60 + 600) };
  gh.addRun(22, [[gh.job(22, 221, 'isolated-backend', 'failure')], [orphan]]);
  await assert.rejects(reconcileIncidents({
    repository, runId: '22', attempt: '2', github: gh.github, issues: githubIssues(untouchable.github, repository),
  }), /Cannot attribute reused public job/);
});

test('reused jobs omitted from a later attempt page keep their original evidence and replay', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  const deliveries = [];
  const notify = async (event, id) => {
    deliveries.push({ event, id });
    if (deliveries.length === 1) throw Error('synthetic Hermes failure');
    return 'admitted-2';
  };
  const writer = (run, id, attempt) => ({ ...gh.job(run, id, 'incidents', 'success', attempt) });
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')]]);
  await assert.rejects(observe(gh.github, issues, 25, 1, notify), /notifications did not complete/);
  // Attempt 2 re-ran only the writer and GitHub lists only that job on the attempt-2 page.
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')], [writer(25, 259, 2)]]);
  await observe(gh.github, issues, 25, 2, notify);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].id, deliveries[1].id);
  assert.equal(deliveries[1].event.run_url, jobUrl(25, 251));
  failedIn(issues.open[0], 25, 1, 251);

  // Attempt 3 re-ran public, which passed; attempt 4 re-ran only the writer and omits public again.
  gh.addRun(25, [[gh.job(25, 251, 'public', 'failure')], [writer(25, 259, 2)],
    [gh.job(25, 253, 'public', 'success', 3)], [writer(25, 254, 4)]]);
  await observe(gh.github, issues, 25, 4);
  assert.equal(issues.open.length, 0);
  recovered(issues.closed[0], 25, 253);
});

test('a newer concluded observation supersedes a stale success, a stale failure, and an earlier attempt', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(30, [[gh.job(30, 301, 'public', 'success'), gh.job(30, 302, 'isolated-backend', 'failure')]]);
  gh.addRun(31, [[gh.job(31, 311, 'public', 'failure')]], 'workflow_dispatch');
  gh.addRun(32, [[gh.job(32, 321, 'isolated-backend', 'success')]]);
  // A replayed run-30 writer must not record its public success over run 31's failure, nor its backend
  // failure over run 32's success.
  await observe(gh.github, issues, 30);
  assert.deepEqual(issues.writes, []);

  await observe(gh.github, issues, 31);
  assert.equal(issues.open.length, 1);

  // The newest actual observation supersedes whatever its own writer did: run 33's writer failed, so it
  // recorded nothing, and a replay of run 31 still must not record its older failure over run 33's pass.
  gh.addRun(33, [[gh.job(33, 331, 'public', 'success'), gh.job(33, 332, 'incidents', 'failure')]]);
  const before = issues.writes.length;
  await observe(gh.github, issues, 31);
  await observe(gh.github, issues, 30);
  assert.equal(issues.writes.length, before);
  failedIn(issues.open[0], 31, 1, 311);

  // Attempt 2 of run 40 re-ran public; a delayed attempt-1 writer must not act on the superseded result.
  gh.addRun(40, [[gh.job(40, 401, 'public', 'success')], [gh.job(40, 402, 'public', 'failure', 2)]]);
  await observe(gh.github, issues, 40, 1);
  assert.equal(issues.open.length, 1);
  failedIn(issues.open[0], 31, 1, 311);
});

test('newer results of other checks do not supersede a check that has no newer observation', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(34, [[gh.job(34, 341, 'public', 'failure')]]);
  // Run 35 concluded only other monitors and its writer failed; run 36 skipped public.
  gh.addRun(35, [[gh.job(35, 351, 'isolated-browser', 'success'), gh.job(35, 352, 'isolated-backend', 'failure'),
    gh.job(35, 353, 'incidents', 'failure')]]);
  gh.addRun(36, [[gh.job(36, 361, 'public', 'skipped')]], 'workflow_dispatch');
  await observe(gh.github, issues, 34);
  assert.equal(issues.open.length, 1);
  failedIn(issues.open[0], 34, 1, 341);
});

test('recovery is not suppressed by newer runs that skipped or cancelled the check, or concluded only other checks', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(49, [[gh.job(49, 491, 'public', 'failure')]]);
  const open = issues.seed(record('public', failure(49, 1, 491)));
  gh.addRun(50, [[gh.job(50, 501, 'public', 'success')]]);
  gh.addRun(51, [[gh.job(51, 511, 'public', 'cancelled'), gh.job(51, 512, 'isolated-browser', 'failure')]]);
  gh.addRun(52, [[gh.job(52, 521, 'public', 'skipped')]], 'workflow_dispatch');
  await observe(gh.github, issues, 50);
  assert.deepEqual(issues.closed, [open]);
  assert.equal(open.state_reason, 'completed');
  assert.ok(gh.queries.some(path => path.includes('event=schedule')));
  assert.ok(gh.queries.some(path => path.includes('event=workflow_dispatch')));
});

test('a monitor timeout is a failure', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(60, [[gh.job(60, 601, 'isolated-backend', 'timed_out')]]);
  await observe(gh.github, issues, 60);
  assert.equal(issues.open.length, 1);
  assert.equal(issues.open[0].title, 'Site check failed: Synthetic services and workers');
});

test('unbounded history and non-monitor runs have no incident side effects', async () => {
  const gh = syntheticGitHub();
  gh.addRun(70, [[gh.job(70, 701, 'public', 'failure')]]);
  for (let id = 71; id <= 92; id++) gh.addRun(id, [[]]);
  await assert.rejects(observe(gh.github, untouchable, 70), /refusing to order this replay/);

  gh.addRun(100, [[gh.job(100, 1001, 'public', 'failure')]], 'pull_request');
  await observe(gh.github, untouchable, 100);

  const undated = syntheticGitHub();
  undated.addRun(121, [[undated.job(121, 1211, 'public', 'failure')]], 'schedule', null);
  await assert.rejects(observe(undated.github, untouchable, 121), /no valid creation time/);

  // A run dated in the future could hide newer results; an old run can still be replayed.
  await assert.rejects(observe(gh.github, untouchable, 70, 1, undefined, { now: Date.parse(at(0)) - 10 * 60_000 }), /no valid creation time/);
  const old = syntheticGitHub();
  old.addRun(122, [[old.job(122, 1221, 'public', 'failure')]]);
  const issues = syntheticIssues();
  await observe(old.github, issues, 122, 1, undefined, { now: Date.parse(at(0)) + 29 * 24 * 60 * 60_000 });
  assert.equal(issues.open.length, 1);
});

test('incomplete or inconsistent GitHub job pages fail before any issue is read', async () => {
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
    await assert.rejects(observe(github, untouchable, 110), error, name);
  }

  // A total that changes between pages: page 1 is full, page 2 reports a different total.
  const gh = syntheticGitHub();
  const many = Array.from({ length: 101 }, (_, index) => gh.job(111, 1200 + index, `other-${index}`, 'success'));
  gh.addRun(111, [[gh.job(111, 1111, 'public', 'failure'), ...many]]);
  const github = async path => {
    const body = await gh.github(path);
    return path.endsWith('page=2') ? { ...body, total_count: body.total_count + 5 } : body;
  };
  await assert.rejects(observe(github, untouchable, 111), /changed while it was read/);
});

test('invalid or overfull issue pages fail before any write', async () => {
  const gh = syntheticGitHub();
  gh.addRun(115, [[gh.job(115, 1151, 'public', 'failure')]]);
  const reading = page => ({ github: async (path, options) => options ? assert.fail('must not write') : page });
  for (const [page, error] of [
    [{ message: 'unexpected' }, /Invalid GitHub issue page/],
    [[{ user: bot, body: '' }], /Invalid GitHub issue/],
    [Array.from({ length: 100 }, (_, index) => ({ number: index + 1, user: bot, body: '' })), /Too many incident issues/],
  ]) await assert.rejects(observe(gh.github, reading(page), 115), error);
});

test('issues written by other people are never treated as incident records', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  const stranger = { login: 'someone', type: 'User' };
  const copy = record('public', failure(139, 1, 1391));
  issues.seed(copy, { user: stranger });
  issues.seed(copy, { user: { login: 'github-actions[bot]', type: 'User' } });
  issues.seed(copy, { pull_request: {} });
  gh.addRun(140, [[gh.job(140, 1401, 'public', 'failure')]]);
  await observe(gh.github, issues, 140);
  const incident = issues.open.at(-1);
  assert.match(incident.body, /This repository is public: never add student, family, payment or login details here\./);
  failedIn(incident, 140, 1, 1401);
  assert.deepEqual(incident.labels, ['reliability-incident']);

  // Editing the issue on github.com stores Windows line endings.
  incident.body = incident.body.replaceAll('\n', '\r\n');
  gh.addRun(141, [[gh.job(141, 1411, 'public', 'success')]]);
  await observe(gh.github, issues, 141);
  assert.deepEqual(issues.closed, [incident]);
  recovered(incident, 141, 1411);
  assert.equal(issues.open.length, 3, 'other issues are left alone');
  assert.deepEqual(issues.writes, ['create', 'close']);
});

test('an incident is assigned only when an assignee is configured', async () => {
  const gh = syntheticGitHub();
  gh.addRun(125, [[gh.job(125, 1251, 'public', 'failure')]]);
  for (const [assignee, expected] of [['owner', ['owner']], ['', undefined]]) {
    const issues = syntheticIssues();
    await observe(gh.github, issues, 125, 1, undefined, { assignee });
    assert.deepEqual(issues.open[0].assignees, expected);
  }
});

test('a rerun does not reopen a closed incident, but a newer failure opens a fresh one', async () => {
  const gh = syntheticGitHub();
  const failed = gh.job(130, 1301, 'public', 'failure');
  gh.addRun(130, [[failed]]);
  const issues = syntheticIssues(new Map([[0, 'lost']]));
  const notify = async () => assert.fail('must not wake for a closed incident');
  await assert.rejects(observe(gh.github, issues, 130, 1, notify), /response lost/);
  // Someone closes the incident by hand before the writer is re-run.
  issues.close(issues.open[0]);
  gh.addRun(130, [[failed], [gh.job(130, 1309, 'incidents', 'success', 2)]]);
  await observe(gh.github, issues, 130, 2, notify);
  assert.deepEqual(issues.writes, ['create']);

  gh.addRun(131, [[gh.job(131, 1311, 'public', 'failure')]]);
  await observe(gh.github, issues, 131);
  assert.equal(issues.open.length, 1);
  failedIn(issues.open[0], 131, 1, 1311);
});

test('an incident reopened while a rerun reads is still found', async () => {
  const gh = syntheticGitHub();
  const failed = gh.job(132, 1321, 'public', 'failure');
  gh.addRun(132, [[failed]]);
  const issues = syntheticIssues(new Map([[0, 'lost']]));
  await assert.rejects(observe(gh.github, issues, 132), /response lost/);
  const [incident] = issues.open;
  issues.close(incident);
  // Reopened after the rerun read the open issues and before its next read.
  issues.beforeRead = state => { if (state === 'all') issues.reopen(incident); };
  gh.addRun(132, [[failed], [gh.job(132, 1329, 'incidents', 'success', 2)]]);
  await observe(gh.github, issues, 132, 2);
  assert.deepEqual(issues.writes, ['create']);
});

test('an older incident reopened while a newer failure is read is updated, not duplicated', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  const incident = issues.seed(record('public', failure(10, 1, 101)));
  issues.close(incident);
  issues.beforeRead = state => { if (state === 'all') issues.reopen(incident); };
  gh.addRun(11, [[gh.job(11, 111, 'public', 'failure')]]);
  await observe(gh.github, issues, 11);
  assert.deepEqual(issues.writes, ['update']);
  assert.equal(incident.body, record('public', failure(11, 1, 111)));
});

test('a replayed failure stays closed when the incident records a newer run that was deleted', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  issues.close(issues.seed(record('public', failure(11, 1, 111))));
  gh.addRun(10, [[gh.job(10, 101, 'public', 'failure')]]);
  await observe(gh.github, issues, 10);
  assert.deepEqual(issues.writes, []);
  gh.addRun(12, [[gh.job(12, 121, 'public', 'failure')]]);
  await observe(gh.github, issues, 12);
  assert.deepEqual(issues.writes, ['create']);
});

test('a new failure replaces the recorded failure, not a note that looks like one', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  const note = '\nLatest failure: I reproduced this locally';
  const incident = issues.seed(record('public', note + failure(10, 1, 101)));
  gh.addRun(11, [[gh.job(11, 111, 'public', 'failure')]]);
  await observe(gh.github, issues, 11);
  assert.equal(incident.body, record('public', note + failure(11, 1, 111)));
});

test('an incident whose recorded Actions run was deleted can still be updated and closed', async () => {
  for (const [conclusion, writes] of [['failure', ['update']], ['success', ['close']]]) {
    const gh = syntheticGitHub();
    const issues = syntheticIssues();
    const incident = issues.seed(record('public', `${failure(5, 1, 51)}\nNotes added by hand.`));
    gh.addRun(6, [[gh.job(6, 61, 'public', conclusion)]]);
    await observe(gh.github, issues, 6);
    assert.deepEqual(issues.writes, writes);
    if (conclusion === 'failure') assert.equal(incident.body, record('public', `${failure(6, 1, 61)}\nNotes added by hand.`));
    else recovered(incident, 6, 61);
  }
});

test('a full list of closed incidents stops a create instead of risking a duplicate', async () => {
  const gh = syntheticGitHub();
  const issues = syntheticIssues();
  gh.addRun(135, [[gh.job(135, 1351, 'public', 'failure')]]);
  for (let index = 0; index < 100; index++) issues.close(issues.seed(record('isolated-browser', failure(1, 1, 11))));
  await assert.rejects(observe(gh.github, issues, 135), /Too many incident issues/);
  assert.deepEqual(issues.writes, []);
  // Issues last updated before the run cannot record its failure and are not read.
  for (const issue of issues.closed) issue.updated_at = at(-60);
  await observe(gh.github, issues, 135);
  assert.deepEqual(issues.writes, ['create']);
});

test('the GitHub client sends the method, body and token of each write', async () => {
  const sent = [];
  const github = githubClient('synthetic-token', async (url, request) => {
    sent.push([request.method, url, request.body && JSON.parse(request.body)]);
    assert.equal(request.headers.Authorization, 'Bearer synthetic-token');
    assert.equal(request.redirect, 'error');
    return Response.json({ number: 7 });
  });
  const issues = githubIssues(github, repository);
  await issues.create({ title: 't', body: 'b' });
  await issues.update(7, { body: 'c', state: 'closed' });
  await github('/read');
  assert.deepEqual(sent, [
    ['POST', `https://api.github.com/repos/${repository}/issues`, { title: 't', body: 'b', labels: ['reliability-incident'] }],
    ['PATCH', `https://api.github.com/repos/${repository}/issues/7`, { body: 'c', state: 'closed' }],
    ['GET', 'https://api.github.com/read', undefined],
  ]);
  const failing = githubClient('synthetic-token', async () => new Response('private detail', { status: 403 }));
  await assert.rejects(failing('/x', { method: 'PATCH', body: {} }), { message: 'GitHub PATCH returned HTTP 403' });
  assert.throws(() => githubClient(''), /Missing GitHub token/);
});

test('the workflow runs the writer on every monitored main run and lets it write issues', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/reliability.yml', import.meta.url), 'utf8');
  const job = workflow.slice(workflow.indexOf('\n  incidents:\n'));
  assert.equal(job.match(/^    if: (.*)$/m)[1], "always() && !cancelled() && (github.event_name == 'workflow_dispatch' || " +
    "(github.event_name == 'schedule' && vars.RELIABILITY_SCHEDULE_ACTIVE == 'true')) && " +
    "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
  assert.equal(job.match(/^    permissions:\n((?:      .*\n)+)/m)[1], '      actions: read\n      contents: read\n      issues: write\n');
  assert.doesNotMatch(job, /^    environment:/m);
  assert.match(job, /^          RELIABILITY_GITHUB_TOKEN: \$\{\{ github\.token \}\}$/m);
  assert.match(job, /^          RELIABILITY_INCIDENT_ASSIGNEE: \$\{\{ vars\.RELIABILITY_INCIDENT_ASSIGNEE \}\}$/m);
});

// Every issue write in a failure, a newer failure and a recovery is made ambiguous in turn: GitHub commits
// it and the response is lost, or GitHub answers 503 before running it. The writer then fails and is re-run
// as a writer-only attempt. In every case the end state matches an uninterrupted sequence: one issue, one
// Lead wake receipt, one close.
test('lockstep: an ambiguous write at any position and its writer-only rerun produce no duplicates', async () => {
  const sequence = async faults => {
    const gh = syntheticGitHub();
    const issues = syntheticIssues(faults);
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
        await observe(gh.github, issues, run, 1, notify);
      } catch (error) {
        // A lost receipt write surfaces as an incomplete notification.
        assert.match(error.message, /response lost|HTTP 503|notifications did not complete/);
        failures++;
        // Only the incident writer is re-run; attempt 2 lists just the writer.
        gh.addRun(run, [[monitorJob], [gh.job(run, run * 10 + 9, 'incidents', 'success', 2)]]);
        await observe(gh.github, issues, run, 2, notify);
      }
    }
    return { issues, deliveries, failures };
  };

  const clean = await sequence(new Map());
  const writeCount = clean.issues.writes.length;
  assert.deepEqual(clean.issues.writes, ['create', 'update', 'update', 'close']);
  const summary = ({ issues, deliveries }) => ({
    open: issues.open.length,
    closed: issues.closed.map(issue => ({ number: issue.number, body: issue.body })),
    deliveries: deliveries.size,
  });
  const expected = summary(clean);
  recovered(expected.closed[0], 202, 2021);
  assert.equal(expected.deliveries, 1);
  failedIn(expected.closed[0], 201, 1, 2011);
  assert.match(expected.closed[0].body, /\nLead notification admitted\.\n/);

  for (let position = 0; position < writeCount; position++) {
    for (const mode of ['lost', 'unavailable']) {
      const result = await sequence(new Map([[position, mode]]));
      assert.equal(result.failures, 1, `${mode} at ${position}`);
      assert.deepEqual(summary(result), expected, `${mode} at ${position}`);
    }
  }
});

test('Hermes delivery is off unless activated, signed, and requires durable canonical admission', async () => {
  assert.equal(hermesWebhook('https://lead.example.test/hook', 'synthetic-key', { send: () => assert.fail() }), undefined);
  assert.throws(() => hermesWebhook(undefined, undefined, { active: 'true' }), /requires a webhook URL/);
  const event = { event_type: 'reliability-failure', monitor: 'public', incident: `${repository}:public:1` };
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
  const issues = syntheticIssues();
  const notified = [];
  gh.addRun(80, [[gh.job(80, 801, 'public', 'failure'), gh.job(80, 802, 'isolated-backend', 'failure')]]);
  await assert.rejects(observe(gh.github, issues, 80, 1, async event => {
    notified.push(event.monitor);
    if (event.monitor === 'public') throw Error('Hermes did not durably admit the reliability event');
    return 'admitted-1';
  }), /notifications did not complete/);
  assert.equal(issues.open.length, 2);
  assert.deepEqual(notified, ['public', 'isolated-backend']);
  const [publicIssue, backendIssue] = issues.open;
  assert.doesNotMatch(publicIssue.body, /Lead notification admitted/);
  assert.match(backendIssue.body, /\nLead notification admitted\.$/);
});
