// The tree's five colors: tokens in light and dark, their contrast, and the one module that holds their classes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUBBLE_CLASS, COLOR_MEANING, COLOR_NAME, DOT_CLASS, ON_CLASS } from '../../../frontend/lib/tree/color-classes.ts';

const FRONTEND = fileURLToPath(new URL('../../../frontend/', import.meta.url));
const CSS = readFileSync(join(FRONTEND, 'app/globals.css'), 'utf8');
const COLORS = ['gray', 'white', 'yellow', 'red', 'green'];

/** The custom properties of the first block that starts with this selector. */
function block(selector) {
  const at = CSS.indexOf(`${selector} {`);
  assert.ok(at >= 0, `no ${selector} block`);
  const body = CSS.slice(at, CSS.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
}

const channel = v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `not a #rrggbb color: ${hex}`);
  const [r, g, b] = [0, 2, 4].map(i => channel(parseInt(m[1].slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('every tree color is visible in both themes', () => {
  const light = block(':root');
  const dark = { ...light, ...block(':root[data-theme="dark"]') };
  for (const [theme, vars] of [['light', light], ['dark', dark]]) {
    for (const c of COLORS) {
      const fill = vars[`--tree-${c}`], ink = vars[`--tree-${c}-ink`], edge = vars[`--tree-${c}-edge`];
      assert.ok(fill && ink && edge, `${theme} ${c}: missing a token`);
      assert.ok(contrast(ink, fill) >= 4.5, `${theme} ${c}: ink on fill ${contrast(ink, fill).toFixed(2)}`);
      for (const surface of ['--background', '--card']) {
        assert.ok(contrast(edge, vars[surface]) >= 3, `${theme} ${c}: edge on ${surface} ${contrast(edge, vars[surface]).toFixed(2)}`);
      }
    }
  }
});

test('the tokens reach Tailwind', () => {
  const theme = block('@theme inline');
  for (const c of COLORS) {
    assert.equal(theme[`--color-tree-${c}`], `var(--tree-${c})`);
    assert.equal(theme[`--color-tree-${c}-ink`], `var(--tree-${c}-ink)`);
    assert.equal(theme[`--color-tree-${c}-edge`], `var(--tree-${c}-edge)`);
  }
});

test('every color has a name, a meaning and a class', () => {
  for (const table of [COLOR_NAME, COLOR_MEANING, BUBBLE_CLASS, DOT_CLASS]) assert.deepEqual(Object.keys(table).sort(), [...COLORS].sort());
  for (const c of COLORS) assert.match(BUBBLE_CLASS[c], new RegExp(`\\bbg-tree-${c}\\b`));
  assert.deepEqual(Object.keys(ON_CLASS).sort(), ['green', 'red', 'white', 'yellow']);
  assert.deepEqual(COLOR_NAME, { gray: 'אפור', white: 'לבן', yellow: 'צהוב', red: 'אדום', green: 'ירוק' });
  assert.deepEqual(COLOR_MEANING, {
    white: 'לבן: לפי הכיתה, מניחים שזה כבר ידוע',
    yellow: 'צהוב: נלמד בשיעור, עוד לא נבדק',
    red: 'אדום: עוד קשה, נחזור על זה',
    green: 'ירוק: הובן',
    gray: 'אפור: עוד לא בתכנית לכיתה הזאת',
  });
});

function tsxUnder(dir) {
  let out = [];
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(tsxUnder(path));
    else if (path.endsWith('.tsx')) out.push(path);
  }
  return out;
}

test('no page paints tree colors from the palette', () => {
  const files = ['app/tutor', 'app/student', 'app/practice', 'components/tree'].flatMap(d => tsxUnder(join(FRONTEND, d)));
  assert.ok(files.length > 0);
  for (const f of files) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /\b(bg|border|text)-(yellow|red|green|zinc)-\d{2,3}\b/, f);
  }
});
