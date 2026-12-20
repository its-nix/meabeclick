// The cutover runbook's commands, checked against who owns what on the VPS: the app container is uid 1000 (`node`),
// the checkout and the deploy belong to `meabeclick` (uid 1002), and root only installs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const runbook = readFileSync('docs/operations/2026-12-19-lean-loop-cutover-runbook.md', 'utf8');
const readme = readFileSync('server/README.md', 'utf8');
const step = id => { const line = runbook.split('\n').find(l => l.startsWith(`| ${id} |`)); assert.ok(line, `step ${id}`); return line; };

test('A10 hands the fixes file to the container user, so B6 can read it', () => {
  assert.match(step('A10'), /sudo chown 1000 ~\/mea-beclick\/data\/import-fixes\.json/);
});

test('A8 and D1 run git as meabeclick; only the install is root\'s', () => {
  const a8 = step('A8');
  assert.match(a8, /sudo -u meabeclick git -C \/home\/meabeclick\/mea-beclick fetch/);
  assert.match(a8, /sudo -u meabeclick git -C \/home\/meabeclick\/mea-beclick show/);
  assert.doesNotMatch(a8, /`git -C \/home/);
  assert.match(step('D1'), /git as `meabeclick`/);
});

test('rollback lists only new-site lessons and keeps the old database\'s last state', () => {
  assert.match(step('B6'), /SELECT MAX\(id\) FROM bookings/);
  const c1 = step('C1');
  assert.match(c1, /id > <B6 max id>/);
  assert.doesNotMatch(c1, /created_at > '/);
  const c2 = step('C2');
  assert.match(c2, /sudo chmod u\+w data\/results\.db/);
  assert.ok(c2.indexOf('sudo chmod u+w data/results.db') < c2.indexOf('sudo cp'), 'keep data/results.db; copying a backup over it is the fallback');
  assert.ok(c2.indexOf('use `data/results.final.db`') < c2.indexOf('the B2 backup (its'), 'results.final.db before the B2 backup');
});

test('commands on uid-1000 files use sudo', () => {
  assert.match(step('B5'), /sudo chmod a-w data\/results\.final\.db data\/results\.db/);
  assert.match(readme, /sudo bash server\/restore-db\.sh/);
  assert.doesNotMatch(readme, /^bash server\/restore-db\.sh/m);
});
