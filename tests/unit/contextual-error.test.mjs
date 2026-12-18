import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const pages = ['frontend/app/error.tsx', 'frontend/app/not-found.tsx', 'frontend/app/forbidden.tsx'];
test('error wording is generic: no page-specific game copy', () => {
  for (const path of pages) {
    const page = readFileSync(path, 'utf8');
    assert.match(page, /export default function \w+/, path);
    assert.doesNotMatch(page, /isGame|\/app\/play\//, path);
  }
  assert.match(readFileSync('frontend/app/not-found.tsx', 'utf8'), /href="\/portal"/, 'a way back');
});
