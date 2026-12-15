import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceIssueConsequence } from '../../src/lib/calendar-words.ts';

test('a failed feed is worded by what it does to that tutor', () => {
  assert.match(sourceIssueConsequence(true), /לא מוצע/);
  assert.doesNotMatch(sourceIssueConsequence(true), /כפנויות/);
  assert.match(sourceIssueConsequence(false), /כפנויות/);
  assert.doesNotMatch(sourceIssueConsequence(false), /לא מוצע/);
  assert.match(sourceIssueConsequence(false), /בדקו ידנית/);
});
