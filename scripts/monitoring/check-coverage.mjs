import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { evidenceRuns } from './evidence-runs.mjs';
import { JOURNEYS, USER_JOURNEYS } from '../pr-qa/catalog.mjs';
import { selectImpact } from '../pr-qa/impact.mjs';

const listed = path => execFileSync('git', ['ls-files', path], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const backend = listed('src/routes')
  .filter(file => /\/\+(?:server\.ts|page\.(?:server\.ts|svelte))$/.test(file))
  .map(file => file.slice('src/routes'.length).replace(/\/\+[^/]+$/, '') || '/');
// Production serves these Next.js pages. Resolve them as PR impact selection does.
const next = new Set();
for (const file of listed('frontend/app').filter(file => /\/(?:page|route)\.tsx?$/.test(file))) {
  const plan = selectImpact({ changedFiles: [file], headFiles: { [file]: '' } });
  for (const route of plan.routes) next.add(route);
}
const routes = new Set([...backend, ...next]);
const mapped = new Set(JOURNEYS.flatMap(journey => journey.routes));
const missing = [...routes].filter(route => !mapped.has(route)).sort();
const stale = [...mapped].filter(route => !routes.has(route)).sort();

assert.deepEqual(missing, [], 'Map each new page/API to an observable journey in scripts/pr-qa/catalog.mjs');
assert.deepEqual(stale, [], 'Remove retired pages/APIs from the journey catalog');

// Evidence counts only if a workflow job runs it. Every file must run on pull requests
// or deploys; every journey needs at least one file the scheduled monitor runs.
const read = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const runs = evidenceRuns({
  workflows: Object.fromEntries(listed('.github/workflows').filter(file => /\.ya?ml$/.test(file)).map(file => [file, read(file)])),
  scripts: JSON.parse(read('package.json')).scripts,
  files: listed('tests'),
  read,
});
const ranOn = (file, ...events) => (runs.get(file) ?? []).some(run => events.some(event => run.events.has(event)));

// Each of the ten user journeys must name catalog journeys and the deterministic
// suites that exercise it, so a failed monitor points at an owning user outcome.
const ids = new Set(JOURNEYS.map(journey => journey.id));
assert.deepEqual(USER_JOURNEYS.map(journey => journey.id), ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', 'U8', 'U9', 'U10']);
for (const journey of USER_JOURNEYS) {
  assert.ok(journey.catalog.length, `${journey.id} needs at least one catalog journey`);
  for (const id of journey.catalog) assert.ok(ids.has(id), `${journey.id} names unknown catalog journey ${id}`);
  assert.ok(journey.evidence.length, `${journey.id} needs deterministic evidence`);
  for (const file of journey.evidence) {
    assert.ok(listed(file).length, `${journey.id} evidence ${file} is not tracked`);
    assert.ok(ranOn(file, 'pull_request', 'push'), `${journey.id} evidence ${file} is not run by any pull request or deploy job`);
  }
  assert.ok(journey.evidence.some(file => ranOn(file, 'schedule')), `${journey.id} has no evidence the scheduled monitor runs`);
}
console.log(`Mapped ${routes.size} pages and APIs (${next.size} Next.js) across ${JOURNEYS.length} journeys and ${USER_JOURNEYS.length} user journeys.`);
