import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectImpact } from '../../scripts/pr-qa/impact.mjs';

const fixture = {
  'src/routes/app/student/+page.svelte': '<script>import Nav from "$lib/components/Nav.svelte";</script>',
  'src/routes/app/parent/+page.svelte': '<script>import Nav from "$lib/components/Nav.svelte";</script>',
  'src/lib/components/Nav.svelte': '<nav>Navigation</nav>',
  'src/routes/api/portal/[code]/homework/+server.ts': 'import { save } from "$server/homework.ts";',
  'src/lib/server/homework.ts': 'export const save = () => {};',
  'src/routes/app/dashboard/+page.svelte': '<h1>Dashboard</h1>',
};
const run = (paths, before = fixture, after = fixture) => selectImpact({ changedFiles: paths, baseFiles: before, headFiles: after });

test('a direct page change selects only its journeys plus cross-role smoke', () => {
  const plan = run(['src/routes/app/parent/+page.svelte']);
  assert.deepEqual(plan.routes, ['/app/parent']);
  assert.ok(plan.journeys.includes('roles-smoke'));
  assert.ok(plan.journeys.includes('parent-history'));
  assert.equal(plan.journeys.includes('tutor-create'), false);
  assert.equal(plan.mode, 'selected');
});
test('shared component aliases propagate to both consuming role pages', () => {
  const plan = run(['src/lib/components/Nav.svelte']);
  assert.deepEqual(plan.routes, ['/app/parent', '/app/student']);
  assert.ok(plan.journeys.includes('homework-submit'));
});
test('API implementation imports select dependent user journeys', () => {
  const plan = run(['src/lib/server/homework.ts']);
  assert.deepEqual(plan.routes, ['/api/portal/[code]/homework']);
  assert.ok(plan.journeys.includes('homework-submit'));
  assert.ok(plan.journeys.includes('homework-publish'));
});
test('removed imports retain their base-side page impact', () => {
  const after = { ...fixture, 'src/routes/app/student/+page.svelte': '<h1>Student</h1>' };
  delete after['src/lib/components/Nav.svelte'];
  const plan = run(['src/lib/components/Nav.svelte'], fixture, after);
  assert.ok(plan.routes.includes('/app/student'));
  assert.ok(plan.routes.includes('/app/parent'));
});
test('a renamed route preserves old and new path coverage and falls back for an unknown page', () => {
  const after = { ...fixture, 'src/routes/app/new-destination/+page.svelte': '<h1>New</h1>' };
  delete after['src/routes/app/parent/+page.svelte'];
  const plan = run(['src/routes/app/parent/+page.svelte', 'src/routes/app/new-destination/+page.svelte'], fixture, after);
  assert.deepEqual(plan.routes, ['/app/new-destination', '/app/parent']);
  assert.equal(plan.mode, 'full');
  assert.match(plan.reasons.join(' '), /unmapped route/);
});
test('a layout change expands to its descendant pages, excluding unrelated routes', () => {
  const files = { ...fixture, 'src/routes/app/+layout.svelte': '<main>Layout</main>', 'src/routes/booking/+page.svelte': '<h1>Book</h1>' };
  const plan = run(['src/routes/app/+layout.svelte'], files, files);
  assert.deepEqual(plan.routes, ['/app/dashboard', '/app/parent', '/app/student']);
});
test('route groups and module re-exports preserve dependency traversal', () => {
  const files = {
    'src/routes/(family)/app/student/+page.svelte': '<script>import { item } from "$lib/item";</script>',
    'src/lib/item/index.ts': 'export { item } from "../shared.ts";',
    'src/lib/shared.ts': 'export const item = 1;',
  };
  assert.deepEqual(run(['src/lib/shared.ts'], files, files).routes, ['/app/student']);
});
test('unknown runtime files and deployment infrastructure expand to full verification', () => {
  for (const path of ['src/lib/server/unimported.ts', 'Dockerfile', 'docker-compose.yml', 'src/hooks.server.ts', 'package-lock.json', '.github/workflows/deploy.yml', 'static/logo.svg']) {
    const plan = run([path]);
    assert.equal(plan.mode, 'full', path);
    assert.ok(plan.journeys.length >= 10);
  }
});
test('documentation-only diffs and no-change diffs explicitly skip UI verification', () => {
  for (const paths of [[], ['README.md', 'docs/quality/notes.md'], ['marketing/notes.md']]) {
    const plan = run(paths);
    assert.equal(plan.mode, 'skip');
    assert.deepEqual(plan.journeys, []);
    assert.match(plan.reasons.join(' '), /no runtime/);
  }
});
test('a public page and a shared stylesheet have conservative coverage', () => {
  assert.ok(run(['src/routes/booking/+page.svelte']).journeys.includes('public-booking'));
  const files = { ...fixture, 'src/routes/+layout.svelte': '<script>import "$lib/theme.css";</script>', 'src/lib/theme.css': 'body {color:red}' };
  assert.equal(run(['src/lib/theme.css'], files, files).mode, 'full');
});

test('an unknown route is reported as uncovered, even though the fallback selects all tests', () => {
  const plan = run(['src/routes/new-feature/+page.svelte']);
  assert.deepEqual(plan.unmappedRoutes, ['/new-feature']);
  assert.equal(plan.mode, 'full');
});

test('an unresolved runtime change expands coverage even alongside a resolved page', () => {
  assert.equal(run(['src/routes/app/parent/+page.svelte', 'src/lib/unresolved.ts']).mode, 'full');
});
test('test fixtures and build context changes always run the UI gate', () => {
  for (const path of ['tests/characterization/harness.mjs', 'tests/characterization/learning-fixture.mjs', '.dockerignore', 'tsconfig.json']) {
    assert.equal(run([path]).mode, 'full', path);
  }
});

test('shared lesson changes map existing preparation and source boundaries to their checked journeys', () => {
  const learning = ['/api/learning-pilot', '/api/reports', '/api/reports/prompt'];
  const workspace = ['/api/central-drive-sync', '/api/central-drive', '/app/library'];
  for (const [journey, routes] of [['learning', learning], ['workspace', workspace]]) for (const route of routes) {
    const file = 'src/routes' + route + '/+server.ts';
    const plan = selectImpact({ changedFiles: [file], headFiles: { [file]: 'export const GET=()=>new Response();' } });
    assert.deepEqual(plan.unmappedRoutes, [], route);
    assert.ok(plan.journeys.includes(journey), route);
  }
});

test('schema migration dependencies retain explicit coverage for learning and tutor API boundaries',()=>{
 const groups=[['permissions',['/api/ask','/api/calendar-failures/[id]/resolve','/api/enrollments/[id]','/api/remind-family','/api/students/import-local','/api/teachers/[id]']],['workspace',['/api/tutor-setup/start','/app/tutor-setup/callback']]];
 for(const [journey,routes]of groups)for(const route of routes){
  const path='src/routes'+route+'/+server.ts';const files={[path]:'export const GET=()=>{}'};
  const plan=selectImpact({changedFiles:[path],baseFiles:files,headFiles:files});
  assert.deepEqual(plan.unmappedRoutes,[],route);assert.ok(plan.journeys.includes(journey),route);
 }
});

test('native lesson API and private activity routes select their seeded browser journey',()=>{
 for(const route of ['/api/native-lessons/[bookingId]','/app/native-review-activities']){
  const path='src/routes'+route+'/+server.ts',files={[path]:'export const GET=()=>{}'};
  const plan=selectImpact({changedFiles:[path],baseFiles:files,headFiles:files});
  assert.deepEqual(plan.unmappedRoutes,[]);assert.ok(plan.journeys.includes('native-lessons'));
 }
});
test('a deleted route needs a declared removal, a live unmapped route still fails', () => {
  const before = { ...fixture, 'src/routes/api/join/+server.ts': 'export const POST = 1;', 'src/routes/api/mystery/+server.ts': 'export const GET = 1;' };
  const after = { ...fixture, 'src/routes/api/mystery/+server.ts': 'export const GET = 2;' };
  const removed = run(['src/routes/api/join/+server.ts'], before, after);
  assert.deepEqual(removed.unmappedRoutes, []);
  const live = run(['src/routes/api/mystery/+server.ts'], before, after);
  assert.deepEqual(live.unmappedRoutes, ['/api/mystery']);
  const undeclared = run(['src/routes/api/gone/+server.ts'], { ...before, 'src/routes/api/gone/+server.ts': 'x' }, after);
  assert.deepEqual(undeclared.unmappedRoutes, ['/api/gone']);
});

test('changes to either family move API select parent-history', () => {
  for (const route of ['/api/bookings', '/api/availability']) {
    const file = `src/routes${route}/+server.ts`;
    const plan = run([file], {}, { [file]: 'export const GET=()=>new Response();' });
    assert.equal(plan.mode, 'selected');
    assert.ok(plan.journeys.includes('parent-history'), route);
  }
});

test('questionnaire API changes select executable permissions coverage', () => {
  for (const route of ['/api/booking-questionnaire/[bookingId]', '/api/quiz-tree-approvals', '/api/quiz-tree-approvals/[treeId]/[version]']) {
    const path = `src/routes${route}/+server.ts`;
    const plan = run([path], {}, {[path]:'export const GET=()=>new Response();'});
    assert.deepEqual(plan.unmappedRoutes, [], route);
    assert.ok(plan.journeys.includes('permissions'), route);
  }
});

test('Next data endpoints select the existing journey for the affected role', () => {
  for (const [route, journey] of [
    ['/api/frontend/auth', 'roles-smoke'],
    ['/api/frontend/booking', 'public-booking'],
    ['/api/frontend/dashboard', 'tutor-create'],
    ['/api/frontend/student', 'parent-history'],
    ['/api/frontend/receipt/[id]', 'payments'],
    ['/api/frontend/report/[booking]', 'learning'],
    ['/api/frontend/library/connection', 'workspace'],
  ]) {
    const path = `src/routes${route}/+server.ts`;
    const plan = run([path], {}, { [path]: 'export const GET = () => new Response();' });
    assert.deepEqual(plan.unmappedRoutes, [], route);
    assert.ok(plan.journeys.includes(journey), route);
  }
});

test('Next preview routing and Compose changes run the legacy UI gate', () => {
  for (const path of ['docker-compose.frontend.yml', 'server/next-frontend.caddy']) {
    assert.equal(run([path]).mode, 'full', path);
  }
});

const nextFixture = {
  'frontend/app/app/parent/page.tsx': 'import { FamilyHome } from "@/lib/family-ui";',
  'frontend/app/app/student/page.tsx': 'import { FamilyHome } from "@/lib/family-ui";',
  'frontend/lib/family-ui.tsx': 'export const FamilyHome = () => null;',
  'frontend/app/(auth)/portal/page.tsx': 'import { AuthCard } from "../auth-card";',
  'frontend/app/(auth)/auth-card.tsx': 'export const AuthCard = () => null;',
  'frontend/app/booking/page.tsx': 'import { Hero } from "../_public/math-hero";',
  'frontend/app/_public/math-hero.tsx': 'export const Hero = () => null;',
  'frontend/app/auth/google/[action]/route.ts': 'export const GET = () => null;',
  'frontend/app/app/native-review-activities/[[...activity]]/route.ts': 'export const GET = () => null;',
};
const runNext = paths => selectImpact({ changedFiles: paths, baseFiles: nextFixture, headFiles: nextFixture });

test('production Next.js pages select their journeys through @/ and relative imports', () => {
  const shared = runNext(['frontend/lib/family-ui.tsx']);
  assert.equal(shared.mode, 'selected');
  assert.deepEqual(shared.routes, ['/app/parent', '/app/student']);
  assert.ok(shared.journeys.includes('parent-history'));
  assert.deepEqual(runNext(['frontend/app/(auth)/auth-card.tsx']).routes, ['/portal']);
  assert.deepEqual(runNext(['frontend/app/_public/math-hero.tsx']).routes, ['/booking']);
});
test('Next dynamic segments resolve to catalog routes and shared shells run every journey', () => {
  assert.deepEqual(runNext(['frontend/app/auth/google/[action]/route.ts']).routes, ['/auth/google/callback', '/auth/google/start']);
  assert.deepEqual(runNext(['frontend/app/app/native-review-activities/[[...activity]]/route.ts']).routes, ['/app/native-review-activities']);
  for (const file of ['frontend/app/layout.tsx', 'frontend/app/globals.css', 'frontend/next.config.ts', 'frontend/proxy.ts', 'frontend/app/api/[...backendPath]/route.ts', 'frontend/package.json']) {
    assert.equal(runNext([file]).mode, 'full', file);
  }
  assert.equal(runNext(['frontend/DESIGN.md']).mode, 'skip');
});
