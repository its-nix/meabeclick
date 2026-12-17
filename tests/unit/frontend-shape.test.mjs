// Boxes are square, clickable things are fully round (owner, 2026-12-17).
// The theme sets every rounded-* size except rounded-full to 0, so a new
// clickable element written with rounded-lg would silently render square.
// This guards the theme and the shared clickable class constants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../frontend');
const read = (p) => readFileSync(join(root, p), 'utf8');

test('the theme squares every rounded size except rounded-full', () => {
  const css = read('app/globals.css');
  for (const size of ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']) {
    assert.match(css, new RegExp(`--radius-${size}:\\s*0;`), `--radius-${size} must be 0`);
  }
});

test('shared clickable class constants are fully round', () => {
  assert.match(read('components/ui/button.tsx'), /rounded-full/);
  assert.match(read('app/booking/booking-flow.tsx'), /const SELECTION = '[^']*rounded-full/);
  assert.match(read('lib/family-ui.tsx'), /export const navItem = "[^"]*rounded-full/);
  assert.match(read('app/_public/landing-controls.tsx'), /const menuLink = "[^"]*rounded-full/);
});
