import test from 'node:test';
import assert from 'node:assert/strict';
import { setUpRoot, ensureFolders } from '../../../../frontend/lib/server/drive/folders.ts';
import { IntegrityError, openIssues, sha256Hex, storeFile } from '../../../../frontend/lib/server/drive/files.ts';
import { answerFolders, libraryItemFolder } from '../../../../frontend/lib/server/drive/layout.ts';
import {
  approveVersion, ensureItem, InvalidLibraryFileError, loadGame, PersonalDetailsError, readVersion, versionsOf, writeVersion,
} from '../../../../frontend/lib/server/library/store.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { loopDb, now, count } from '../tutor/loop-fixture.mjs';
import { gameFile, homeworkFile } from './fixtures.mjs';

const names = { firstName: 'Test', lastName: 'Student' };

async function setup() {
  const s = loopDb();
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const deps = { db: s.db, drive: d.api, master: s.master, now };
  return { ...s, d, deps };
}
const item = (s, kind, slot = 't:1') => ensureItem(s.db, { kind, slot, studentId: s.studentId, bookingId: null, reportId: null }, now);
const writeGame = (s, it, change = f => f) => writeVersion(s.deps, it.id, meta => change(gameFile({ id: meta.id, version: meta.version })), { savedByTutorId: null, names });
const writeHw = (s, it, change = f => f) => writeVersion(s.deps, it.id, meta => change(homeworkFile({ id: meta.id, version: meta.version })), { savedByTutorId: s.tutorId, names });
const uploads = d => d.calls.filter(c => c.op === 'upload');

test('a version is written to its item folder with a fingerprint', async () => {
  const s = await setup();
  const it = item(s, 'game');
  assert.equal(it.code, 'game-000001');
  const v = await writeGame(s, it);
  assert.equal(v.version, 1);
  const row = s.db.prepare('SELECT * FROM drive_files WHERE id = ?').get(v.fileId);
  assert.equal(row.kind, 'game-version');
  assert.equal(row.folder_key, 'library/games/game-000001');
  assert.equal(row.name, 'game.v1.json');
  assert.equal(row.student_id, null);
  assert.equal(row.sha256, v.sha256);
  const uploaded = new TextDecoder().decode(s.d.files.get(row.drive_id).bytes);
  assert.equal(s.db.prepare('SELECT content FROM game_copies WHERE sha256 = ?').get(v.sha256).content, uploaded);
  const parsed = JSON.parse(uploaded);
  assert.equal(parsed.id, 'game-000001');
  assert.equal(parsed.version, 1);
  assert.equal(v.title, 'חיבור וכפל');
  assert.equal(v.questionCount, null);
});

test('each save is a new file', async () => {
  const s = await setup();
  const it = item(s, 'homework');
  const v1 = await writeHw(s, it);
  const v2 = await writeHw(s, it);
  assert.deepEqual([v1.version, v2.version], [1, 2]);
  assert.notEqual(v1.fileId, v2.fileId);
  assert.equal(v1.questionCount, 3);
  assert.equal(v2.savedByTutorId, s.tutorId);
  const files = [...s.d.files.values()].filter(f => !f.folder).map(f => [f.name, f.trashed]).sort();
  assert.deepEqual(files, [['homework.v1.json', false], ['homework.v2.json', false]]);
  assert.deepEqual(versionsOf(s.db, it.id).map(v => v.version), [1, 2]);
});

test('versions are immutable', async () => {
  const s = await setup();
  const v = await writeGame(s, item(s, 'game'));
  assert.throws(() => s.db.prepare("UPDATE library_versions SET sha256 = 'x'").run(), /immutable/);
  assert.throws(() => s.db.prepare('DELETE FROM library_versions').run(), /immutable/);
  assert.equal(approveVersion(s.db, v.id, { kind: 'system' }, now), true);
  assert.equal(approveVersion(s.db, v.id, { kind: 'system' }, now), false);
  assert.throws(() => s.db.prepare('UPDATE library_versions SET approved_at = NULL').run(), /immutable/);
});

test('a file naming the student is never written', async () => {
  const s = await setup();
  const it = item(s, 'homework');
  await assert.rejects(writeHw(s, it, f => { f.questions[0].prompt = 'Test Student קנה 3 עטים'; return f; }), PersonalDetailsError);
  assert.equal(uploads(s.d).length, 0);
  assert.equal(count(s.db, 'library_versions'), 0);
});

test('an invalid file is never written', async () => {
  const s = await setup();
  const it = item(s, 'homework');
  await assert.rejects(writeHw(s, it, f => { f.questions[0].prompt = 'פתרו $x$'; return f; }), e => e instanceof InvalidLibraryFileError && e.problems.length > 0);
  assert.equal(uploads(s.d).length, 0);
});

test('two saves at once get different version numbers', async () => {
  const s = await setup();
  const it = item(s, 'homework');
  const vs = await Promise.all([writeHw(s, it), writeHw(s, it)]);
  assert.deepEqual(vs.map(v => v.version).sort(), [1, 2]);
});

test('a retry trashes a half-written version', async () => {
  const s = await setup();
  const it = item(s, 'game');
  await ensureFolders(s.db, s.d.api, [libraryItemFolder('game', it.code)], now);
  const left = await storeFile(s.db, s.d.api, {
    folderKey: `library/games/${it.code}`, name: 'game.v1.json', kind: 'game-version', mimeType: 'application/json', bytes: new Uint8Array([1]),
  }, now);
  const v = await writeGame(s, it);
  assert.equal(v.version, 1);
  assert.equal(s.d.files.get(left.driveId).trashed, true);
  assert.ok(s.db.prepare('SELECT trashed_at FROM drive_files WHERE id = ?').get(left.id).trashed_at);
});

test('a changed homework file is not shown and is reported', async () => {
  const s = await setup();
  const v = await writeHw(s, item(s, 'homework'));
  const driveId = s.db.prepare('SELECT drive_id FROM drive_files WHERE id = ?').get(v.fileId).drive_id;
  assert.equal((await readVersion(s.deps, v.id)).questions.length, 3);
  s.d.files.get(driveId).bytes = new TextEncoder().encode('{"changed":true}');
  await assert.rejects(readVersion(s.deps, v.id), IntegrityError);
  assert.deepEqual(openIssues(s.db).map(i => [i.fileId, i.problem]), [[v.fileId, 'changed']]);
});

test('a game plays from its copy, and a copy that does not match its fingerprint is refused', async () => {
  const s = await setup();
  const v = await writeGame(s, item(s, 'game'));
  assert.equal((await loadGame({ ...s.deps, drive: null }, v.id)).id, 'game-000001');
  s.db.prepare("UPDATE game_copies SET content = content || ' '").run();
  assert.equal(await loadGame({ ...s.deps, drive: null }, v.id), null);
  assert.equal((await loadGame(s.deps, v.id)).content.rounds.length, 10);
  const copy = s.db.prepare('SELECT content FROM game_copies WHERE sha256 = ?').get(v.sha256).content;
  assert.equal(sha256Hex(new TextEncoder().encode(copy)), v.sha256);
});

test('layout keys are the spec\'s', () => {
  assert.deepEqual(libraryItemFolder('homework', 'hw-000123'), { key: 'library/homework/hw-000123', name: 'hw-000123', parent: 'library/homework' });
  assert.deepEqual(libraryItemFolder('game', 'game-000001'), { key: 'library/games/game-000001', name: 'game-000001', parent: 'library/games' });
  const f = answerFolders({ id: 42, firstName: 'Test', lastName: 'Student' }, 'hw-000123');
  assert.deepEqual(f.at(-1), { key: 'students/s42/homework-answers/hw-000123', name: 'hw-000123', parent: 'students/s42/homework-answers' });
  assert.equal(f[0].key, 'students/s42');
});
