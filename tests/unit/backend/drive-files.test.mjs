import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { ensureFolders, setUpRoot } from '../../../frontend/lib/server/drive/folders.ts';
import { lessonFolders, studentFolders } from '../../../frontend/lib/server/drive/layout.ts';
import {
  getStoredFile, IntegrityError, moveStoredFile, openIssues, readStoredFile, sha256Hex, storeFile, trashStoredFile,
} from '../../../frontend/lib/server/drive/files.ts';
import { fakeDrive } from './drive-fake.mjs';
import { NOW, seedStudent } from './helpers.mjs';

const now = new Date(NOW);
const hello = new TextEncoder().encode('hello');

async function setup() {
  const db = openDatabase(':memory:');
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  return { db, d };
}

const put = (db, api, extra = {}) =>
  storeFile(db, api, { folderKey: 'inbox/booking-files', name: 'a.txt', kind: 'family-file', mimeType: 'text/plain', bytes: hello, ...extra }, now);

test('a stored file has a row with its fingerprint', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  assert.equal(f.sha256, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  assert.equal(sha256Hex(hello), f.sha256);
  assert.equal(f.size, 5);
  assert.equal(f.folderKey, 'inbox/booking-files');
  assert.equal(f.kind, 'family-file');
  assert.equal(f.studentId, null);
  assert.equal(f.trashedAt, null);
  assert.deepEqual(getStoredFile(db, f.id), f);
  const up = d.calls.find(c => c.op === 'upload');
  assert.deepEqual(up.appProperties, { meabeclick: 'v1', meabeclickKind: 'family-file' });
});

test('a file read back is checked', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  const r = await readStoredFile(db, d.api, f.id, now);
  assert.deepEqual([...r.bytes], [...hello]);
  assert.equal(r.file.id, f.id);
});

test('a changed file is refused and reported once', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  d.files.get(f.driveId).bytes = new TextEncoder().encode('hellO');
  for (let i = 0; i < 2; i++) {
    await assert.rejects(readStoredFile(db, d.api, f.id, now), e => e instanceof IntegrityError && e.problem === 'changed' && e.fileId === f.id);
  }
  assert.deepEqual(openIssues(db).map(i => [i.fileId, i.problem]), [[f.id, 'changed']]);
  d.files.get(f.driveId).bytes = hello;
  await readStoredFile(db, d.api, f.id, now);
  assert.deepEqual(openIssues(db), []);
});

test('a deleted file is refused and reported', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  d.files.delete(f.driveId);
  await assert.rejects(readStoredFile(db, d.api, f.id, now), e => e instanceof IntegrityError && e.problem === 'missing');
  assert.deepEqual(openIssues(db).map(i => i.problem), ['missing']);
});

test('other Drive failures are not reported as tampering', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  d.fail.download = 'network';
  await assert.rejects(readStoredFile(db, d.api, f.id, now), { code: 'network' });
  assert.deepEqual(openIssues(db), []);
});

test('a failed insert trashes the upload', async () => {
  const { db, d } = await setup();
  await assert.rejects(put(db, d.api, { folderKey: 'nope' }), /no folder nope/);
  assert.equal(d.calls.filter(c => c.op === 'upload').length, 0);

  const first = await put(db, d.api);
  d.api.nextId = () => first.driveId; // Drive hands back an id the registry already holds
  await assert.rejects(put(db, d.api), /UNIQUE/);
  assert.deepEqual(d.calls.filter(c => c.op === 'trash').map(c => c.id), [first.driveId]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drive_files').get().n, 1);
});

test('a moved file follows its folder and student', async () => {
  const { db, d } = await setup();
  const sid = seedStudent(db, { grade: 8 });
  await ensureFolders(db, d.api, [...studentFolders({ id: sid, firstName: 'Test', lastName: 'Student' }), ...lessonFolders(sid, 2, '2026-12-18')], now);
  const f = await put(db, d.api);
  const key = `students/s${sid}/lessons/b2/family-files`;
  await moveStoredFile(db, d.api, f.id, key, sid);
  const moved = getStoredFile(db, f.id);
  assert.equal(moved.folderKey, key);
  assert.equal(moved.studentId, sid);
  const mv = d.calls.find(c => c.op === 'move');
  assert.equal(mv.id, f.driveId);
});

test('a trashed file is never read', async () => {
  const { db, d } = await setup();
  const f = await put(db, d.api);
  await trashStoredFile(db, d.api, f.id, now);
  assert.equal(getStoredFile(db, f.id).trashedAt, NOW);
  await assert.rejects(readStoredFile(db, d.api, f.id, now), new RegExp(`trashed file ${f.id}`));
});
