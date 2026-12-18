/**
 * What a family is told around booking — pre-launch review, 2026-09-28
 * (Todoist 6hfCvXwG38gr8C5q), the parts that need no business decision.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const booking = read('frontend/app/booking/booking-flow.tsx');
const parent = read('frontend/app/app/parent/page.tsx');

test('times that failed to load are not presented as "no free times"', () => {
  assert.match(booking, /לא הצלחנו לטעון את השעות/);
});

test('no gendered sentence about the tutor on the booking page', () => {
  assert.doesNotMatch(booking, /\.name\} (תיצור|תאשר|מאשרת|תחזור|תשלח)|ש\{contactTutor\(\)\.name\} מאשרת/);
});

test('the parent can ask, move or cancel a lesson from their page', () => {
  assert.match(parent, /שאלה, שינוי או ביטול/);
  assert.match(parent, /wa\.me\/\$\{TUTOR_PHONE\}/);
});
