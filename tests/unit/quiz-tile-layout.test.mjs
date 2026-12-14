import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compactQuizTiles} from '../../src/lib/quiz-tile-layout.ts';

test('uses two columns only when all four answer labels are short', () => {
  assert.equal(compactQuizTiles(['100 מ״ר', '10 מ״ר', '200 מ״ר', '400 מ״ר']), true);
  assert.equal(compactQuizTiles(['4(2x − 1)³', '64x³', '8(2x − 1)³', '8x(2x − 1)³']), true);
  assert.equal(compactQuizTiles(['נקודת מקסימום', 'נקודת חיתוך עם ציר x', 'נקודת מינימום', 'אין שם קיצון – f עולה']), true);
  assert.equal(compactQuizTiles(['שיפוע המשיק לגרף בנקודה שבה x = 2 הוא 5', 'x', '2', '3']), false);
  assert.equal(compactQuizTiles(['א'.repeat(22), '1', '2', '3']), true);
  assert.equal(compactQuizTiles(['א'.repeat(23), '1', '2', '3']), false);
  assert.equal(compactQuizTiles(['1', '2', '3']), false);
});

test('a formula too long for half a phone screen gets full-width tiles', () => {
  assert.equal(compactQuizTiles(['1 / (x + 1)²', '−1 / (x + 1)²', '1', '(2x + 1) / (x + 1)²']), false);
  assert.equal(compactQuizTiles(['רק f(x) = x³ − 12x', '1', '2', '3']), false);
  assert.equal(compactQuizTiles(['1 / (x + 1)²', '−1 / (x + 1)²', '1', '0']), true);
});
