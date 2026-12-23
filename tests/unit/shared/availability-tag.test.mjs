// tests/unit/availability-tag.test.mjs
//
// Which calendar event titles mark a bookable window. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVAILABILITY_TAG, isAvailabilityTitle, isNearMissTitle } from '../../../frontend/lib/shared/availability-tag.ts';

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

test('the feminine form is the same tag, and its negation is not a window', () => {
  assert.equal(isAvailabilityTitle('זמינה להוראה'), true);
  assert.equal(isAvailabilityTitle('זְמִינָה לְהוֹרָאָה - ערב'), true, 'niqqud and a suffix');
  assert.equal(isAvailabilityTitle('לא זמינה להוראה'), false);
  assert.equal(isAvailabilityTitle('אינה זמינה להוראה'), false);
  assert.equal(isAvailabilityTitle('זמינה הוראה'), false, 'a missing ל is still a typo');
  assert.equal(isNearMissTitle('זמינה להוראה'), false);
});

test('other titles do not match', () => {
  assert.equal(isAvailabilityTitle('שיעור — דנה'), false);
  assert.equal(isAvailabilityTitle('זמין'), false);
  assert.equal(isAvailabilityTitle(undefined), false);
  assert.equal(isAvailabilityTitle(''), false);
});

test('a negation directly before the tag makes it not a window', () => {
  assert.equal(isAvailabilityTitle('לא זמין להוראה'), false);
  assert.equal(isAvailabilityTitle('אינו זמין להוראה'), false);
  assert.equal(isAvailabilityTitle('אינה זמין להוראה'), false);
  assert.equal(isAvailabilityTitle('אין זמין להוראה'), false);
  assert.equal(isAvailabilityTitle('  לא   זמין להוראה - ערב'), false, 'extra spaces');
  assert.equal(isAvailabilityTitle('\u200Fלא\u200F זמין להוראה'), false, 'direction marks');
  assert.equal(isAvailabilityTitle('לֹא זמין להוראה'), false, 'niqqud on the negation');
  assert.equal(isAvailabilityTitle('היום: לא זמין להוראה'), false, 'negation after other words');
});

test('a negation anywhere but directly before the tag does not cancel it', () => {
  assert.equal(isAvailabilityTitle('פנוי - זמין להוראה'), true);
  assert.equal(isAvailabilityTitle('זמין להוראה (לא בקיץ)'), true);
  assert.equal(isAvailabilityTitle('לא לשכוח: זמין להוראה'), true);
  assert.equal(isAvailabilityTitle('מלא זמין להוראה'), true, 'לא is only the end of another word');
  assert.equal(isAvailabilityTitle('זמין להוראה, לא זמין להוראה'), true, 'one clean occurrence is enough');
});

test('near misses are titles with one of the words that are not windows', () => {
  assert.equal(isNearMissTitle('זמין להוראא'), true);
  assert.equal(isNearMissTitle('זמין'), true);
  assert.equal(isNearMissTitle('פנוי להוראה'), true);
  assert.equal(isNearMissTitle('לא זמין להוראה'), true, 'the negated tag');
  assert.equal(isNearMissTitle('זמין להוראה'), false, 'a window is not a near miss');
  assert.equal(isNearMissTitle('זמינות'), false, 'a longer word that starts with זמין');
  assert.equal(isNearMissTitle('הכנה להוראה'), false, 'ordinary text that ends with the second word');
  assert.equal(isNearMissTitle('זמין־להוראה'), true, 'with a maqaf the words are separate but it is not the tag');
  assert.equal(isNearMissTitle('שיעור — דנה'), false);
  assert.equal(isNearMissTitle(undefined), false);
});

test('a maqaf is punctuation, not niqqud: it does not make the tag', () => {
  assert.equal(isAvailabilityTitle('זמין־להוראה'), false, 'maqaf U+05BE between the words');
  assert.equal(isAvailabilityTitle('זמין\u05C0להוראה'), false, 'paseq');
  assert.equal(isAvailabilityTitle('זמין\u05C3 להוראה'), false, 'sof pasuq');
  assert.equal(isAvailabilityTitle('זָמִין לְהוֹרָאָה'), true, 'niqqud variants still match');
  assert.equal(isAvailabilityTitle('זֹמֽין להוראה'), true, 'cantillation (meteg U+05BD) still ignored');
});
