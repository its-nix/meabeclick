// tests/unit/availability-tag.test.mjs
//
// Which calendar event titles mark a bookable window. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVAILABILITY_TAG, isAvailabilityTitle } from '../../src/lib/availability-tag.ts';

test('the tag is the Hebrew phrase', () => {
  assert.equal(AVAILABILITY_TAG, 'זמין להוראה');
});

test('titles that contain the phrase match, ignoring whitespace, niqqud and direction marks', () => {
  assert.equal(isAvailabilityTitle('זמין להוראה'), true);
  assert.equal(isAvailabilityTitle('  זמין להוראה - ערב '), true);
  assert.equal(isAvailabilityTitle('ערב: זמין להוראה'), true);
  assert.equal(isAvailabilityTitle('זָמִין לְהוֹרָאָה'), true, 'niqqud');
  assert.equal(isAvailabilityTitle('‏זמין להוראה‏'), true, 'U+200F around it');
  assert.equal(isAvailabilityTitle('זמין‏  להוראה'), true, 'mark and extra spaces inside');
});

test('every direction mark and niqqud code point is ignored, around and inside the tag', () => {
  const T = 'זמין להוראה';
  const marks = ['\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E',
    '\u2066', '\u2067', '\u2068', '\u2069', '\u0591', '\u05C7'];
  for (const m of marks) {
    const hex = m.codePointAt(0).toString(16);
    assert.equal(isAvailabilityTitle(`${m}${T}${m}`), true, `U+${hex} around`);
    assert.equal(isAvailabilityTitle(`זמין${m} ${m}להוראה`), true, `U+${hex} inside`);
    assert.equal(isAvailabilityTitle(`ז${m}מין להוראה`), true, `U+${hex} inside a word`);
  }
  assert.equal(isAvailabilityTitle(`\u2066${T}\u2069 - ערב`), true, 'isolate-wrapped with a suffix');
});

test('other titles do not match', () => {
  assert.equal(isAvailabilityTitle('שיעור — דנה'), false);
  assert.equal(isAvailabilityTitle('זמין'), false);
  assert.equal(isAvailabilityTitle(undefined), false);
  assert.equal(isAvailabilityTitle(''), false);
});
