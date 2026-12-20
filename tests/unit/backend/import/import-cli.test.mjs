// The import's command line: exit codes, a read-only source, and nothing personal in what it prints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PII, oldDatabase } from './old-db-fixture.mjs';

function setup(spec) {
  const dir = mkdtempSync(join(tmpdir(), 'import-cli-'));
  const from = join(dir, 'old.db'), target = join(dir, 'new.db');
  oldDatabase(spec).exec(`VACUUM INTO '${from}'`);
  return { dir, from, target };
}
const cli = (s, ...args) => spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/import-old-db.mjs', ...args], {
  encoding: 'utf8', env: { ...process.env, MEABECLICK_DB_PATH: s.target, DATA_DIR: s.dir },
});
const students = path => { const db = new DatabaseSync(path, { readOnly: true }); try { return Number(db.prepare('SELECT COUNT(*) AS n FROM students').get().n); } finally { db.close(); } };
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

test('a dry run exits 0 and writes nothing', t => {
  const s = setup(); t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const r = cli(s, '--from', s.from, '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.written, false);
  assert.equal(report.counts.students, 3);
  assert.equal(students(s.target), 0);
});

test('a real run exits 0 and writes', t => {
  const s = setup(); t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const r = cli(s, '--from', s.from);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).written, true);
  assert.equal(students(s.target), 3);
});

test('a blocking problem exits 2', t => {
  const s = setup({ extra: db => db.exec("UPDATE students_v2 SET name = 'Danatestname' WHERE id = 1") });
  t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const r = cli(s, '--from', s.from);
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).blocking, [{ code: 'student-name', oldId: 1 }]);
  assert.equal(students(s.target), 0);
});

test('a fixes file clears a blocking problem', t => {
  const s = setup({ extra: db => db.exec("UPDATE students_v2 SET name = 'Danatestname' WHERE id = 1") });
  t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const fixes = join(s.dir, 'import-fixes.json');
  writeFileSync(fixes, JSON.stringify({ students: { 1: { firstName: 'Dana', lastName: 'Testname' } } }), { mode: 0o600 });
  const r = cli(s, '--from', s.from, '--fixes', fixes);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(students(s.target), 3);
});

test('the import never prints a name, email or phone', t => {
  const s = setup(); t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const runs = [cli(s, '--from', s.from, '--dry-run'), cli(s, '--from', s.from), cli(s, '--from', s.from)];
  assert.deepEqual(runs.map(r => r.status), [0, 0, 1]);
  const bad = setup({ extra: db => db.exec("UPDATE students_v2 SET name = 'Danatestname' WHERE id = 1; UPDATE payments SET amount_agorot = 0 WHERE id = 3") });
  t.after(() => rmSync(bad.dir, { recursive: true, force: true }));
  runs.push(cli(bad, '--from', bad.from, '--fixes', join(bad.dir, 'missing.json')), cli(bad, '--from', join(bad.dir, 'nope.db')));
  const out = runs.map(r => r.stdout + r.stderr).join('\n');
  for (const p of [...PII, 'Danatestname', bad.dir, s.dir]) assert.ok(!out.includes(p), `output contains ${p}`);
  assert.match(runs[2].stderr, /target is not empty/);
});

test('the source is opened read-only', t => {
  const s = setup(); t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const before = sha(s.from);
  assert.equal(cli(s, '--from', s.from).status, 0);
  assert.equal(sha(s.from), before);
});

test('--help prints the usage and exits 0; bad arguments exit 1', () => {
  const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/import-old-db.mjs', '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /usage: node scripts\/backend\/import-old-db\.mjs --from <old\.db> \[--fixes <file>\] \[--dry-run\]/);
  const bad = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/import-old-db.mjs'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /usage/);
});

test('a fix with an unknown tutor role is named, not withheld', t => {
  const s = setup();
  t.after(() => rmSync(s.dir, { recursive: true, force: true }));
  const fixes = join(s.dir, 'import-fixes.json');
  writeFileSync(fixes, JSON.stringify({ tutors: { 2: { role: 'boss' } } }), { mode: 0o600 });
  const r = cli(s, '--from', s.from, '--fixes', fixes, '--dry-run');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /the fix for tutor 2 has an unknown role/);
});
