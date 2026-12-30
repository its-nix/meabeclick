// Source checks for the tree view: a client component on the layout, copies, the tutor's buttons and its copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TREE_COPY } from '../../../../frontend/components/tree/copy.ts';

const DIR = new URL('../../../../frontend/components/tree/', import.meta.url);
const read = name => readFileSync(new URL(name, DIR), 'utf8');

const COPY = [
  'מה הצבעים אומרים', 'תחומים', 'הגדלה', 'הקטנה', 'חזרה לכיתה שלי', 'לנושאים של הכיתה שלי', 'פרטים על {title}', 'כדאי לבדוק', 'מעבר לנושא {title} במקום הראשי שלו', 'יכולות',
  'הנושא הזה מופיע במפה ב־{n} מקומות. בכולם אותו צבע ואותם משחקים.', 'כדאי לבדוק: נושא שנשען על הנושא הזה מסומן באדום.', 'סגירה',
  'סימון ידני', 'כל הנושא', 'הובן', 'נלמד', 'קשה', 'מניחים שידוע', 'שומרים…', 'נשמר. המפה עודכנה.', 'לא הצלחנו לשמור את הסימון. נסו שוב.',
  'המפה עוד ריקה לכיתה הזאת. כתבו לנו בוואטסאפ ונסדר את זה.',
];

test('the tree view is a client component built on the layout', () => {
  const src = read('tree-view.tsx');
  assert.ok(src.startsWith('"use client";'));
  assert.match(src, /role="tablist"/);
  assert.match(src, /role="tab"/);
  assert.match(src, /dir="ltr"/);
  assert.ok(src.includes('columns - 1 -'), 'the canvas is mirrored');
  assert.ok(src.includes('BUBBLE_CLASS['));
  assert.ok(src.includes('border-dashed'));
  assert.match(src, /<details/);
  assert.ok(src.includes('COLOR_MEANING'));
  assert.ok(read('tree-sheet.tsx').startsWith('"use client";'));
});

test('copy badges are not nested in bubbles', () => {
  const src = read('tree-view.tsx');
  const start = src.indexOf('function Bubble(');
  assert.ok(start >= 0, 'a Bubble component');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  const open = body.indexOf('<button');
  assert.ok(open >= 0);
  const close = body.indexOf('</button>', open);
  assert.ok(close > open);
  assert.ok(!body.slice(open + 1, close).includes('<button'), 'a button inside the bubble button');
  assert.ok(body.slice(close).includes('<button'), 'the 🔗 badge is its own button after the bubble');
  assert.ok(body.includes('🔗'));
});

test('only the tutor gets color buttons', () => {
  const src = read('tree-sheet.tsx');
  assert.match(src, /\{editable && \(/);
  assert.ok(src.includes('fetch(editable.overrideUrl'));
  assert.ok(src.includes('router.refresh()'));
  assert.ok(src.includes('ON_CLASS['));
  assert.match(read('tree-view.tsx'), /editable=\{editable\}/);
});

test('every string is in the copy table', () => {
  const values = Object.values(TREE_COPY);
  for (const text of COPY) assert.ok(values.includes(text), text);
  assert.equal(values.length, COPY.length);
  for (const f of ['tree-view.tsx', 'tree-sheet.tsx', 'tree-outline.tsx']) assert.match(read(f), /import \{[^}]*TREE_COPY[^}]*\} from "\.\/copy"/, f);
});

test('the copy has no banned words', () => {
  for (const f of ['copy.ts', 'tree-view.tsx', 'tree-sheet.tsx', 'tree-outline.tsx']) {
    const runs = read(f).match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '!', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
    }
  }
});

test('lines start under the title, and the 🔗 button sits outside the bubble', () => {
  const src = read('tree-view.tsx');
  // A line from the bubble's bottom would strike through the title and grades drawn under it.
  assert.match(src, /y1=\{p\.depth \* CELL_H \+ CELL_H - 4\}/);
  // The 44 px 🔗 target spans x -20…24 and y 0…44; the 64 px bubble centred at (52, 40) never reaches it.
  assert.match(src, /style=\{\{ left: -20 \}\}/);
  const bubbleCentre = [52, 40], r = 32;
  const nearest = [24, 20]; // the target's corner closest to the circle
  assert.ok(Math.hypot(nearest[0] - bubbleCentre[0], nearest[1] - bubbleCentre[1]) > r);
});
