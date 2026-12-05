import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { JOURNEYS } from '../pr-qa/catalog.mjs';

const files = execFileSync('git', ['ls-files', 'src/routes'], { encoding: 'utf8' }).trim().split('\n');
const routes = new Set(files
  .filter(file => /\/\+(?:server\.ts|page\.(?:server\.ts|svelte))$/.test(file))
  .map(file => file.slice('src/routes'.length).replace(/\/\+[^/]+$/, '') || '/'));
const mapped = new Set(JOURNEYS.flatMap(journey => journey.routes));
const missing = [...routes].filter(route => !mapped.has(route)).sort();
const stale = [...mapped].filter(route => !routes.has(route)).sort();

assert.deepEqual(missing, [], 'Map each new page/API to an observable journey in scripts/pr-qa/catalog.mjs');
assert.deepEqual(stale, [], 'Remove retired pages/APIs from the journey catalog');
console.log(`Mapped ${routes.size} pages and APIs across ${JOURNEYS.length} journeys.`);
