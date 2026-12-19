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
  }],
};
