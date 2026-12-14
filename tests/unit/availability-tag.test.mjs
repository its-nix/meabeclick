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

test('other titles do not match', () => {
  assert.equal(isAvailabilityTitle('שיעור — דנה'), false);
  assert.equal(isAvailabilityTitle('זמין'), false);
  assert.equal(isAvailabilityTitle(undefined), false);
  assert.equal(isAvailabilityTitle(''), false);
});
