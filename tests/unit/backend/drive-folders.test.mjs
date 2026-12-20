import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { FIXED_FOLDERS, folderName, lessonFolders, libraryItemId, studentFolders } from '../../../frontend/lib/server/drive/layout.ts';
import { ensureFolders, folderId, setUpRoot, shareWithTutors } from '../../../frontend/lib/server/drive/folders.ts';
import { fakeDrive } from './drive-fake.mjs';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const db0 = () => openDatabase(':memory:');
const folders = calls => calls.filter(c => c.op === 'createFolder');

test('the fixed layout is created once', async () => {
  const db = db0();
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const made = folders(d.calls);
  assert.equal(made.length, 8);
  assert.equal(FIXED_FOLDERS.length, 8);
  assert.equal(made[0].name, 'MeaBeclick');
  assert.equal(made[0].parentId, null);
  assert.deepEqual(made[0].appProperties, { meabeclick: 'v1', meabeclickKey: 'root' });
  const booking = made.find(c => c.appProperties.meabeclickKey === 'inbox/booking-files');
  assert.equal(booking.name, 'booking-files');
  assert.equal(booking.parentId, folderId(db, 'inbox'));
  assert.deepEqual(FIXED_FOLDERS.map(f => f.key), ['root', 'library', 'library/homework', 'library/games', 'students', 'inbox', 'inbox/booking-files', 'backups']);
  await setUpRoot(db, d.api, now);
  assert.equal(folders(d.calls).length, 8);
});

test("a student's folders carry the spec's names", () => {
  const s = studentFolders({ id: 42, firstName: ' Dana ', lastName: 'Cohen' });
  assert.deepEqual(s, [
    { key: 'students/s42', name: 'Dana Cohen (s42)', parent: 'students' },
    { key: 'students/s42/lessons', name: 'lessons', parent: 'students/s42' },
    { key: 'students/s42/homework-answers', name: 'homework-answers', parent: 'students/s42' },
  ]);
  assert.deepEqual(lessonFolders(42, 123, '2026-12-18'), [
    { key: 'students/s42/lessons/b123', name: '2026-12-18 b123', parent: 'students/s42/lessons' },
    { key: 'students/s42/lessons/b123/family-files', name: 'family-files', parent: 'students/s42/lessons/b123' },
  ]);
  assert.equal(folderName('  a \n  b  '), 'a b');
  assert.equal(folderName('x'.repeat(150)).length, 100);
});

test('two calls for the same folder create it once', async () => {
  const db = db0();
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const specs = studentFolders({ id: 7, firstName: 'Noa', lastName: 'Levi' });
  const [a, b] = await Promise.all([ensureFolders(db, d.api, specs, now), ensureFolders(db, d.api, specs, now)]);
  assert.equal(a, b);
  const keys = folders(d.calls).map(c => c.appProperties.meabeclickKey);
  for (const s of specs) assert.equal(keys.filter(k => k === s.key).length, 1, s.key);
  assert.equal(a, folderId(db, 'students/s7/homework-answers'));
});

test('a failed creation can be tried again', async () => {
  const db = db0();
  const d = fakeDrive();
  d.fail.createFolder = 'network';
  await assert.rejects(setUpRoot(db, d.api, now), { code: 'network' });
  await setUpRoot(db, d.api, now);
  assert.ok(folderId(db, 'backups'));
});

test('a folder needs its parent', async () => {
  const db = db0();
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  await assert.rejects(ensureFolders(db, d.api, lessonFolders(1, 2, '2026-12-18'), now), /no parent folder students\/s1\/lessons/);
});

// A second owner is not the Drive account: she cannot see the folder unless it is shared with her too.
test('the root is shared as viewer with every active tutor except the Drive account, once', async () => {
  const db = db0();
  for (const [email, role, active] of [['owner@example.com', 'owner', 1], ['nikol@example.com', 'owner', 1], ['gone@example.com', 'tutor', 0]]) {
    db.prepare('INSERT INTO tutors (email, name, role, active, created_at) VALUES (?, ?, ?, ?, ?)').run(email, email, role, active, NOW);
  }
  // The Drive account is the first owner's.
  db.prepare("INSERT INTO drive_connection (id, google_email, client_id, sealed_token, connected_by, connected_at, status, checked_at) VALUES (1, 'owner@example.com', 'c', 's', 1, ?, 'ok', ?)").run(NOW, NOW);
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const shares = d.calls.filter(c => c.op === 'share');
  assert.deepEqual(shares.map(s => [s.id, s.email]), [[folderId(db, 'root'), 'nikol@example.com']]);
  assert.deepEqual(await shareWithTutors(db, d.api, 'owner@example.com', now), []);
  assert.equal(d.calls.filter(c => c.op === 'share').length, 1);
});

test('a share that fails is tried again next time', async () => {
  const db = db0();
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('nikol@example.com', 'N', 'tutor', ?)").run(NOW);
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  d.calls.length = 0;
  db.prepare('DELETE FROM drive_shares').run();
  d.fail.share = 'permissions';
  assert.deepEqual(await shareWithTutors(db, d.api, 'owner@example.com', now), []);
  assert.deepEqual(await shareWithTutors(db, d.api, 'owner@example.com', now), ['nikol@example.com']);
});

test('library ids are zero-padded', () => {
  assert.equal(libraryItemId('homework', 123), 'hw-000123');
  assert.equal(libraryItemId('game', 4567), 'game-004567');
});
