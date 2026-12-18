// tests/unit/no-leaked-page-state.test.mjs
//
// A component that changes something outside itself — the body's overflow,
// an element moved onto <body> — undoes it when it goes away, whichever way
// it goes (close, navigation, back/forward). Two home-page leaks froze the
// pages after it (Todoist 6hfv9GRG6RvMw65q, 6hfv9ppwWp8G3w8q).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

test('only the scroll-lock helper writes the body\'s overflow', () => {
  const hits = execSync(`git grep -l --untracked -E "body\\.style\\.overflow" -- src`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  assert.deepEqual(hits, ['src/lib/scroll-lock.ts']);
});
