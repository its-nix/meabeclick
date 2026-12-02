// tests/unit/student-mobile.test.mjs
//
// Two defects found by driving the student portal at 320px, the narrowest
// width the house rules cover (Todoist id:6hR9Mx2Rpv3j9PqH).
//
// Pin the flex sizing and tap target rules implicated by those failures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const page = readFileSync(join(ROOT, 'src/routes/app/student/+page.svelte'), 'utf8');
const chatStyle = readFileSync(join(ROOT, 'src/lib/components/student/assistant-chat.css'), 'utf8');

/** The body of one CSS rule, by selector. */
function rule(selector, source = page, indent = '  ') {
  const i = source.indexOf(`\n${indent}${selector} {`);
  if (i === -1) return null;
  return source.slice(i, source.indexOf('}', i));
}

test('the ask input can shrink, so the send button stays on screen', () => {
  // A flex item defaults to an automatic minimum size, which pushed the
  // send button beyond the viewport at 320px.
  const input = rule('.ask-row .chat-input', chatStyle, '');
  assert.ok(input, 'could not find the ask input rule');
  assert.match(input, /min-inline-size:\s*0/);
});

test('the send button still refuses to shrink', () => {
  // The other half of the pair. If this ever loses flex-shrink: 0 the
  // button squashes instead of the input, which is a different bad outcome
  // rather than a fix.
  const btn = rule('.chat-send', chatStyle, '');
  assert.ok(btn, 'could not find the send button rule');
  assert.match(btn, /flex:\s*none/);
});

test('the links out of the portal are full-size tap targets', () => {
  // They were 36 and 37px. These are the two links that lead OUT of a dead
  // end — back to the parent board, or booking another lesson — so missing
  // them is the worst moment for a child to be fumbling.
  const backlink = rule('.backlink');
  assert.ok(backlink, 'could not find .backlink');
  assert.match(backlink, /min-height:\s*44px/);
  assert.match(backlink, /inline-flex|flex/,
    'min-height does nothing on an inline element without a flex display');
});
