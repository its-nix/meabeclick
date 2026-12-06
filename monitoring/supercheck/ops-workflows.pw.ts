import { expect, test } from '@playwright/test';

// Six MVP workflows: failure and stall signals from the protected,
// sanitized runtime report (src/lib/server/runtime-health.ts). Supercheck
// only: the GitHub public job's Playwright config matches public.pw.ts.
// The observer key is the Supercheck project secret OPS_OBSERVER_KEY; it is
// never committed. Runbook: docs/operations/reliability-monitoring.md
// "Six MVP workflows".
declare const getSecret: (key: string) => string | undefined;

const origin = 'https://meabeclick.com';

test('six MVP workflows report no failure or stall alert', async () => {
  const key = typeof getSecret === 'function' ? getSecret('OPS_OBSERVER_KEY') : undefined;
  if (!key) throw new Error('Supercheck secret OPS_OBSERVER_KEY is not set');
  // Keep the observer header outside Playwright's request traces.
  const response = await fetch(origin + '/api/health/ops', {
    headers: { 'x-ops-observer-key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  expect(response.status, 'observer key rejected or endpoint down').toBe(200);
  const { runtime } = await response.json();
  const health = runtime?.workflowHealth;
  expect(health, 'deployed build predates workflow health').toBeTruthy();
  expect(health.workflows?.map((workflow: { id: string }) => workflow.id)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
  expect(health.alerts).toEqual([]);
  expect(health.status).toBe('ok');
});
