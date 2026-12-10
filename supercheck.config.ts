function opsAlertProvider(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('SUPERCHECK_OPS_ALERT_PROVIDER_ID must be the provider UUID');
  }
  return id;
}

export default {
  schemaVersion: '1.0',
  project: {
    organization: process.env.SUPERCHECK_ORG_ID || 'local',
    project: process.env.SUPERCHECK_PROJECT_ID || 'local',
  },
  tests: { playwright: { testMatch: 'monitoring/supercheck/*.pw.ts' } },
  monitors: [{
    name: 'Public website availability',
    type: 'http_request',
    target: 'https://meabeclick.com/',
    frequencyMinutes: 5,
  }],
  jobs: [{
    name: 'Public functional checks',
    tests: ['monitoring/supercheck/public.pw.ts'],
    jobType: 'playwright',
    cronSchedule: '*/15 * * * *',
  }, {
    // Reads the protected runtime report with the project secret
    // OPS_OBSERVER_KEY (set in Supercheck, never in this file).
    name: 'MVP workflow health',
    tests: ['monitoring/supercheck/ops-workflows.pw.ts'],
    jobType: 'playwright',
    cronSchedule: '*/10 * * * *',
    // Alert the existing ops notification provider after two consecutive
    // failures, as the public job and monitor already do. The provider's
    // UUID comes from the deploying environment, not this public file.
    // Without it, alertConfig is omitted: the deploy leaves an existing
    // job's alert route untouched, and a new job gets none. A malformed
    // value fails the deploy.
    ...(process.env.SUPERCHECK_OPS_ALERT_PROVIDER_ID ? {
      alertConfig: {
        enabled: true,
        alertOnFailure: true,
        alertOnTimeout: true,
        failureThreshold: 2,
        recoveryThreshold: 1,
        notificationProviders: [opsAlertProvider(process.env.SUPERCHECK_OPS_ALERT_PROVIDER_ID)],
      },
    } : {}),
  }],
};
