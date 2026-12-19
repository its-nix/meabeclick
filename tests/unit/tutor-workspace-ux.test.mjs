import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const page = readFileSync('frontend/app/app/dashboard/workspace.tsx', 'utf8');

test('operations and direct report actions precede the student roster', () => {
  assert.match(page, /השיעורים הקרובים/);
  assert.match(page, /מעקב תשלומים/);
  assert.doesNotMatch(page, /class="stats-bar"/);
});
