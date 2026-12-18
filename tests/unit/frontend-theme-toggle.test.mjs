// The dark-mode switch lives only where people stay a while: the landing menu
// and the signed-in headers (owner, 2026-12-18). Short flows (login, booking,
// legal pages, sample game) do not show it; the saved choice still applies there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
