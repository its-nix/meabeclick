// tests/unit/hero-carousel.test.mjs
//
// «איך נראית הלמידה במאה בקליק?» (Todoist 6hfrX4QGqF76c6pH): each card's
// picture shows what its text says, and neither the picture nor the text is
// cut. Measured before the change at 390px: a third of each picture showed,
// and the paragraph ran 14px past the card's fixed height.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const page = read('frontend/app/page.tsx');

const CARDS = [
  ['למידה אישית', '/images/features/personal-learning.svg'],
  ['תרגול שמרגיש כמו משחק', '/images/features/practice-game.svg'],
  ['תמונה ברורה להורים', '/images/features/parent-progress.svg'],
];

test('the pictures are drawn at the shape they are shown in, with nothing small to read', () => {
  for (const [, image] of CARDS) {
    const file = join('static', image);
    assert.ok(existsSync(join(process.cwd(), file)), file);
    const svg = read(file);
    assert.match(svg, /viewBox="0 0 400 300"/, `${image} is 4:3`);
    assert.doesNotMatch(svg, /<script|<foreignObject|href="http/i);
    for (const m of svg.matchAll(/font-size="(\d+)"/g)) assert.ok(Number(m[1]) >= 18, `${image}: text at ${m[1]}px`);
  }
});

test('no bar is laid over a picture any more', () => {
  assert.doesNotMatch(page, /hero-feature-progress/);
  assert.doesNotMatch(page, /progress-art/);
});
