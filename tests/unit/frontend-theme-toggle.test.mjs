// The dark-mode switch lives only where people stay a while: the landing menu
// and the signed-in headers (owner, 2026-12-18). Short flows (login, booking,
// legal pages, sample game) do not show it; the saved choice still applies there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('the theme switch is rendered only in the allowed places', () => {
  const root = join(import.meta.dirname, '../..');
  const files = execFileSync('git', ['grep', '-l', '<ThemeToggle', '--', 'frontend'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean).sort();
  assert.deepEqual(files, [
    'frontend/app/_public/landing-controls.tsx',
    'frontend/components/tutor-header.tsx',
    'frontend/lib/family-ui.tsx',
  ]);
});

test('in the landing menu the switch is a plain row after the links, not a grey box above them', () => {
  const root = join(import.meta.dirname, '../..');
  const src = readFileSync(join(root, 'frontend/app/_public/landing-controls.tsx'), 'utf8');
  const links = src.indexOf('aria-label="ניווט באתר"');
  const linksEnd = src.indexOf('</nav>', links);
  const toggle = src.indexOf('<ThemeToggle />');
  assert.ok(links > 0 && linksEnd > links && toggle > linksEnd, 'switch comes after the menu links');
  const row = src.slice(src.lastIndexOf('<div', toggle), toggle);
  assert.doesNotMatch(row, /bg-muted|rounded-lg/, 'the row has no box');
});
