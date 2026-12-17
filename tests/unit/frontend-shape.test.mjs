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

test('menus and filters are bare round links, with no rectangle around the group', () => {
  const groupLine = (file, label) => {
    const line = read(file).split('\n').find((l) => l.includes(label));
    assert.ok(line, `${label} not found in ${file}`);
    return line;
  };
  const groups = [
    groupLine('app/page.tsx', 'aria-label="ניווט מהיר"'),
    groupLine('components/tutor-header.tsx', 'aria-label="ניווט ראשי"'),
    groupLine('app/app/marketing/page.tsx', 'aria-label="טווח זמן"'),
    groupLine('app/app/students/[code]/record-payments.tsx', 'aria-label="סינון חיובים"'),
  ];
  for (const line of groups) assert.doesNotMatch(line, /\bborder\b|bg-muted|rounded-lg/, line);
});

test('profile photos are round', () => {
  const line = read('app/_public/landing-controls.tsx').split('\n').find((l) => l.includes('src={tutor.photo}'));
  assert.match(line, /rounded-full/);
});

test('with no group background, hover and active states use a visible fill', () => {
  // The header is bg-card, so a bg-card hover/active fill would be invisible.
  const tutorLinks = read('components/tutor-header.tsx').split('\n').find((l) => l.includes('aria-current={id === section'));
  assert.match(tutorLinks, /md:hover:bg-muted/);
  assert.match(tutorLinks, /md:aria-\[current=page\]:bg-secondary/);
  assert.doesNotMatch(tutorLinks, /md:hover:bg-card|md:aria-\[current=page\]:bg-card/);
  assert.match(tutorLinks, /md:aria-\[current=page\]:ring-primary(?![\/\w-])/); // visible in light and dark
  const landing = read('app/page.tsx').split('\n').filter((l) => /href="#(features-showcase|pricing|how-it-works)"/.test(l));
  assert.equal(landing.length, 3);
  for (const line of landing) {
    assert.match(line, /rounded-full/);
    assert.match(line, /hover:bg-secondary/);
    assert.doesNotMatch(line, /hover:bg-card/);
  }
});
