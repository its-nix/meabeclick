import { createHash, createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const monitors = new Map([
  ['public', 'Public booking and availability'],
  ['isolated-browser', 'Synthetic browser journeys'],
  ['isolated-backend', 'Synthetic services and workers'],
]);

// Monitor runs only count when they ran on the default branch from the schedule or a manual dispatch.
const monitorEvents = ['schedule', 'workflow_dispatch'];
const workflowFile = 'reliability.yml';
// Bounds: GitHub history read per run, attempts per run, newer runs inspected, issues read.
const maxAttempts = 10;
const maxJobPages = 5;
const jobPageSize = 100;
const maxNewerRuns = 20;
const issuePageSize = 100;

// This repository is public: anyone can open an issue. Only one that this workflow's own token wrote
// counts as an incident record. Outsiders also cannot set the label.
const incidentLabel = 'reliability-incident';
const writtenByWorkflow = item => item?.user?.login === 'github-actions[bot]' && item.user.type === 'Bot';

// The admission ID is internal to the receiver, so the public issue records only that it was admitted.
const leadReceipt = 'Lead notification admitted.';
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
  return [...observations]
    .filter(([monitor]) => !superseded.has(monitor))
    .map(([monitor, observation]) => ({ monitor, runNumber: run.run_number, ...observation }));
}

async function recordedRunNumber(github, repository, failureRunId) {
  const run = await github(`/repos/${repository}/actions/runs/${failureRunId}`);
  if (String(run?.id) !== failureRunId || !isId(run.run_number) || !monitorEvents.includes(run.event) ||
      !String(run.path ?? '').split('@')[0].endsWith(`/${workflowFile}`)) {
    throw Error('GitHub returned invalid recorded failure evidence');
  }
  return run.run_number;
}

// Reads and writes incident issues. GitHub has no idempotency key for a create, so the writer looks for the
// incident before it creates one. The workflow's concurrency group runs one writer at a time, so a rerun
// after a lost response finds what the first try wrote. Updates set a whole state and can be repeated.
export function githubIssues(github, repository) {
  const root = `/repos/${repository}/issues`;
  const list = async state => {
    const query = new URLSearchParams({ state, labels: incidentLabel, per_page: String(issuePageSize) });
    const page = await github(`${root}?${query}`);
    if (!Array.isArray(page)) throw Error('Invalid GitHub issue page');
    const issues = page.filter(issue => writtenByWorkflow(issue) && !issue.pull_request);
    if (issues.some(issue => !isId(issue.number))) throw Error('Invalid GitHub issue');
    return { full: page.length === issuePageSize, issues: issues.map(({ number, body }) => ({ number, body: body ?? '' })) };
  };
  return {
    async open() {
      const { full, issues } = await list('open');
      if (full) throw Error('Too many open incident issues to read in one page');
      return issues;
    },
    // Newest first. A rerun only needs the incident its own first try created.
    recentlyClosed: async () => (await list('closed')).issues,
    async create(issue) {
      const created = await github(root, { method: 'POST', body: { ...issue, labels: [incidentLabel] } });
      if (!isId(created?.number)) throw Error('GitHub returned no identity for the created incident');
      // Without its label the incident would never be found again.
      if (!created.labels?.some(label => label?.name === incidentLabel)) {
        await github(`${root}/${created.number}/labels`, { method: 'POST', body: { labels: [incidentLabel] } });
      }
      return { number: created.number, body: issue.body };
    },
    update: (number, changes) => github(`${root}/${number}`, { method: 'PATCH', body: changes }),
  };
}

const latestFailure = issue => issue?.body.match(/^Latest failure: (\d+)\/(\d+)\r?$/m);
const incidentBody = ({ key, title, runId, attempt, url }) => `<!-- ${key} -->
The scheduled site check **${title}** is failing.

Opened by ${url}
Latest failure: ${runId}/${attempt}
Latest evidence: ${url}

Open the latest evidence to see which step failed. This issue is updated on each new failure and closes itself when the same check passes.

This repository is public: never add student, family, payment or login details here.`;

export async function reconcileIncidents({ repository, runId, attempt, assignee, issues, github, notify, now }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^\d+$/.test(runId) || !/^\d+$/.test(attempt) ||
      Number(attempt) < 1 || Number(attempt) > maxAttempts) {
    throw Error('Incident evidence requires a GitHub Actions repository, run ID and attempt');
  }
  // Establish the complete shared run history before reading or writing any issue. Resolve each monitor's
  // saved failure before the first mutation so a corrupt incident blocks writes for its own monitor.
  const observations = await collectObservations({ github, repository, runId, attempt, now });
  if (!observations.length) return;

  const open = await issues.open();
  const recordsMonitor = (issue, key) => issue.body.split(/\r?\n/)[0] === `<!-- ${key} -->`;
  const matched = await Promise.allSettled(observations.map(async observation => {
    const key = `monitor:${repository}:${observation.monitor}`;
    const matches = open.filter(issue => recordsMonitor(issue, key));
    if (matches.length > 1) throw Error(`Duplicate incident issues for ${key}`);
    const [issue] = matches;
    const latest = latestFailure(issue);
    if (issue && !latest) throw Error(`Missing latest failure in incident ${key}`);
    const latestRunNumber = !latest || latest[1] === runId
      ? observation.runNumber
      : await recordedRunNumber(github, repository, latest[1]);
    return { observation, key, issue, latest, latestRunNumber };
  }));
  const pendingNotifications = [];
  const failures = [];
  const reconcile = async ({ key, latest, latestRunNumber, observation, issue }) => {
    const { monitor: id, outcome, attempt: jobAttempt, url, runNumber } = observation;
    const title = monitors.get(id);
    const sameFailure = latest?.[1] === runId && latest?.[2] === String(jobAttempt);
    if (issue && (latestRunNumber > runNumber ||
        (latest[1] === runId && Number(latest[2]) > jobAttempt))) return;
    if (outcome === 'failure' && !issue) {
      // A first try may have created this incident, lost the response, and had it closed by hand since.
      if ((await issues.recentlyClosed()).some(closed => recordsMonitor(closed, key) &&
          latestFailure(closed)?.[1] === runId && latestFailure(closed)[2] === String(jobAttempt))) return;
      issue = await issues.create({
        title: `Site check failing: ${title}`,
        body: incidentBody({ key, title, runId, attempt: jobAttempt, url }),
        ...(assignee ? { assignees: [assignee] } : {}),
      });
    } else if (outcome === 'failure' && !sameFailure) {
      const body = issue.body
        .replace(/^Latest failure: .*$/m, `Latest failure: ${runId}/${jobAttempt}`)
        .replace(/^Latest evidence: .*$/m, `Latest evidence: ${url}`);
      await issues.update(issue.number, { body });
      issue = { ...issue, body };
    } else if (outcome === 'success' && issue && !sameFailure) {
      await issues.update(issue.number, {
        body: `${issue.body}\n\nThe same check passed in ${url}`, state: 'closed', state_reason: 'completed',
      });
    }
    if (notify && outcome === 'failure' && !issue.body.split(/\r?\n/).includes(leadReceipt)) {
      pendingNotifications.push({ id, issue, url });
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
  const notifications = await Promise.allSettled(pendingNotifications.map(async ({ id, issue, url }) => {
    const identity = `${repository}:${id}:${issue.number}`;
    await notify({
      event_type: 'reliability-failure', repository, monitor: id,
      incident: identity, incident_id: String(issue.number), run_url: url,
    }, deliveryId(`${identity}:notify`));
    await issues.update(issue.number, { body: `${issue.body}\n${leadReceipt}` });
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
  if (!token) throw Error('Missing GitHub token');
  return async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw Error(`GitHub ${method} returned HTTP ${response.status}`);
    return response.json();
  };
}

async function main() {
  const github = githubClient(process.env.RELIABILITY_GITHUB_TOKEN);
  const repository = process.env.GITHUB_REPOSITORY;
  await reconcileIncidents({
    repository,
    runId: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    assignee: process.env.RELIABILITY_INCIDENT_ASSIGNEE,
    github,
    issues: githubIssues(github, repository),
    notify: hermesWebhook(process.env.RELIABILITY_HERMES_URL, process.env.RELIABILITY_HERMES_SECRET, {
      active: process.env.RELIABILITY_HERMES_ACTIVE,
    }),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
