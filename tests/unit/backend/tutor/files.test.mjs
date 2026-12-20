// Files are read from Drive by the server for a signed-in, authorized user; a booking's files download as one ZIP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { zipStored } from '../../../../frontend/lib/server/files/zip.ts';
import { fileAccess, serveBookingFiles, serveFile } from '../../../../frontend/lib/server/files/serve.ts';
import { ensureFolders, setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { getStoredFile, openIssues, storeFile } from '../../../../frontend/lib/server/drive/files.ts';
import { lessonFolders, studentFolders } from '../../../../frontend/lib/server/drive/layout.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { addBooking, addStudent, HOUR, loopDb, now } from './loop-fixture.mjs';

const enc = s => new TextEncoder().encode(s);
const pdf = enc('%PDF-1.7\nnotes\n');

/** Every local file header in a ZIP: its CRC, sizes, name and data. */
function readZip(bytes) {
  const b = Buffer.from(bytes);
  const out = [];
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const flags = b.readUInt16LE(i + 6), method = b.readUInt16LE(i + 8), crc = b.readUInt32LE(i + 14);
    const size = b.readUInt32LE(i + 18), nameLen = b.readUInt16LE(i + 26), extraLen = b.readUInt16LE(i + 28);
    const name = b.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const data = b.subarray(i + 30 + nameLen + extraLen, i + 30 + nameLen + extraLen + size);
    out.push({ flags, method, crc, size, name, data });
    i += 30 + nameLen + extraLen + size;
  }
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  return { entries: out, total: b.readUInt16LE(eocd + 10), cdOffset: b.readUInt32LE(eocd + 16), cdStart: i };
}

async function setup() {
  const s = loopDb();
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const siblingId = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Sib', lastName: 'Ling' });
  const deps = { db: s.db, drive: () => d.api, now: () => now };
  const lessonOf = async (studentId, bookingId) => {
    const st = { id: studentId, firstName: 'x', lastName: 'y' };
    await ensureFolders(s.db, d.api, [...studentFolders(st), ...lessonFolders(studentId, bookingId, '2026-12-19')], now);
    return `students/s${studentId}/lessons/b${bookingId}`;
  };
  const put = (folderKey, name, kind, studentId, bytes = pdf, mimeType = 'application/pdf') =>
    storeFile(s.db, d.api, { folderKey, name, kind, mimeType, bytes, studentId }, now);
  const bookingA = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR });
  const bookingB = addBooking(s.db, { studentId: siblingId, tutorId: s.tutorId, startMs: -HOUR });
  const lessonA = await lessonOf(s.studentId, bookingA), lessonB = await lessonOf(siblingId, bookingB);
  const notesA = await put(lessonA, 'lesson-notes.pdf', 'lesson-notes', s.studentId);
  const notesB = await put(lessonB, 'lesson-notes.pdf', 'lesson-notes', siblingId);
  const familyA = await put(`${lessonA}/family-files`, 'page.jpg', 'family-file', s.studentId, enc('jpeg-bytes'), 'image/jpeg');
  const game = await put('library/games', 'game.json', 'game-version', null, enc('{}'), 'application/json');
  const backup = await put('backups', 'db.gz', 'backup', null, enc('gz'), 'application/gzip');
  const family = { kind: 'family', email: 'parent@example.com', studentId: s.studentId, isPayer: true };
  const tutorOf = t => ({ kind: 'tutor', tutor: t });
  return { ...s, d, deps, siblingId, bookingA, lessonA, notesA, notesB, familyA, game, backup, family, tutorOf, put };
}

test('the ZIP holds every file intact', () => {
  const a = enc('%PDF-1.7 a'), j1 = enc('jpeg one'), j2 = enc('jpeg two');
  const zip = zipStored([{ name: 'a.pdf', bytes: a }, { name: 'תמונה.jpg', bytes: j1 }, { name: 'תמונה.jpg', bytes: j2 }], new Date('2026-12-19T10:00:00.000Z'));
  assert.deepEqual([...zip.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const z = readZip(zip);
  assert.equal(z.total, 3);
  assert.equal(z.cdOffset, z.cdStart);
  assert.deepEqual(z.entries.map(e => e.name), ['a.pdf', 'תמונה.jpg', 'תמונה (2).jpg']);
  for (const [e, bytes] of z.entries.map((e, i) => [e, [a, j1, j2][i]])) {
    assert.equal(e.method, 0);
    assert.equal(e.flags & 0x0800, 0x0800);
    assert.equal(e.crc, zlib.crc32(bytes));
    assert.deepEqual(new Uint8Array(e.data), bytes);
  }
  const names = zipStored([{ name: 'a', bytes: a }, { name: 'a', bytes: a }, { name: 'a (2)', bytes: a }], new Date());
  assert.deepEqual(readZip(names).entries.map(e => e.name), ['a', 'a (2)', 'a (2) (2)']);
});

test('a family sees only its own student\'s lesson notes', async () => {
  const { deps, family, notesA, notesB, familyA, game } = await setup();
  const ok = await serveFile(deps, family, notesA.id);
  assert.equal(ok.status, 200);
  assert.ok(ok.headers.get('content-disposition').startsWith('inline'));
  assert.equal(ok.headers.get('content-disposition'), "inline; filename*=UTF-8''lesson-notes.pdf");
  assert.equal(ok.headers.get('content-type'), 'application/pdf');
  assert.equal(ok.headers.get('content-length'), String(pdf.byteLength));
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('content-security-policy'), null);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), pdf);
  for (const id of [notesB.id, familyA.id, game.id]) {
    const r = await serveFile(deps, family, id);
    assert.equal(r.status, 403, String(id));
    assert.equal(await r.text(), 'אין לכם גישה לקובץ הזה.');
  }
  assert.equal((await serveFile(deps, { ...family, studentId: null }, notesA.id)).status, 403);
  assert.equal((await serveFile(deps, null, notesA.id)).status, 403);
});

test('a tutor sees only their own students\' files', async () => {
  const { deps, tutor, other, owner, tutorOf, notesA, familyA, game, backup } = await setup();
  assert.equal((await serveFile(deps, tutorOf(tutor), notesA.id)).status, 200);
  const img = await serveFile(deps, tutorOf(tutor), familyA.id);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-security-policy'), 'sandbox');
  assert.ok(img.headers.get('content-disposition').startsWith('inline'));
  assert.equal((await serveFile(deps, tutorOf(other), notesA.id)).status, 403);
  assert.equal((await serveFile(deps, tutorOf(owner), notesA.id)).status, 200);
  assert.equal((await serveFile(deps, tutorOf(tutor), game.id)).status, 403);
  const json = await serveFile(deps, tutorOf(owner), game.id);
  assert.equal(json.status, 200);
  assert.ok(json.headers.get('content-disposition').startsWith('attachment'));
  for (const t of [tutor, other, owner]) assert.equal((await serveFile(deps, tutorOf(t), backup.id)).status, 403);
});

test('a tutor who teaches one of the student\'s lessons sees that student\'s files', async () => {
  const { deps, other, tutorOf, notesA, db, studentId, otherId } = await setup();
  assert.equal((await serveFile(deps, tutorOf(other), notesA.id)).status, 403);
  addBooking(db, { studentId, tutorId: otherId, startMs: HOUR });
  assert.equal((await serveFile(deps, tutorOf(other), notesA.id)).status, 200);
});

test('unknown, trashed and Drive-less files', async () => {
  const { db, deps, tutor, tutorOf, notesA } = await setup();
  const missing = await serveFile(deps, tutorOf(tutor), 999);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'הקובץ לא נמצא.');
  const noDrive = await serveFile({ ...deps, drive: () => null }, tutorOf(tutor), notesA.id);
  assert.equal(noDrive.status, 503);
  assert.equal(await noDrive.text(), 'הקבצים לא זמינים כרגע, כי האתר לא מחובר ל־Drive. נסו שוב בעוד כמה דקות.');
  db.prepare('UPDATE drive_files SET trashed_at = ? WHERE id = ?').run(now.toISOString(), notesA.id);
  assert.equal(fileAccess(db, tutorOf(tutor), getStoredFile(db, notesA.id)), 'not-found');
  assert.equal(fileAccess(db, tutorOf(tutor), null), 'not-found');
  assert.equal((await serveFile(deps, tutorOf(tutor), notesA.id)).status, 404);
});

test('a changed file is not served', async () => {
  const { d, deps, tutor, tutorOf, notesA } = await setup();
  d.files.get(notesA.driveId).bytes = enc('%PDF-1.7\nedited in Drive\n');
  const r = await serveFile(deps, tutorOf(tutor), notesA.id);
  assert.equal(r.status, 409);
  assert.equal(await r.text(), 'הקובץ שונה או נמחק ב־Drive, ולכן אנחנו לא מציגים אותו. כתבו לנו בוואטסאפ ונשלח אותו שוב.');
  assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(openIssues(deps.db).length, 1);
});

test('a file name with Hebrew and quotes is encoded for the header', async () => {
  const { deps, tutor, tutorOf, put, lessonA, studentId } = await setup();
  const f = await put(`${lessonA}/family-files`, "דף (1)'s.pdf", 'family-file', studentId);
  const r = await serveFile(deps, tutorOf(tutor), f.id);
  assert.equal(r.headers.get('content-disposition'),
    "inline; filename*=UTF-8''%D7%93%D7%A3%20%281%29%27s.pdf");
});

test('a booking\'s files download as one ZIP', async () => {
  const { d, deps, tutor, other, owner, family, tutorOf, put, lessonA, bookingA, studentId, familyA } = await setup();
  await put(`${lessonA}/family-files`, 'work.pdf', 'family-file', studentId);
  const r = await serveBookingFiles(deps, tutorOf(tutor), bookingA);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  assert.equal(r.headers.get('content-disposition'), "attachment; filename*=UTF-8''family-files-b" + bookingA + '.zip');
  assert.equal(r.headers.get('x-files-skipped'), '0');
  const z = readZip(new Uint8Array(await r.arrayBuffer()));
  assert.deepEqual(z.entries.map(e => e.name), ['page.jpg', 'work.pdf']);
  assert.equal((await serveBookingFiles(deps, tutorOf(owner), bookingA)).status, 200);
  assert.equal((await serveBookingFiles(deps, tutorOf(other), bookingA)).status, 403);
  assert.equal((await serveBookingFiles(deps, family, bookingA)).status, 403);
  assert.equal((await serveBookingFiles(deps, null, bookingA)).status, 403);
  assert.equal((await serveBookingFiles(deps, tutorOf(tutor), 999)).status, 404);

  d.files.get(familyA.driveId).bytes = enc('changed');
  const partial = await serveBookingFiles(deps, tutorOf(tutor), bookingA);
  assert.equal(partial.status, 200);
  assert.equal(partial.headers.get('x-files-skipped'), '1');
  assert.deepEqual(readZip(new Uint8Array(await partial.arrayBuffer())).entries.map(e => e.name), ['work.pdf']);
});

test('a booking without files has nothing to download', async () => {
  const { db, deps, tutor, tutorOf, studentId, tutorId } = await setup();
  const empty = addBooking(db, { studentId, tutorId, startMs: HOUR });
  assert.equal((await serveBookingFiles(deps, tutorOf(tutor), empty)).status, 404);
});
