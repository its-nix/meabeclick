import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesPlanFilter } from '../../src/lib/plan-status.ts';

test('plan filtering uses domain flags and always excludes hidden skills', () => {
  const skill = { status: 'started', visibility: 'active', changed: true, recommended: false, blocked: true };
  for (const [filter, expected] of [['all', true], ['changed', true], ['blocked', true], ['recommended', false], ['needs_review', false]]) {
    assert.equal(matchesPlanFilter(skill, filter), expected);
  }
  assert.equal(matchesPlanFilter({ ...skill, status: 'needs_review' }, 'needs_review'), true);
  for (const filter of ['all', 'changed', 'blocked', 'recommended', 'needs_review']) {
    assert.equal(matchesPlanFilter({ ...skill, visibility: 'hidden' }, filter), false);
  }
});
test('the visible map applies the filter', () => {
  const editor = readFileSync('frontend/app/app/plan/[code]/plan-editor.tsx', 'utf8');
  assert.match(editor, /matchesPlanFilter\(skill, filter\)/);
});
test('plan and report recovery preserve the learner instead of forcing the overview', () => {
  for (const path of ['frontend/app/app/plan/[code]/page.tsx', 'frontend/app/app/report/[booking]/page.tsx']) {
    assert.match(readFileSync(path, 'utf8'), /safeTutorReturn/, path);
  }
  assert.match(readFileSync('frontend/app/app/plan/[code]/plan-editor.tsx', 'utf8'), /href=\{returnTo\}/);
});
