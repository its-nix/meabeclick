import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { matrixPaths, MATRIX_ROUTES } from '../../scripts/pr-qa/matrix.mjs';
import { JOURNEYS } from '../../scripts/pr-qa/catalog.mjs';

test('targeted legacy UI matrix opens the actual changed landing and confirmation pages', () => {
  const paths = ['/', '/booking', '/confirm-booking?t=synthetic', '/confirm-booking?t=invalid'];
  assert.deepEqual(matrixPaths(paths, { mode: 'selected', routes: ['/'] }), ['/']);
  assert.deepEqual(matrixPaths(paths, { mode: 'selected', routes: ['/confirm-booking'] }), paths.slice(2));
});
test('catalog page claims are backed by an executable direct or legacy page check', () => {
  const checks = new Set([
    ...MATRIX_ROUTES, '/booking/questions/[bookingId]', '/app/receipt/[id]', '/onboarding',
    '/app/library/connection', '/app/tutor-setup/callback', '/app/native-review-activities',
    '/app/native-review-activities/[bookingId]', '/app/student/games/[bookingId]/[gameId]',
    // Both owner pages are exercised directly in quiz-questionnaire.spec.mjs.
    '/app/quiz-content', '/app/quiz-content/[treeId]/[version]',
  ]);
  for (const journey of JOURNEYS) for (const route of journey.routes) {
    if (route.startsWith('/api/') || route.startsWith('/auth/')) continue;
    const source = new URL(`../../src/routes${route === '/' ? '' : route}/`, import.meta.url);
    const endpointOnly = ['ts', 'js'].some(extension => existsSync(new URL(`+server.${extension}`, source)))
      && !existsSync(new URL('+page.svelte', source));
    if (!endpointOnly) assert.ok(checks.has(route), `no browser page check: ${route}`);
  }
});
test('dynamic routes match their seeded instances without opening unrelated pages', () => {
  const paths = ['/app/plan/a', '/app/plan/b?tab=x', '/app/students/a', '/app/tutor-setup/test'];
  assert.deepEqual(matrixPaths(paths, { mode: 'selected', routes: ['/app/plan/[code]'] }), paths.slice(0, 2));
  assert.deepEqual(matrixPaths(paths, { mode: 'selected', routes: ['/app/tutor-setup/[code]'] }), paths.slice(3));
  assert.deepEqual(matrixPaths(paths, { mode: 'selected', routes: ['/api/plans'] }), []);
  assert.deepEqual(matrixPaths(paths, { mode: 'full', routes: [] }), paths);
  assert.ok(MATRIX_ROUTES.includes('/app/plan/[code]'));
});
