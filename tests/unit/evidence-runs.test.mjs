// The coverage check's evidence matcher, on synthetic workflows and files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceRuns, jobEvents, triggers } from '../../scripts/monitoring/evidence-runs.mjs';

const workflows = {
  '.github/workflows/monitor.yml': `name: Monitor
on:
  pull_request:
    paths: ['src/**']
  schedule:
    - cron: '0 */6 * * *'
jobs:
  browser:
    if: github.event_name == 'schedule' && vars.ACTIVE == 'true'
    steps:
      - run: npm run test:qa -- --project=phone
  backend:
    if: github.event_name != 'pull_request'
    steps:
      - run: npm test
`,
  '.github/workflows/shared.yml': `on:
  workflow_call:
jobs:
  verify:
    steps:
      - run: node tests/browser/entry.mjs
      - run: npm run test:qa -- tests/qa/b.spec.mjs --project=phone
      - run: node --test tests/unit/y.test.mjs
`,
  '.github/workflows/deploy.yml': `on: [push, pull_request]
jobs:
  next:
    uses: ./.github/workflows/shared.yml
`,
};
const scripts = { test: 'node --test "tests/**/*.test.mjs"', 'test:qa': 'playwright test --config qa.config.mjs' };
const sources = {
  'qa.config.mjs': "export default { testDir: './tests/qa', testMatch: '**/*.spec.mjs' };",
  'tests/qa/a.spec.mjs': "import { test } from './fixtures.mjs';",
  'tests/qa/fixtures.mjs': '',
  'tests/qa/b.spec.mjs': '',
  'tests/unit/y.test.mjs': '',
  'tests/unit/x.test.mjs': '',
  'tests/browser/entry.mjs': "import { check } from './shared.mjs';",
  'tests/browser/shared.mjs': '',
  'tests/browser/orphan.mjs': '',
  'tests/qa/helper.js': '',
};
const runs = evidenceRuns({ workflows, scripts, files: Object.keys(sources), read: path => sources[path] ?? '' });
const where = file => (runs.get(file) ?? []).map(run => `${run.job}:${[...run.events].sort().join('+')}`).sort();

test('triggers read block and inline forms', () => {
  assert.deepEqual([...triggers(workflows['.github/workflows/monitor.yml'])], ['pull_request', 'schedule']);
  assert.deepEqual([...triggers(workflows['.github/workflows/deploy.yml'])], ['push', 'pull_request']);
});

test('job conditions narrow or exclude events', () => {
  const events = new Set(['pull_request', 'schedule', 'workflow_dispatch']);
  assert.deepEqual([...jobEvents(events, "github.event_name == 'schedule'")], ['schedule']);
  assert.deepEqual([...jobEvents(events, "github.event_name != 'pull_request'")], ['schedule', 'workflow_dispatch']);
  assert.deepEqual([...jobEvents(events, "github.event_name != 'schedule' || vars.ACTIVE == 'true'")], [...events]);
});

test('files are attributed to the jobs and events that run them', () => {
  assert.deepEqual(where('tests/qa/a.spec.mjs'), ['monitor.yml:browser:schedule']);
  assert.deepEqual(where('tests/qa/fixtures.mjs'), ['monitor.yml:browser:schedule'], 'an imported helper runs with its spec');
  assert.deepEqual(where('tests/unit/x.test.mjs'), ['monitor.yml:backend:schedule']);
  assert.deepEqual(where('tests/browser/entry.mjs'), ['deploy.yml:next:pull_request+push'], 'a reusable workflow runs on its caller\'s events');
  assert.deepEqual(where('tests/browser/shared.mjs'), ['deploy.yml:next:pull_request+push']);
  assert.deepEqual(where('tests/unit/y.test.mjs'), ['deploy.yml:next:pull_request+push', 'monitor.yml:backend:schedule']);
});

test('files named after -- narrow a script to those files', () => {
  assert.deepEqual(where('tests/qa/b.spec.mjs'), ['deploy.yml:next:pull_request+push', 'monitor.yml:browser:schedule']);
  assert.ok(!where('tests/qa/a.spec.mjs').some(run => run.startsWith('deploy.yml')), 'the narrowed run does not count other specs');
});

test('files no job selects are not counted', () => {
  assert.deepEqual(where('tests/browser/orphan.mjs'), []);
  assert.deepEqual(where('tests/qa/helper.js'), []);
});
