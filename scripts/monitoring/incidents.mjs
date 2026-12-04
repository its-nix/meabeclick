import { createHash, createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const monitors = new Map([
  ['public', { title: 'Public booking and availability', priority: 4 }],
  ['isolated-browser', { title: 'Synthetic browser journeys', priority: 3 }],
  ['isolated-backend', { title: 'Synthetic services and workers', priority: 3 }],
]);

const leadReceipt = 'Lead notification admitted';
function deliveryId(value) {
  const hex = createHash('sha256').update(value).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function reconcileIncidents({
  repository, runId, attempt, results, project, assignee, request, notify, runNumber, latestCompletedRun,
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^\d+$/.test(runId) || !/^\d+$/.test(attempt)) {
    throw Error('Incident evidence requires a GitHub Actions repository, run ID and attempt');
  }
  if (!project) throw Error('An incident project is required');
  if (latestCompletedRun) {
    if (!/^\d+$/.test(runNumber)) throw Error('Missing GitHub workflow run number');
    if (await latestCompletedRun() > Number(runNumber)) return;
  }
  const run = `https://github.com/${repository}/actions/runs/${runId}/attempts/${attempt}`;
  const tasks = [];
  let cursor = null;
  const seen = new Set();
  do {
    const query = new URLSearchParams({ project_id: project, limit: '200' });
    if (cursor) query.set('cursor', cursor);
    const page = await request(`/tasks?${query}`);
    if (!Array.isArray(page.results) || seen.has(page.next_cursor)) throw Error('Invalid Todoist task page');
    tasks.push(...page.results);
    cursor = page.next_cursor;
    seen.add(cursor);
  } while (cursor);

  const pendingNotifications = [];
  for (const [id, config] of monitors) {
    const outcome = results[id];
    if (outcome !== 'success' && outcome !== 'failure') continue;
    const key = `monitor:${repository}:${id}`;
    const matches = tasks.filter(task => task.description?.split('\n')[0] === key);
    if (matches.length > 1) throw Error(`Duplicate incident tasks for ${key}`);
    let task = matches[0];
    if (task && !/^[\w-]+$/.test(task.id)) throw Error('Invalid incident task identity');
    const requestId = operation => deliveryId(`${key}:${runId}:${attempt}:${operation}`);
    const latest = task?.description.match(/\nLatest failure: (\d+)\/(\d+)(?:\n|$)/);
    const sameFailure = latest?.[1] === runId && latest?.[2] === attempt;
    if (task && (!latest || BigInt(latest[1]) > BigInt(runId) ||
        (latest[1] === runId && BigInt(latest[2]) > BigInt(attempt)))) continue;
    if (outcome === 'failure' && !task) {
      task = await request('/tasks', {
        idempotencyKey: requestId('create'),
        body: {
          content: `Reliability incident · ${config.title}`,
          description: `${key}\nOpened by ${run}\nLatest failure: ${runId}/${attempt}\nLatest evidence: ${run}\nUse the failed job logs and synthetic evidence to investigate. Record the fix PR and independent verification before deployment.`,
          project_id: project,
          ...(assignee ? { assignee_id: assignee } : {}),
          priority: config.priority,
        },
      });
    } else if (outcome === 'failure' && !sameFailure) {
      const description = task.description
        .replace(/\nLatest failure: [^\n]+/, `\nLatest failure: ${runId}/${attempt}`)
        .replace(/\nLatest evidence: [^\n]+/, `\nLatest evidence: ${run}`);
      await request(`/tasks/${task.id}`, {
        idempotencyKey: requestId('update'),
        body: { description },
      });
      task = { ...task, description };
    } else if (outcome === 'success' && task && !sameFailure) {
      await request('/comments', {
        idempotencyKey: requestId('recovery-comment'),
        body: { task_id: task.id, content: `The same monitored job passed in ${run}.` },
      });
      await request(`/tasks/${task.id}/close`, { idempotencyKey: requestId('close') });
    }
    if (notify && outcome === 'failure') {
      if (!task?.id || !/^[\w-]+$/.test(task.id) || typeof task.description !== 'string') {
        throw Error('Todoist returned no incident task identity');
      }
      if (!task.description.split('\n').includes(leadReceipt)) pendingNotifications.push({ id, task });
    }
  }
  const notifications = await Promise.allSettled(pendingNotifications.map(async ({ id, task }) => {
    const identity = `${repository}:${id}:${task.id}`;
    await notify({
      event_type: 'reliability-failure', repository, monitor: id,
      incident_id: task.id, run_url: run,
    }, deliveryId(`${identity}:notify`));
    await request(`/tasks/${task.id}`, {
      idempotencyKey: deliveryId(`${identity}:receipt`),
      body: { description: `${task.description}\n${leadReceipt}` },
    });
  }));
  if (notifications.some(result => result.status === 'rejected')) {
    throw Error('One or more Hermes incident notifications did not complete');
  }
}

export function hermesWebhook(endpoint, secret, send = fetch) {
  if (!endpoint && !secret) return undefined;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || !secret) {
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
    if (!['accepted', 'duplicate'].includes(result.status)) throw Error('Hermes did not admit the reliability event');
  };
}

async function latestReliabilityRun() {
  const repository = process.env.GITHUB_REPOSITORY;
  const branch = process.env.GITHUB_REF_NAME;
  const token = process.env.RELIABILITY_GITHUB_TOKEN;
  if (!repository || !branch || !token) throw Error('Missing GitHub workflow history configuration');
  const query = new URLSearchParams({ branch, status: 'completed', per_page: '30' });
  const response = await fetch(`https://api.github.com/repos/${repository}/actions/workflows/reliability.yml/runs?${query}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw Error(`GitHub workflow history returned HTTP ${response.status}`);
  const { workflow_runs: runs } = await response.json();
  if (!Array.isArray(runs)) throw Error('GitHub returned no workflow history');
  return Math.max(0, ...runs
    .filter(run => ['schedule', 'workflow_dispatch'].includes(run.event) && ['success', 'failure'].includes(run.conclusion))
    .map(run => run.run_number));
}

async function main() {
  const token = process.env.RELIABILITY_TODOIST_TOKEN;
  if (!token) throw Error('Missing reliability Todoist token');
  const request = async (path, options) => {
    const response = await fetch(`https://api.todoist.com/api/v1${path}`, {
      method: options ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options ? { 'X-Request-Id': options.idempotencyKey } : {}),
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
    });
    if (!response.ok) throw Error(`Todoist incident sync returned HTTP ${response.status}`);
    if (response.status !== 204) return response.json();
  };

  await reconcileIncidents({
    repository: process.env.GITHUB_REPOSITORY,
    runId: process.env.GITHUB_RUN_ID,
    runNumber: process.env.GITHUB_RUN_NUMBER,
    latestCompletedRun: latestReliabilityRun,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    project: process.env.RELIABILITY_TODOIST_PROJECT,
    assignee: process.env.RELIABILITY_TODOIST_ASSIGNEE,
    results: JSON.parse(process.env.RELIABILITY_RESULTS ?? '{}'),
    request,
    notify: hermesWebhook(process.env.RELIABILITY_HERMES_URL, process.env.RELIABILITY_HERMES_SECRET),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
