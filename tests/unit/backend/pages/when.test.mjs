// Dates as people read them: words for families, DD/MM/YYYY for tutors, always in Israel time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { familyDay, familyWhen, tutorDate, tutorWhen } from '../../../../frontend/lib/when.ts';

const APP = fileURLToPath(new URL('../../../../frontend/app/', import.meta.url));

test('family dates read as words', () => {
  assert.equal(familyDay('2027-04-15T11:00:00.000Z'), 'יום חמישי, 15 באפריל');
  assert.equal(familyWhen('2027-04-15T11:00:00.000Z'), 'יום חמישי, 15 באפריל בשעה 14:00');
});

test('tutor dates are DD/MM/YYYY in Israel', () => {
  assert.equal(tutorDate('2027-04-15T22:30:00.000Z'), '16/04/2027');
  assert.equal(tutorWhen('2027-04-15T11:00:00.000Z'), '15/04/2027 בשעה 14:00');
});

function tsxUnder(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(tsxUnder(path));
    else if (path.endsWith('.tsx')) out.push(path);
  }
  return out;
}

const ALLOWED = new Set([
  'tutor/page.tsx', // Task 11 removes this
]);

test('no page prints an ISO date', () => {
  for (const f of ['student', 'tutor', 'practice'].flatMap(d => tsxUnder(join(APP, d)))) {
    if (ALLOWED.has(relative(APP, f))) continue;
    assert.doesNotMatch(readFileSync(f, 'utf8'), /\blessonWhen\b/, f);
  }
});
