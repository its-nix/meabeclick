import { createHash, createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const monitors = new Map([
  ['public', { title: 'Public booking and availability', priority: 4 }],
  ['isolated-browser', { title: 'Synthetic browser journeys', priority: 3 }],
  ['isolated-backend', { title: 'Synthetic services and workers', priority: 3 }],
]);

// Monitor runs only count when they ran on the default branch from the schedule or a manual dispatch.
const monitorEvents = ['schedule', 'workflow_dispatch'];
const workflowFile = 'reliability.yml';
// Bounds: GitHub history read per run, attempts per run, newer runs inspected, Todoist pages.
const maxAttempts = 10;
const maxJobPages = 5;
const jobPageSize = 100;
const maxNewerRuns = 20;
const maxTodoistPages = 20;
// Todoist remembers a successful Sync command UUID for at least 14 days and may forget it any time
// after that. Every write for a run happens after the run was created, so a writer only acts on runs
// created within this window; an older rerun could not rely on Todoist skipping a replayed command.
const replayWindowMs = 12 * 24 * 60 * 60 * 1000;

const leadReceipt = 'Lead notification admitted';
function deliveryId(value) {
  const hex = createHash('sha256').update(value).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const isId = value => Number.isSafeInteger(value) && value > 0;
const conclusionOutcome = conclusion => ({ success: 'success', failure: 'failure', timed_out: 'failure' })[conclusion];

// Reads every page of a job listing. A listing that ends early, overshoots its total, changes its total
// or repeats a job is incomplete evidence, so it fails closed instead of returning a partial history.
async function listJobs(github, path, runId) {
  const jobs = [];
  const ids = new Set();
  let total;
  for (let page = 1; ; page++) {
    if (page > maxJobPages) throw Error(`GitHub job history exceeds ${maxJobPages} pages`);
    const separator = path.includes('?') ? '&' : '?';
    const body = await github(`${path}${separator}per_page=${jobPageSize}&page=${page}`);
    if (!Array.isArray(body?.jobs) || !Number.isSafeInteger(body.total_count) || body.total_count < 0) {
      throw Error('Invalid GitHub job page');
    }
    total ??= body.total_count;
    if (body.total_count !== total) throw Error('GitHub job history changed while it was read');
    for (const job of body.jobs) {
      if (!isId(job?.id) || typeof job.name !== 'string' || String(job.run_id) !== runId ||
          (job.run_attempt !== undefined && !isId(job.run_attempt))) {
        throw Error('Invalid GitHub job evidence');
      }
      if (ids.has(job.id)) throw Error('GitHub listed the same job twice');
      ids.add(job.id);
    }
    jobs.push(...body.jobs);
    if (jobs.length > total) throw Error('GitHub listed more jobs than its reported total');
    if (jobs.length === total) return jobs;
    if (body.jobs.length < jobPageSize) throw Error('GitHub job history ended before its reported total');
  }
}

const sameExecution = (a, b) => a.name === b.name && a.conclusion === b.conclusion && a.runner_id === b.runner_id &&
  a.started_at === b.started_at && a.completed_at === b.completed_at;

// Reads attempts 1..`attempts` of one run and resolves every monitor job to the execution that produced
// it. When only some jobs are re-run, GitHub lists each reused job on the new attempt page as a copy
// with a new job ID and the new run_attempt, but with the original runner and start/completion times
// (so it "started" before the copy was created). A copy resolves to the earlier job it repeats, keeping
// that job's ID, link and attempt; a copy that matches no earlier job is rejected. Returns, per attempt,
// a map of monitor name to { job, attempt } for the monitors that attempt lists.
async function runHistory(github, repository, runId, attempts) {
  const executions = [];
  const byId = new Map();
  const history = [];
  for (let a = 1; a <= attempts; a++) {
    const jobs = await listJobs(github, `/repos/${repository}/actions/runs/${runId}/attempts/${a}/jobs`, runId);
    const listed = new Map();
    for (const job of jobs) {
      if (job.run_attempt !== undefined && job.run_attempt > a) throw Error('GitHub listed a job before its attempt');
      if (!monitors.has(job.name)) continue;
      if (listed.has(job.name)) throw Error(`Duplicate ${job.name} jobs in one attempt`);
      let execution = byId.get(job.id) ?? executions.find(earlier => sameExecution(earlier.job, job));
      if (!execution) {
        const reused = Date.parse(job.started_at) < Date.parse(job.created_at);
        if (reused || (job.run_attempt !== undefined && job.run_attempt !== a)) {
          throw Error(`Cannot attribute reused ${job.name} job ${job.id} to the attempt that executed it`);
        }
        execution = { job, attempt: a };
        executions.push(execution);
      }
      byId.set(job.id, execution);
      listed.set(job.name, execution);
    }
    history.push(listed);
  }
  return history;
}

// Each monitor's state as of `attempt` is its execution in the highest attempt <= `attempt` that lists
// it, whether GitHub repeats reused jobs on later attempt pages or omits them.
function attemptObservations(history, repository, runId, attempt) {
  const current = new Map();
  for (const listed of history.slice(0, attempt)) for (const [name, execution] of listed) current.set(name, execution);
  const observations = new Map();
  for (const [name, { job, attempt: executed }] of current) {
    if (job.status !== 'completed') continue;
    const outcome = conclusionOutcome(job.conclusion);
    if (!outcome) continue;
    const url = `https://github.com/${repository}/actions/runs/${runId}/job/${job.id}`;
    if (typeof job.html_url !== 'string' || !job.html_url.startsWith(url)) throw Error('GitHub job link does not match its run');
    observations.set(name, { outcome, jobId: String(job.id), attempt: executed, url });
  }
  return observations;
}

// Monitors that have a concluded success/failure execution in a later attempt of this run, or in any
// newer schedule/dispatch run on the same branch. The newest actual observation of a monitor supersedes
// this one whatever happened to that run's own incident writer (failed, skipped, still pending or not yet
// run): that writer, its rerun, or the next scheduled run records it, and an older replay must never
// overwrite it. Skipped, cancelled and missing jobs of the monitor, and results of other monitors, are
// not observations and supersede nothing.
async function supersededMonitors(github, repository, run, history, observations) {
  const superseded = new Set();
  const concluded = job => monitors.has(job.name) && job.status === 'completed' && conclusionOutcome(job.conclusion);
  for (const listed of history) {
    for (const [name, { job, attempt }] of listed) {
      const own = observations.get(name);
      if (own && attempt > own.attempt && concluded(job)) superseded.add(name);
    }
  }

  const newerRuns = [];
  const created = Date.parse(run.created_at);
  for (const event of monitorEvents) {
    const limit = maxNewerRuns + 1;
    const query = new URLSearchParams({
      branch: run.head_branch, event, created: `>=${run.created_at}`, per_page: String(limit),
    });
    const body = await github(`/repos/${repository}/actions/workflows/${workflowFile}/runs?${query}`);
    if (!Number.isSafeInteger(body?.total_count) || body.total_count < 0 || !Array.isArray(body.workflow_runs)) {
      throw Error('Incomplete GitHub workflow history');
    }
    if (body.total_count > limit) throw Error(`More than ${maxNewerRuns} newer ${event} runs; refusing to order this replay`);
    if (body.workflow_runs.length !== body.total_count) throw Error('Incomplete GitHub workflow history');
    const runs = body.workflow_runs;
    const numbers = new Set();
    for (const other of runs) {
      if (!isId(other?.id) || !isId(other.run_number) || other.event !== event || other.head_branch !== run.head_branch ||
          !(Date.parse(other.created_at) >= created) || (other.run_number === run.run_number && other.id !== run.id)) {
        throw Error('GitHub returned workflow history outside the requested filter');
      }
      if (numbers.has(other.run_number)) throw Error('GitHub workflow history contains duplicate runs');
      numbers.add(other.run_number);
    }
    newerRuns.push(...runs.filter(other => other.run_number > run.run_number));
  }
  if (newerRuns.length > maxNewerRuns) throw Error(`More than ${maxNewerRuns} newer runs; refusing to order this replay`);
  for (const other of newerRuns) {
    const otherId = String(other.id);
    for (const job of await listJobs(github, `/repos/${repository}/actions/runs/${otherId}/jobs?filter=all`, otherId)) {
      if (concluded(job)) superseded.add(job.name);
    }
  }
  return superseded;
}

export async function collectObservations({ github, repository, runId, attempt, now = Date.now() }) {
  const run = await github(`/repos/${repository}/actions/runs/${runId}`);
  if (String(run?.id) !== runId || !isId(run.run_attempt) || !isId(run.run_number) || run.run_attempt < Number(attempt) ||
      typeof run.head_branch !== 'string' || !run.head_branch ||
      !String(run.path ?? '').split('@')[0].endsWith(`/${workflowFile}`)) {
    throw Error('GitHub run evidence does not match this workflow run');
  }
  if (!monitorEvents.includes(run.event)) return [];
  if (run.run_attempt > maxAttempts) throw Error(`Run has more than ${maxAttempts} attempts`);
  const history = await runHistory(github, repository, runId, run.run_attempt);
  const observations = attemptObservations(history, repository, runId, Number(attempt));
  if (!observations.size) return [];
  const created = Date.parse(run.created_at);
  if (!Number.isFinite(created) || created > now + 5 * 60_000) throw Error('GitHub run has no valid creation time');
  const superseded = await supersededMonitors(github, repository, run, history, observations);
  const current = [...observations]
    .filter(([monitor]) => !superseded.has(monitor))
    .map(([monitor, observation]) => ({ monitor, runNumber: run.run_number, ...observation }));
  if (current.length && now - created > replayWindowMs) {
    throw Error('Run is older than the Todoist command replay window; refusing to write incidents');
  }
  return current;
}

async function recordedRunNumber(github, repository, failureRunId) {
  const run = await github(`/repos/${repository}/actions/runs/${failureRunId}`);
  if (String(run?.id) !== failureRunId || !isId(run.run_number) || !monitorEvents.includes(run.event) ||
      !String(run.path ?? '').split('@')[0].endsWith(`/${workflowFile}`)) {
    throw Error('GitHub returned invalid recorded failure evidence');
  }
  return run.run_number;
}

const taskId = value => typeof value === 'string' && /^[\w-]+$/.test(value);

async function todoistPages(request, resource, scope) {
  const results = [];
  let cursor = null;
  const seen = new Set();
  let pages = 0;
  do {
    if (++pages > maxTodoistPages) throw Error(`Todoist ${resource} exceeds the page bound`);
    const query = new URLSearchParams({ ...scope, limit: '200' });
    if (cursor) query.set('cursor', cursor);
    const page = await request(`/${resource}?${query}`);
    const next = page?.next_cursor;
    if (!Array.isArray(page?.results) || (next !== null && (typeof next !== 'string' || !next)) || seen.has(next)) {
      throw Error(`Invalid Todoist ${resource} page`);
    }
    results.push(...page.results);
    cursor = next;
    seen.add(cursor);
  } while (cursor);
  return results;
}

async function listTasks(request, project) {
  const tasks = await todoistPages(request, 'tasks', { project_id: project });
  for (const task of tasks) {
    if (!taskId(task?.id) || typeof task.description !== 'string') throw Error('Invalid Todoist task');
  }
  return tasks;
}

// Runs one Sync command and requires its own status to be "ok". Todoist skips a command whose UUID
// already succeeded and answers "ok" again (with the same temp ID mapping for a create), so a retry after
// a lost response, a 5xx without sync_status, or a writer rerun repeats the command without repeating
// its effect. Commands are sent one per request, in order, because a batch is not a transaction and
// later commands still run after an earlier one fails.
async function runCommand(sync, command) {
  const response = await sync([command]);
  const status = response?.sync_status?.[command.uuid];
  if (status === 'ok') return response;
  if (status && typeof status === 'object') {
    const tag = /^[A-Z_]{1,64}$/.test(status.error_tag) ? status.error_tag : 'UNKNOWN';
    throw Error(`Todoist rejected ${command.type} (${tag}, HTTP ${Number(status.http_code) || 'unknown'})`);
  }
  throw Error(`Todoist returned no status for ${command.type}`);
}

export async function reconcileIncidents({
  repository, runId, attempt, project, assignee, request, sync, github, notify, now,
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^\d+$/.test(runId) || !/^\d+$/.test(attempt) ||
      Number(attempt) < 1 || Number(attempt) > maxAttempts) {
    throw Error('Incident evidence requires a GitHub Actions repository, run ID and attempt');
  }
  if (!project) throw Error('An incident project is required');
  // Establish the complete shared GitHub history before any Todoist access. Resolve each monitor's
  // saved failure before the first mutation so a corrupt incident blocks writes for its own monitor.
  const observations = await collectObservations({ github, repository, runId, attempt, now });
  if (!observations.length) return;

  const tasks = await listTasks(request, project);
  const incidentTasks = (list, key) => {
    const matches = list.filter(task => task.description.split('\n')[0] === key);
    if (matches.length > 1) throw Error(`Duplicate incident tasks for ${key}`);
    return matches[0];
  };

  const matched = await Promise.allSettled(observations.map(async observation => {
    const key = `monitor:${repository}:${observation.monitor}`;
    const task = incidentTasks(tasks, key);
    const latest = task?.description.match(/\nLatest failure: (\d+)\/(\d+)(?:\n|$)/);
    if (task && !latest) throw Error(`Missing latest failure in incident ${key}`);
    const latestRunNumber = !latest || latest[1] === runId
      ? observation.runNumber
      : await recordedRunNumber(github, repository, latest[1]);
    return { observation, key, task, latest, latestRunNumber };
  }));
  const pendingNotifications = [];
  const failures = [];
  const reconcile = async match => {
    const { key, latest, latestRunNumber, observation } = match;
    const { monitor: id, outcome, jobId, attempt: jobAttempt, url, runNumber } = observation;
    let { task } = match;
    const config = monitors.get(id);
    // Failure writes use the executing job and operation. Recovery and Lead receipt IDs use the
    // incident evidence they record, which can remain stable when a later workflow run takes over.
    const requestId = operation => deliveryId(`${key}:job:${jobId}:${operation}`);
    const sameFailure = latest?.[1] === runId && latest?.[2] === String(jobAttempt);
    if (task && (latestRunNumber > runNumber ||
        (latest[1] === runId && Number(latest[2]) > jobAttempt))) return;
    if (outcome === 'failure' && !task) {
      const tempId = requestId('create-temp-id');
      const result = await runCommand(sync, {
        type: 'item_add', uuid: requestId('create'), temp_id: tempId,
        args: {
          content: `Reliability incident · ${config.title}`,
          description: `${key}\nOpened by ${url}\nLatest failure: ${runId}/${jobAttempt}\nLatest evidence: ${url}\nUse the failed job logs and synthetic evidence to investigate. Record the fix PR and independent verification before deployment.`,
          project_id: project,
          ...(assignee ? { responsible_uid: assignee } : {}),
          priority: config.priority,
        },
      });
      const created = result.temp_id_mapping?.[tempId];
      if (!taskId(created)) throw Error('Todoist returned no identity for the created incident');
      // Read the incident back: a replayed create answers with the original task's ID even if that task
      // has since been closed, so only an open task carrying this key may be used for receipts or wakes.
      task = incidentTasks(await listTasks(request, project), key);
      if (task?.id !== created) throw Error('The created incident is not the open incident for this check');
    } else if (outcome === 'failure' && !sameFailure) {
      const description = task.description
        .replace(/\nLatest failure: [^\n]+/, `\nLatest failure: ${runId}/${jobAttempt}`)
        .replace(/\nLatest evidence: [^\n]+/, `\nLatest evidence: ${url}`);
      await runCommand(sync, { type: 'item_update', uuid: requestId('update'), args: { id: task.id, description } });
      task = { ...task, description };
    } else if (outcome === 'success' && task && !sameFailure) {
      const failure = `${latest[1]}/${latest[2]}`;
      const marker = `Recovery for failure ${failure}.`;
      const notePrefix = `The same monitored job passed in https://github.com/${repository}/actions/runs/`;
      const recoveryId = operation => deliveryId(`${key}:task:${task.id}:failure:${failure}:${operation}`);
      const notes = await todoistPages(request, 'comments', { task_id: task.id });
      // A prior success may have written this note and lost the response. The saved marker survives
      // the provider's UUID retention window, and the same UUID covers concurrent or lagging reads.
      if (!notes.some(note => typeof note?.content === 'string' && note.content.startsWith(notePrefix) &&
          note.content.endsWith(`\n${marker}`))) {
        await runCommand(sync, {
          type: 'note_add', uuid: recoveryId('comment'),
          args: { item_id: task.id, content: `The same monitored job passed in ${url}.\n${marker}` },
        });
      }
      await runCommand(sync, { type: 'item_close', uuid: recoveryId('close'), args: { id: task.id } });
    }
    if (notify && outcome === 'failure') {
      if (!taskId(task?.id) || typeof task.description !== 'string') {
        throw Error('Todoist returned no incident task identity');
      }
      if (!task.description.split('\n').some(line => /^Lead notification admitted: [\w.:-]{1,128}$/.test(line))) {
        pendingNotifications.push({ id, task, url });
      }
    }
  };
  for (const [index, match] of matched.entries()) {
    try {
      if (match.status === 'rejected') throw match.reason;
      await reconcile(match.value);
    } catch (error) {
      failures.push(`${observations[index].monitor}: ${error.message}`);
    }
  }
  const notifications = await Promise.allSettled(pendingNotifications.map(async ({ id, task, url }) => {
    const identity = `${repository}:${id}:${task.id}`;
    const admission = await notify({
      event_type: 'reliability-failure', repository, monitor: id,
      incident: identity, incident_id: task.id, run_url: url,
    }, deliveryId(`${identity}:notify`));
    // The receipt's arguments depend on the admission, so the admission is part of its UUID: Todoist
    // compares only the UUID and would silently skip a different receipt sent under a reused one.
    await runCommand(sync, {
      type: 'item_update', uuid: deliveryId(`${identity}:receipt:${admission}`),
      args: { id: task.id, description: `${task.description}\n${leadReceipt}: ${admission}` },
    });
  }));
  if (notifications.some(result => result.status === 'rejected')) {
    failures.push('One or more Hermes incident notifications did not complete');
  }
  if (failures.length) throw Error(`Incident reconciliation incomplete\n${failures.join('\n')}`);
}

// Delivery stays off unless explicitly activated. An activated receiver must durably admit the wake
// against the canonical incident: it echoes the delivery ID and incident identity and returns a durable
// admission ID. Hermes' native webhook only acknowledges with in-memory deduplication, so it is rejected.
export function hermesWebhook(endpoint, secret, { active, send = fetch } = {}) {
  if (active !== 'true') return undefined;
  if (!endpoint || !secret) throw Error('Active Hermes delivery requires a webhook URL and signing secret');
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw Error('A protected HTTPS Hermes webhook and signing secret are required');
  }
  return async (event, deliveryId) => {
    const body = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    const response = await send(url, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'X-Request-ID': deliveryId,
        'X-Webhook-Timestamp': timestamp,
        'X-Webhook-Signature-V2': signature,
      },
    });
    if (!response.ok) throw Error(`Hermes notification returned HTTP ${response.status}`);
    const result = await response.json();
    const admission = result?.admission;
    if (!['accepted', 'duplicate'].includes(result?.status) || admission?.durable !== true ||
        admission.delivery_id !== deliveryId || admission.incident !== event.incident ||
        typeof admission.id !== 'string' || !/^[\w.:-]{1,128}$/.test(admission.id)) {
      throw Error('Hermes did not durably admit the reliability event for this incident');
    }
    return admission.id;
  };
}

function githubClient(token) {
  if (!token) throw Error('Missing GitHub workflow history configuration');
  return async path => {
    const response = await fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw Error(`GitHub run evidence returned HTTP ${response.status}`);
    return response.json();
  };
}

async function main() {
  const token = process.env.RELIABILITY_TODOIST_TOKEN;
  if (!token) throw Error('Missing reliability Todoist token');
  // Reads use REST. Writes use Sync commands, whose UUIDs Todoist deduplicates; REST ignores
  // X-Request-Id, so a REST write cannot be retried safely.
  const request = async path => {
    const response = await fetch(`https://api.todoist.com/api/v1${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw Error(`Todoist incident read returned HTTP ${response.status}`);
    return response.json();
  };
  const sync = async commands => {
    const response = await fetch('https://api.todoist.com/api/v1/sync', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ commands: JSON.stringify(commands) }),
    });
    if (!response.ok) throw Error(`Todoist incident sync returned HTTP ${response.status}`);
    return response.json();
  };

  await reconcileIncidents({
    repository: process.env.GITHUB_REPOSITORY,
    runId: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    project: process.env.RELIABILITY_TODOIST_PROJECT,
    assignee: process.env.RELIABILITY_TODOIST_ASSIGNEE,
    github: githubClient(process.env.RELIABILITY_GITHUB_TOKEN),
    request,
    sync,
    notify: hermesWebhook(process.env.RELIABILITY_HERMES_URL, process.env.RELIABILITY_HERMES_SECRET, {
      active: process.env.RELIABILITY_HERMES_ACTIVE,
    }),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
