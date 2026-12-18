// tests/unit/booking-tutor-busy.test.mjs
//
// After TUTOR_BUSY the page keeps what the family typed, shows only their
// tutor's hours, and says why (spec D3). The rendered flow is checked in a
// browser before merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../frontend/app/booking/booking-flow.tsx', import.meta.url), 'utf8');

test("TUTOR_BUSY keeps the form, drops the slot and reloads only their tutor's hours", () => {
  const at = page.indexOf("reply.code === 'TUTOR_BUSY'");
  assert.ok(at > 0, 'the page knows the answer');
  const branch = page.slice(at, page.indexOf('} else if', at + 1));
  assert.match(branch, /setTutor\(reply\.tutorId\)/);
  assert.match(branch, /setSlot\(null\)/);
  assert.match(branch, /setNotice\(/);
  assert.match(branch, /loadSlots\(plan, reply\.tutorId\)/);
  assert.doesNotMatch(branch, /set(Name|Email|Phone)\(''\)/, 'nothing they typed is cleared');
});

test('the hours ask for that tutor, and the page says whose they are', () => {
  assert.match(page, /if \(teacher\) query\.set\('tutor', String\(teacher\)\)/);
  assert.match(page, /\{notice && <p role="status"/);
});
