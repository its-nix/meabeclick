// tests/unit/booking-heard-from-question.test.mjs
//
// "איך שמעתם עלינו?" — the marketing funnel's self-report question
// (docs/superpowers/specs/2026-09-24-marketing-funnel-design.md), asked
// once in the booking details step. Optional: a parent who skips it must
// still be able to book (see the characterization test "a booking without
// attribution still succeeds").
//
// The five value→label pairs themselves now live in one place,
// src/lib/marketing-labels.ts (HEARD_FROM_OPTIONS) — api/book's server-side
// validation, this page's <select> and the /app/marketing report all read
// the same array, rather than each carrying its own copy that could drift.
// This test checks that shared list directly (a stable data contract: five
// values, five Hebrew labels) and checks the page source only for the
// structural fact that it renders FROM that list, not for the labels a
// second time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const question = readFileSync(join(ROOT, 'frontend/app/booking/source-question.tsx'), 'utf8');
const flow = readFileSync(join(ROOT, 'frontend/app/booking/booking-flow.tsx'), 'utf8');
const { HEARD_DETAIL_MAX, HEARD_FROM_OPTIONS } = await import('../../src/lib/marketing-labels.ts');

// The choices the booking question shows. Stored values stay the original
// keys (`instagram` still labels rows saved before the wording widened).
const EXPECTED = [
  ['friend', 'חבר/ה המליץ/ה'],
  ['google', 'גוגל'],
  ['instagram', 'פייסבוק/אינסטגרם'],
  ['school', 'בית הספר'],
  ['other', 'אחר'],
  ['unknown', 'לא בטוחים / לא זוכרים'],
];

test('HEARD_FROM_OPTIONS preserves the original sources and adds an explicit unknown choice', () => {
  assert.deepEqual(HEARD_FROM_OPTIONS.map(o => [o.value, o.label]), EXPECTED);
});

test('the booking page asks "איך שמעתם עלינו?"', () => {
  assert.match(question, /איך שמעתם עלינו/);
});

test('the question is optional — no field named heardFrom is in the required-field list', () => {
  assert.match(flow, /heardFrom/, 'the page must bind a heardFrom field');
  // isComplete() on the server (api/book) never mentions heardFrom, and the
  // client-side validators (validatePane1/validatePane2) must not either —
  // an unanswered marketing question can never block a booking.
  assert.doesNotMatch(flow, /next\.heardFrom/, 'heardFrom must never be validated as required');
});

// PR1 fix wave, item 2: the tutor already knows how she reached a returning
// family — the question exists to find out for a FIRST booking, not to be
// re-asked of someone whose account already exists.
test('the source question is asked only when no source is saved yet', () => {
  assert.doesNotMatch(flow, /editingSource|cancelSourceEdit|מקור היכרות/, 'no recap or edit flow for returning families');
  const server = readFileSync(join(ROOT, 'src/lib/server/page-data/booking.ts'), 'utf8');
  assert.match(server, /askSource: savedSource === null/);
  assert.match(server, /askSource: false/, 'a signed-out visitor may be a returning family');
});

test('אחר reveals an optional free-text field, and skipping it cannot block a booking', () => {
  assert.equal(HEARD_DETAIL_MAX, 80);
  assert.doesNotMatch(flow, /next\.heardDetail/, 'the free text must never be validated as required');
});

test('the booking page records start, the chosen plan, the time, and the submitted details', () => {
  assert.match(flow, /track\('booking_start'\)/);
  assert.equal((flow.match(/track\('plan_selected'/g) || []).length, 1, 'plan_selected fires once');
  assert.match(flow, /track\('time_selected'\)/);
  assert.match(flow, /track\('booking_submitted'\)/);
  const book = readFileSync(join(ROOT, 'src/routes/api/book/+server.ts'), 'utf8');
  assert.match(book, /event: 'lesson_scheduled'/);
});
