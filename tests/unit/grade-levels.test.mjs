import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GRADE_LEVELS } from '../../src/lib/grade-levels.ts';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('grades run from א to יב, with ranges for the primary years', () => {
  assert.deepEqual([...GRADE_LEVELS], ['כיתה א–ב', 'כיתה ג–ד', 'כיתה ה–ו', 'כיתה ז', 'כיתה ח', 'כיתה ט', 'כיתה י', 'כיתה יא', 'כיתה יב']);
});

test('sign-up and booking offer the same grades', () => {
  assert.match(read('frontend/app/(auth)/onboarding/onboarding-form.tsx'), /\[\.\.\.GRADE_LEVELS, "השלמת בגרויות", "אחר"\]/);
  assert.match(read('frontend/app/booking/booking-flow.tsx'), /\[\.\.\.GRADE_LEVELS, 'אחר'\]/);
});
