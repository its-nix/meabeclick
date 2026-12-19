// Booking file uploads: what a file is, who may attach it, how it reaches Drive
// and the student's folder. Google is faked at the central Drive client, as in
// the other central-drive tests.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provider, config } from '../central-drive-fixture.mjs';

const suite = await mkdtemp(join(tmpdir(), 'booking-files-'));
process.env.DB_PATH = join(suite, 'records.db');
process.env.SESSION_SECRET = 'booking-files-test-secret';
after(async () => {
  (await import('../../src/lib/server/db.ts')).handle().close();
  await rm(suite, { recursive: true, force: true });
});

const { BOOKING_FILES, BOOKING_FILE_MESSAGES } = await import('../../frontend/lib/shared/booking-files.ts');
const { sniffBookingFile, safeFileName } = await import('../../src/lib/server/booking-files/sniff.ts');
const { signFileToken, verifyFileToken } = await import('../../src/lib/server/booking-files/token.ts');
const limits = await import('../../src/lib/server/booking-files/rate-limit.ts');
const store = await import('../../src/lib/server/booking-files/store.ts');
const { centralDriveApi } = await import('../../src/lib/server/central-drive/api.ts');
const E = await import('../../src/lib/server/entities.ts');
const { handle } = await import('../../src/lib/server/db.ts');

// ── type sniffing ──────────────────────────────────────────────────────────
function zip(names) {
  const parts = [], central = [];
  let offset = 0;
  for (const name of names) {
    const n = Buffer.from(name), local = Buffer.alloc(30 + n.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26); n.copy(local, 30);
    const entry = Buffer.alloc(46 + n.length);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(offset, 42); n.copy(entry, 46);
    parts.push(local); central.push(entry); offset += local.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
const samples = {
  pdf: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF'),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  heic: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(12)]),
  docx: zip(['[Content_Types].xml', 'word/document.xml', '_rels/.rels']),
};

test('each accepted type is recognised from its first bytes alone', () => {
  for (const [kind, bytes] of Object.entries(samples)) assert.equal(sniffBookingFile(bytes)?.kind, kind, kind);
  assert.equal(sniffBookingFile(samples.jpeg).mime, 'image/jpeg');
  assert.equal(sniffBookingFile(samples.docx).extension, 'docx');
});

test('a PDF starts with its marker; only a byte-order mark or white space may come first, and the other signatures win', () => {
  assert.equal(sniffBookingFile(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), samples.pdf]))?.kind, 'pdf', 'a BOM');
  assert.equal(sniffBookingFile(Buffer.concat([Buffer.from(' \r\n\t'), samples.pdf]))?.kind, 'pdf', 'white space');
  assert.equal(sniffBookingFile(Buffer.concat([samples.jpeg, Buffer.from('%PDF-1.4')]))?.kind, 'jpeg');
});

test('the name and the declared type never matter: only content is accepted', () => {
  const refused = {
    'a script': Buffer.from('#!/bin/sh\nrm -rf /\n'),
    'an executable': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]),
    'html': Buffer.from('<!doctype html><script>alert(1)</script>'),
    'a zip that is not a Word file': zip(['readme.txt', 'payload.exe']),
    'a zip with a body but no content types': zip(['word/document.xml']),
    'a macro-enabled Word file': zip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin']),
    'a macro-enabled Word file with the name in another case': zip(['[Content_Types].xml', 'word/document.xml', 'Word/VBAProject.bin']),
    'a macro-enabled Word file with the part in another directory': zip(['[Content_Types].xml', 'word/document.xml', 'customUI/vbaProject.bin']),
    'a truncated zip': samples.docx.subarray(0, 40),
    'a bare ftyp that is not an image': Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmp42'), Buffer.alloc(8)]),
    'empty': Buffer.alloc(0),
    'text': Buffer.from('just words'),
    'a PDF marker too deep to be a header': Buffer.concat([Buffer.alloc(2048), Buffer.from('%PDF-1.4')]),
    'a PDF marker after other text': Buffer.from('<html><body>%PDF-1.4</body></html>'),
    'a PDF marker after more than white space': Buffer.from('x\n%PDF-1.4'),
    'a ZIP that carries the marker in a name': zip(['notes/%PDF-1.4.txt']),
    'a ZIP that carries the marker in its first bytes': Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('%PDF-1.4')]),
  };
  for (const [what, bytes] of Object.entries(refused)) assert.equal(sniffBookingFile(bytes), null, what);
});

test('a stored name is a leaf, free of control and direction characters, and carries the proven extension', () => {
  assert.equal(safeFileName('../../etc/passwd.exe', 'pdf'), 'passwd.exe.pdf');
  assert.equal(safeFileName('C:\\Users\\x\\מבחן.PDF', 'pdf'), 'מבחן.pdf');
  assert.equal(safeFileName('a\u202egnp.exe', 'png'), 'agnp.exe.png');
  assert.equal(safeFileName('', 'jpg'), 'קובץ.jpg');
  assert.equal(safeFileName('x'.repeat(500) + '.docx', 'docx').length, 80 + '.docx'.length);
  assert.doesNotMatch(safeFileName('a<b>:"|?*.png', 'png'), /[<>:"|?*]/);
});

test('every direction mark, embedding, override and isolate character is stripped from a name', () => {
  // U+200E/F marks, U+202A-E embeddings and overrides, U+2066-9 isolates: each alone, so none can slip through a range.
  for (const code of [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    assert.equal(safeFileName(`a${String.fromCodePoint(code)}b.pdf`, 'pdf'), 'ab.pdf', code.toString(16));
  }
  assert.equal(safeFileName('a\u0000b\u001fc\u007fd.pdf', 'pdf'), 'abcd.pdf');
});

test('the name filter is written with escapes: no invisible character sits in the source', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../src/lib/server/booking-files/sniff.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/, 'a reader of the code must be able to see what is filtered');
  assert.match(source, /\\u200e/);
});

// ── tokens ─────────────────────────────────────────────────────────────────
test('a token carries file id, size, name and a 24 hour expiry, and verifies until then', () => {
  const now = 1_800_000_000_000;
  const { token, expires } = signFileToken({ id: 'driveFileId12345', size: 321, name: 'מבחן.pdf' }, now);
  assert.equal(expires, now + 24 * 60 * 60_000);
  const ok = verifyFileToken(token, now + 1000);
  assert.deepEqual(ok, { ok: true, claims: { id: 'driveFileId12345', size: 321, name: 'מבחן.pdf', expires } });
  assert.deepEqual(verifyFileToken(token, expires - 1).ok, true);
  assert.deepEqual(verifyFileToken(token, expires), { ok: false, reason: 'expired' });
});

test('a forged, altered or foreign token is refused', () => {
  const { token } = signFileToken({ id: 'driveFileId12345', size: 5, name: 'a.pdf' });
  const [prefix, payload, signature] = token.split('.');
  const edited = Buffer.from(JSON.stringify({ f: 'someoneElsesFile1', s: 5, n: 'a.pdf', e: Date.now() + 1e9 })).toString('base64url');
  for (const bad of [
    `${prefix}.${edited}.${signature}`, `${prefix}.${payload}.${signature.slice(0, -2)}AA`, `${prefix}.${payload}`,
    `${token}.x`, 'v2.' + payload + '.' + signature, '', 'not a token', null, undefined, 42, {}, 'x'.repeat(5000),
  ]) assert.deepEqual(verifyFileToken(bad), { ok: false, reason: 'forged' }, String(bad).slice(0, 30));
});

// ── limits and the rate limiter ────────────────────────────────────────────
test('the limits are the approved ones, in one named place', () => {
  assert.equal(BOOKING_FILES.maxFiles, 3);
  assert.equal(BOOKING_FILES.maxBytes, 10 * 1024 * 1024);
  assert.equal(BOOKING_FILES.perClient, 5);
  assert.equal(BOOKING_FILES.clientWindowMs, 10 * 60_000);
  assert.equal(BOOKING_FILES.perClientDay, 20);
  assert.equal(BOOKING_FILES.perSite, 100);
  assert.equal(BOOKING_FILES.siteWindowMs, 24 * 60 * 60_000);
  assert.equal(BOOKING_FILES.holdingBytes, 1024 ** 3);
  assert.ok(BOOKING_FILES.maxRequestBytes > BOOKING_FILES.maxBytes);
});

test('a client gets 5 attempts in 10 minutes, then a fresh window; clients do not share a budget', () => {
  limits.resetUploadLimits();
  const t = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(limits.allowUploadAttempt('1.1.1.1', t + i), true, `attempt ${i + 1}`);
  assert.equal(limits.allowUploadAttempt('1.1.1.1', t + 6), false);
  assert.equal(limits.allowUploadAttempt('2.2.2.2', t + 6), true);
  assert.equal(limits.allowUploadAttempt('1.1.1.1', t + 10 * 60_000 - 1), false);
  assert.equal(limits.allowUploadAttempt('1.1.1.1', t + 10 * 60_000), true);
});

test('one client gets 20 accepted uploads a day, then none until the day is over; others are not blocked', () => {
  limits.resetUploadLimits();
  const t = 1_000_000, day = BOOKING_FILES.siteWindowMs;
  for (let i = 0; i < BOOKING_FILES.perClientDay; i++) {
    assert.equal(limits.clientHasUploadsToday('1.1.1.1', t + i), true, `upload ${i + 1}`);
    limits.countAcceptedUpload('1.1.1.1', t + i);
  }
  assert.equal(limits.clientHasUploadsToday('1.1.1.1', t + 1000), false);
  assert.equal(limits.clientHasUploadsToday('2.2.2.2', t + 1000), true);
  assert.equal(limits.clientHasUploadsToday('1.1.1.1', t + day - 1), false);
  assert.equal(limits.clientHasUploadsToday('1.1.1.1', t + day), true);
  assert.match(BOOKING_FILE_MESSAGES.daily, /וואטסאפ/);
  limits.resetUploadLimits();
});

// ── Drive: hold, claim, move, clean up ─────────────────────────────────────
function drive(options) {
  const p = provider(options);
  const api = () => centralDriveApi({ access: p.access, fetch: p.fetch, checkpoint: p.checkpoint });
  return { p, api };
}
const sniffed = sniffBookingFile(samples.pdf);
const upload = (api, name = 'מבחן.pdf', now = Date.now(), bytes = samples.pdf) => store.holdUpload({ name, bytes, sniffed }, now, api);
// The fake Drive numbers its files from 1 each time; claims from an earlier test must not collide with them.
beforeEach(() => { handle().exec('DELETE FROM booking_files'); });
const account = E.createAccount({ name: 'משפחת קובץ', credential: 'fam-files' });
let counter = 0;
function booking() {
  counter += 1;
  const student = E.createStudent({ code: `files-${counter}`, name: `תלמיד קובץ ${counter}`, accountId: account.id, credential: `files-cred-${counter}` });
  const id = E.reserveBooking({ studentId: student.id, start: new Date(Date.UTC(2027, 0, 1 + counter, 10)).toISOString(), end: new Date(Date.UTC(2027, 0, 1 + counter, 10, 45)).toISOString(), durationMin: 45 });
  assert.ok(id != null);
  return { student, bookingId: id };
}
const names = p => [...p.files.values()].map(f => f.name);

test('an upload lands in the holding folder, private, and returns a verifiable receipt; no permission is ever requested', async () => {
  const { p, api } = drive();
  const held = await upload(api());
  assert.equal(held.ok, true);
  const file = [...p.files.values()].find(f => f.name === 'מבחן.pdf');
  assert.deepEqual(file.content, samples.pdf, 'the bytes are stored unchanged');
  assert.equal(file.mimeType, 'application/pdf');
  const holding = p.files.get(file.parents[0]);
  assert.equal(holding.name, BOOKING_FILES.holdingFolderName);
  assert.equal(p.files.get(holding.parents[0]).name, '02 תלמידים ומעקב');
  assert.equal(verifyFileToken(held.token).claims.id, file.id);
  assert.ok(p.calls.every(c => !new URL(c.url).pathname.includes('/permissions')), 'no Drive permission is granted');
  assert.ok(p.calls.every(c => c.method !== 'GET' || !/alt=media/.test(c.url)), 'no file bytes are read back');
  assert.ok(file.permissions.every(x => x.type === 'user'), 'private to the owner');
});

test('a file past multipart size goes up in one resumable request and arrives byte for byte', async () => {
  const { p, api } = drive();
  const big = Buffer.concat([samples.pdf, Buffer.alloc(6 * 1024 * 1024, 7)]);
  const held = await upload(api(), 'גדול.pdf', Date.now(), big);
  assert.equal(held.ok, true);
  const file = [...p.files.values()].find(f => f.name === 'גדול.pdf');
  assert.ok(file.content.equals(big));
  assert.equal(Number(file.size), big.length);
  assert.equal(p.calls.filter(c => c.method === 'PUT').length, 1, 'one request carries the whole file');
});

test('the holding folder is made once and found again, and the sync loop would adopt it', async () => {
  const { p, api } = drive();
  await upload(api()); await upload(api());
  assert.equal([...p.files.values()].filter(f => f.name === BOOKING_FILES.holdingFolderName).length, 1);
  assert.equal([...p.files.values()].filter(f => f.name === '02 תלמידים ומעקב').length, 1);
});

test('when Drive is paused, disconnected or unconfigured nothing is uploaded and the control is off', async () => {
  const none = await upload(null);
  assert.deepEqual(none, { ok: false, refusal: 'unavailable' });
  store.useBookingFilesDrive(() => null);
  try { assert.equal(store.uploadsAvailable(), false); } finally { store.useBookingFilesDrive(null); }
  const { p, api } = drive();
  const client = api();
  p.pause();
  assert.deepEqual(await upload(client), { ok: false, refusal: 'unavailable' });
  assert.equal(p.files.size, 0, 'a paused Drive receives no write');
  assert.equal(p.calls.filter(c => c.method !== 'GET' && !c.url.includes('oauth2')).length, 0);
});

test('a private-folder breach or a foreign owner stops the upload', async () => {
  for (const options of [{ publicRoot: true }, { wrongOwner: true }]) {
    const { p, api } = drive(options);
    assert.equal((await upload(api())).ok, false);
    assert.equal(p.files.size, 0);
  }
});

test('the holding folder refuses a file that would pass 1 GB', async () => {
  const { p, api } = drive();
  await upload(api());
  const held = [...p.files.values()].find(f => f.name === 'מבחן.pdf');
  held.size = String(BOOKING_FILES.holdingBytes - 10);
  const before = p.files.size;
  assert.deepEqual(await upload(api(), 'עוד.pdf'), { ok: false, refusal: 'full' });
  assert.equal(p.files.size, before);
});

test('claiming adds each file once, links it, ignores bad tokens and caps at three', () => {
  const { student, bookingId } = booking();
  const good = i => signFileToken({ id: `claimedFile${i}abc`, size: 10 + i, name: `ק${i}.pdf` }).token;
  const expired = signFileToken({ id: 'expiredFile12345', size: 1, name: 'x.pdf' }, Date.now() - 2 * 24 * 60 * 60_000).token;
  const claim = store.claimBookingFiles([good(1), good(1), expired, 'forged.token.here', 42, good(2), good(3), good(4)], { studentId: student.id, bookingId });
  assert.deepEqual(claim.claimed.map(f => f.id), ['claimedFile1abc', 'claimedFile2abc', 'claimedFile3abc']);
  assert.equal(claim.links, undefined, 'a claim carries no links: the family-editable links are never written to');
  assert.equal(claim.skipped, 4, 'expired, forged, non-text and the fourth');
  assert.equal(handle().prepare('SELECT count(*) n FROM booking_files WHERE booking_id = ?').get(bookingId).n, 3);
});

test('one upload belongs to one booking: a replayed token is ignored', () => {
  const first = booking(), second = booking();
  const { token } = signFileToken({ id: 'replayedFile12345', size: 1, name: 'r.pdf' });
  assert.equal(store.claimBookingFiles([token], { studentId: first.student.id, bookingId: first.bookingId }).claimed.length, 1);
  const again = store.claimBookingFiles([token], { studentId: second.student.id, bookingId: second.bookingId });
  assert.deepEqual([again.claimed.length, again.skipped], [0, 1]);
});

test('booking_files is the one source of a student\'s file links; the family-editable links never hold them', () => {
  const { student, bookingId } = booking();
  const { token } = signFileToken({ id: 'filedOnlyFile12345', size: 9, name: 'f.pdf' });
  const claim = store.claimBookingFiles([token], { studentId: student.id, bookingId });
  const url = 'https://drive.google.com/file/d/filedOnlyFile12345/view';
  assert.deepEqual(store.filedLinks(student.id), [url]);
  assert.deepEqual(store.filedFiles(student.id).map(f => [f.name, f.size, f.url]), [['f.pdf', 9, url]]);
  assert.equal(claim.claimed.length, 1);
  const typed = 'https://drive.google.com/file/d/theirOwnLink123/view';
  // What tutors read: the family's own links plus the files, built from booking_files at read time.
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [typed] }).materialLinks, [typed, url]);
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [] }).materialLinks, [url], 'the family cleared its links: the files stay');
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [url, typed] }).materialLinks, [url, typed], 'never listed twice');
  const other = booking().student;
  assert.deepEqual(store.withFiledLinks({ studentId: other.id, materialLinks: [typed] }).materialLinks, [typed], 'another student has none of them');
  // A file Drive no longer has is still listed to tutors, by name and booking and without a link; no read hands out a link that opens nothing.
  handle().prepare("UPDATE booking_files SET state = 'missing' WHERE file_id = 'filedOnlyFile12345'").run();
  assert.deepEqual(store.filedLinks(student.id), []);
  assert.deepEqual(store.filedFiles(student.id).map(f => [f.name, f.bookingId, f.url, f.missing]), [['f.pdf', bookingId, null, true]]);
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [typed] }).materialLinks, [typed]);
});

test('the deletion script shows a file\'s row, and clears it only with --yes, so no dead link stays', async () => {
  const { execFileSync } = await import('node:child_process');
  const { student, bookingId } = booking();
  store.claimBookingFiles([signFileToken({ id: 'deleteMeFile12345', size: 1, name: 'מחק.pdf' }).token], { studentId: student.id, bookingId });
  const run = (...args) => execFileSync(process.execPath, ['scripts/clear-booking-file.mjs', ...args], { env: process.env, encoding: 'utf8' });
  assert.match(run('https://drive.google.com/file/d/deleteMeFile12345/view'), /מחק\.pdf/);
  assert.equal(store.filedFiles(student.id).length, 1, 'a look changes nothing');
  assert.match(run('deleteMeFile12345', '--yes'), /Cleared/);
  assert.deepEqual(store.filedFiles(student.id), []);
});

test('a booking\'s brief lists that booking\'s files only; the tutor\'s read lists every booking\'s, each with its booking and time', () => {
  const { student, bookingId } = booking();
  const later = E.reserveBooking({ studentId: student.id, start: new Date(Date.UTC(2028, 0, 1, 10)).toISOString(), end: new Date(Date.UTC(2028, 0, 1, 10, 45)).toISOString(), durationMin: 45 });
  const url = id => `https://drive.google.com/file/d/${id}/view`;
  store.claimBookingFiles([signFileToken({ id: 'firstBookingFile1', size: 1, name: 'one.pdf' }, Date.UTC(2027, 5, 1)).token], { studentId: student.id, bookingId }, Date.UTC(2027, 5, 1));
  store.claimBookingFiles([signFileToken({ id: 'laterBookingFile2', size: 2, name: 'two.pdf' }, Date.UTC(2027, 5, 2)).token], { studentId: student.id, bookingId: later }, Date.UTC(2027, 5, 2));
  assert.deepEqual(store.filedFiles(student.id).map(f => [f.id, f.bookingId, f.claimedAt]), [
    ['firstBookingFile1', bookingId, '2027-06-01T00:00:00.000Z'], ['laterBookingFile2', later, '2027-06-02T00:00:00.000Z'],
  ]);
  assert.deepEqual(store.filedLinks(student.id, later), [url('laterBookingFile2')]);
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [] }, bookingId).materialLinks, [url('firstBookingFile1')]);
  assert.deepEqual(store.withFiledLinks({ studentId: student.id, materialLinks: [] }).materialLinks, [url('firstBookingFile1'), url('laterBookingFile2')]);
});

test('tokens are read from the intake, from the top level, or as a single string; nothing else', () => {
  assert.deepEqual(store.fileTokensFrom({ intake: { intake_file_tokens: ['a', 'b'] } }), ['a', 'b']);
  assert.deepEqual(store.fileTokensFrom({ intake_file_tokens: 'a' }), ['a']);
  assert.deepEqual(store.fileTokensFrom({ intake: {} }), []);
  assert.deepEqual(store.fileTokensFrom(null), []);
  assert.deepEqual(store.fileTokensFrom({ intake: 'x' }), []);
});

test('a claimed file moves into its student folder under 02 תיקי תלמידים and the claim records it', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  const held = await upload(api());
  store.claimBookingFiles([held.token], { studentId: student.id, bookingId });
  const result = await store.settleClaimedFiles(api());
  assert.deepEqual(result, { moved: 1, pending: 0, failed: 0, missing: 0 });
  const file = [...p.files.values()].find(f => f.name === 'מבחן.pdf');
  const folder = p.files.get(file.parents[0]);
  assert.equal(folder.name, student.name);
  assert.equal(p.files.get(folder.parents[0]).name, '02 תיקי תלמידים');
  assert.equal(file.parents.length, 1);
  const row = handle().prepare('SELECT state, moved_at FROM booking_files WHERE file_id = ?').get(file.id);
  assert.equal(row.state, 'moved'); assert.ok(row.moved_at);
  assert.ok(p.calls.every(c => !new URL(c.url).pathname.includes('/permissions')));
  assert.deepEqual(await store.settleClaimedFiles(api()), { moved: 0, pending: 0, failed: 0, missing: 0 }, 'idempotent');
});

test('the student folder is the one the sync loop makes: same key, never a twin', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  store.claimBookingFiles([(await upload(api())).token], { studentId: student.id, bookingId });
  await store.settleClaimedFiles(api());
  const { centralSyncController } = await import('../../src/lib/server/central-drive/sync.ts');
  const dir = await mkdtemp(join(tmpdir(), 'booking-files-sync-'));
  try {
    const service = () => ({
      status: () => ({ state: 'verified', account: config.ownerEmail, automaticSyncEnabled: true }),
      syncAccess: () => p.access, setAutomaticSync: async () => {},
    });
    const sync = centralSyncController({
      path: join(dir, 'state.json'), service, fetch: p.fetch,
      inventory: async () => ({ artifacts: [], progress: [], fingerprint: 'x', students: [{ id: student.id, code: student.code, name: student.name, goals: null, style: null, notes: null, subjects: 'Math', progress: 0, progress_note: null }] }),
    });
    sync.queue(); await sync.settled();
    assert.equal(sync.view().phase, 'complete', JSON.stringify(sync.view()));
    assert.equal([...p.files.values()].filter(f => f.mimeType === 'application/vnd.google-apps.folder' && f.name === student.name).length, 1);
    assert.equal([...p.files.values()].filter(f => f.name === '02 תיקי תלמידים').length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a move that cannot happen now stays claimed and is retried; a deleted file is marked missing; a pause writes nothing', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  const [a, b] = [await upload(api(), 'a.pdf'), await upload(api(), 'b.pdf')];
  store.claimBookingFiles([a.token, b.token], { studentId: student.id, bookingId });
  const gone = verifyFileToken(b.token).claims.id;
  p.files.delete(gone);
  p.pause();
  await assert.rejects(store.settleClaimedFiles(api()), /paused/);
  assert.equal(handle().prepare("SELECT count(*) n FROM booking_files WHERE state = 'claimed' AND booking_id = ?").get(bookingId).n, 2);
  assert.deepEqual(await store.settleClaimedFiles(null), { moved: 0, pending: 2, failed: 0, missing: 0 });
  const fresh = drive(); // a Drive that does not know these files at all
  const result = await store.settleClaimedFiles(fresh.api());
  assert.equal(result.moved, 0);
  assert.equal(result.missing, 2, 'each vanished file is counted, once');
  assert.equal(handle().prepare("SELECT count(*) n FROM booking_files WHERE state = 'missing' AND booking_id = ?").get(bookingId).n, 2);
});

test('a move Drive refuses for good is counted as failed, stays claimed, and the sync is told', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  const [good, shared] = [await upload(api(), 'fine.pdf'), await upload(api(), 'shared.pdf')];
  store.claimBookingFiles([good.token, shared.token], { studentId: student.id, bookingId });
  // Someone dragged it out of the holding folder by hand: Drive's checks refuse the move, every time.
  const odd = [...p.files.values()].find(f => f.name === 'shared.pdf');
  const holdingId = odd.parents[0];
  odd.parents = [config.learningFolderId];
  const first = await store.settleClaimedFiles(api());
  assert.deepEqual(first, { moved: 1, pending: 1, failed: 1, missing: 0 });
  assert.equal(handle().prepare("SELECT state FROM booking_files WHERE file_id = ?").get(verifyFileToken(shared.token).claims.id).state, 'claimed');
  const result = await store.settleHeldFiles(api());
  assert.equal(result.problems, 1, 'the refused move is a problem, though nothing was skipped or left undeleted');
  assert.equal(result.failure, 'files');
  assert.equal(result.pending, 1);
  // When the file is put right, the next run moves it and the report clears.
  odd.parents = [holdingId];
  const healed = await store.settleHeldFiles(api());
  assert.deepEqual([healed.moved, healed.problems, healed.failure], [1, 0, null]);
});

test('cleanup deletes unclaimed files after the token expires and keeps everything else', async () => {
  const { p, api } = drive();
  const day = 24 * 60 * 60_000, t0 = 1_900_000_000_000;
  const fresh = await upload(api(), 'fresh.pdf', t0);
  const stale = await upload(api(), 'stale.pdf', t0 - day - 2 * 60 * 60_000);
  const claimedOld = await upload(api(), 'claimed.pdf', t0 - 3 * day);
  const unknownAge = await upload(api(), 'unknown.pdf', t0 - 3 * day);
  const { student, bookingId } = booking();
  store.claimBookingFiles([claimedOld.token], { studentId: student.id, bookingId }, t0 - 3 * day);
  delete p.files.get(verifyFileToken(unknownAge.token, t0 - 3 * day).claims.id).appProperties.meaUploadAt;
  assert.deepEqual(await store.cleanupHeldFiles(api(), t0), { removed: 1, skipped: 0, failed: 0 });
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)).sort(), ['claimed.pdf', 'fresh.pdf', 'unknown.pdf']);
  assert.equal(fresh.ok && stale.ok, true);
});

test('cleanup never touches files outside the holding folder and removes nothing when Drive is paused', async () => {
  const { p, api } = drive();
  const t0 = 1_900_000_000_000;
  await upload(api(), 'old.pdf', t0 - 5 * 24 * 60 * 60_000);
  const { student, bookingId } = booking();
  store.claimBookingFiles([(await upload(api(), 'moved.pdf', t0 - 5 * 24 * 60 * 60_000)).token], { studentId: student.id, bookingId }, t0 - 5 * 24 * 60 * 60_000);
  await store.settleClaimedFiles(api());
  const client = api();
  p.pause();
  await assert.rejects(store.cleanupHeldFiles(client, t0), /paused/);
  assert.ok(names(p).includes('old.pdf'));
  p.files.size; // eslint-disable-line no-unused-expressions
  const live = drive();
  assert.deepEqual(await store.cleanupHeldFiles(live.api(), t0), { removed: 0, skipped: 0, failed: 0 }, 'a Drive with no holding folder has nothing to clean');
});

test('the messages a family can see are Hebrew, name what to do, and offer a person when blocked', () => {
  for (const [code, message] of Object.entries(BOOKING_FILE_MESSAGES)) {
    assert.match(message, /[\u0590-\u05ff]/, code);
    assert.doesNotMatch(message, /ניתן|אנא|אירעה|שגיאה|!/, code);
  }
  assert.match(BOOKING_FILE_MESSAGES.full, /וואטסאפ/);
  assert.match(BOOKING_FILE_MESSAGES.size, /10 MB/);
});

// ── receipts held with a booking ───────────────────────────────────────────
const pending = await import('../../src/lib/server/pending-bookings.ts');

test('a receipt is verified once, when the booking is sent: forged, expired and surplus ones are counted, the rest kept with their claims', () => {
  const mint = (n, at) => signFileToken({ id: `verifiedFile${n}abcd`, size: n, name: `v${n}.pdf` }, at).token;
  const [a, b, c, d] = [1, 2, 3, 4].map(n => mint(n));
  const expired = mint(9, Date.now() - 3 * 24 * 60 * 60_000);
  const verified = store.verifyFileTokens([a, a, 'forged', expired, b, c, d]);
  assert.deepEqual(verified.files.map(f => f.id), ['verifiedFile1abcd', 'verifiedFile2abcd', 'verifiedFile3abcd']);
  assert.equal(verified.skipped, 3, 'a forgery, an expired receipt and the fourth file; the same receipt sent twice is one file, not a loss');
  assert.deepEqual(store.verifyFileTokens([]), { files: [], skipped: 0 });
});

test('claims verified at hold time still claim after the receipt would have expired', () => {
  const { student, bookingId } = booking();
  const heldAt = Date.now() - BOOKING_FILES.tokenTtlMs + 60_000; // a receipt with a minute left
  const verified = store.verifyFileTokens([signFileToken({ id: 'lateClaimFile1234', size: 7, name: 'late.pdf' }, heldAt).token], Date.now());
  assert.equal(verified.files.length, 1);
  // The hold is confirmed after the receipt's own expiry: the verified claim still holds.
  const claim = store.claimVerifiedFiles(verified, { studentId: student.id, bookingId }, Date.now() + 2 * 60_000);
  assert.deepEqual(claim.claimed.map(f => f.id), ['lateClaimFile1234']);
  assert.equal(claim.skipped, 0);
});

test('the raw receipts are stripped from a held body, wherever the client put them', () => {
  const body = { name: 'x', intake_file_tokens: ['a'], intake: { intake_goals: 'g', intake_file_tokens: ['b'] } };
  assert.deepEqual(store.withoutFileTokens(body), { name: 'x', intake: { intake_goals: 'g' } });
  assert.deepEqual(body.intake.intake_file_tokens, ['b'], 'the original is not touched');
  assert.equal(store.withoutFileTokens(null), null);
});

test('the claims a hold kept are read back from its stored column, and every id is checked', () => {
  const claims = [{ id: 'heldClaimFile1234', size: 5, name: 'h.pdf', expires: 1 }];
  assert.deepEqual(store.heldFilesOf({ files: claims, skipped: 2 }), { files: claims, skipped: 2 });
  assert.equal(store.heldFilesOf({ name: 'no files here' }), null);
  assert.equal(store.heldFilesOf(null), null);
  assert.equal(store.heldFilesOf([claims]), null);
  assert.deepEqual(store.heldFilesOf({ files: [{ id: 5 }, null, 'x', ...claims] }).files, claims, 'a malformed entry is dropped');
  const hostile = ['short', "x'; DROP TABLE booking_files;--", '../../etc/passwd'.padEnd(12, 'a'), 'a'.repeat(300)].map(id => ({ ...claims[0], id }));
  assert.deepEqual(store.heldFilesOf({ files: hostile }).files, [], 'an id that does not look like a Drive file id is dropped');
});

test('cleanup keeps the files of a booking still waiting for its family, and deletes them once the hold is over', async () => {
  const { p, api } = drive();
  const day = 24 * 60 * 60_000, t0 = 1_900_000_000_000;
  const held = await upload(api(), 'on-hold.pdf', t0 - day - 2 * 60 * 60_000);
  const free = await upload(api(), 'free.pdf', t0 - day - 2 * 60 * 60_000);
  const id = verifyFileToken(held.token, t0 - day).claims.id;
  const claims = [verifyFileToken(held.token, t0 - day).claims];
  const hold = pending.holdBooking({ accountId: account.id, body: { start: '2099-01-01T10:00:00Z', end: '2099-01-01T10:45:00Z' }, heldFiles: { files: claims, skipped: 0 } });
  try {
    assert.deepEqual([...store.filesInLiveHolds()], [id]);
    assert.deepEqual(await store.cleanupHeldFiles(api(), t0), { removed: 1, skipped: 0, failed: 0 });
    assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), ['on-hold.pdf'], 'the unclaimed file went; the one a live hold names stays');
    handle().prepare("UPDATE pending_bookings SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(hold);
    assert.deepEqual([...store.filesInLiveHolds()], [], 'an expired hold protects nothing');
    assert.equal((await store.cleanupHeldFiles(api(), t0)).removed, 1);
    assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), []);
  } finally { handle().prepare('DELETE FROM pending_bookings WHERE id = ?').run(hold); }
  assert.equal(free.ok, true);
});

test('a hold that was confirmed no longer protects: its files are claimed rows now', () => {
  const claims = [{ id: 'confirmedHoldFile12', size: 5, name: 'c.pdf', expires: 1 }];
  const hold = pending.holdBooking({ accountId: account.id, body: { start: '2099-01-02T10:00:00Z', end: '2099-01-02T10:45:00Z' }, heldFiles: { files: claims, skipped: 0 } });
  try {
    assert.equal(store.filesInLiveHolds().has('confirmedHoldFile12'), true);
    pending.claimPending(hold);
    assert.equal(store.filesInLiveHolds().has('confirmedHoldFile12'), false);
  } finally { handle().prepare('DELETE FROM pending_bookings WHERE id = ?').run(hold); }
});

test('a body\'s own heldFiles is not a hold\'s claims, and a malformed row cannot stop the cleanup', () => {
  const claims = [{ id: 'realHeldClaim12345', size: 5, name: 'r.pdf', expires: 1 }];
  const at = (day, extra) => pending.holdBooking({ accountId: account.id, ...extra, body: { start: `2099-02-0${day}T10:00:00Z`, end: `2099-02-0${day}T10:45:00Z`, ...(extra.body ?? {}) } });
  const made = [
    // Only the server's column counts: a client key inside the body protects nothing.
    at(1, { body: { heldFiles: [{ id: 'forgedInBody123456', size: 1, name: 'f.pdf' }] } }),
    at(2, { heldFiles: { files: claims, skipped: 0 } }),
    at(3, { heldFiles: { files: [null, 7, 'text', { id: 5 }, { id: 'ok-but-not-ours', name: 1, size: 1 }], skipped: 0 } }),
    at(4, { heldFiles: 'not an object' }),
  ];
  handle().prepare("UPDATE pending_bookings SET held_files = '{not json' WHERE id = ?").run(at(5, {}));
  try {
    assert.deepEqual([...store.filesInLiveHolds()], ['realHeldClaim12345']);
  } finally { handle().prepare("DELETE FROM pending_bookings WHERE start LIKE '2099-02-0%'").run(); }
  assert.equal(made.length, 4);
});

// ── Drive checks: one odd file, one failed delete ──────────────────────────
test('one file that fails Drive\'s checks is skipped and counted; the rest are listed and cleaned', async () => {
  const { p, api } = drive();
  const day = 24 * 60 * 60_000, t0 = 1_900_000_000_000, old = t0 - 3 * day;
  await upload(api(), 'good-1.pdf', old);
  await upload(api(), 'foreign.pdf', old);
  await upload(api(), 'good-2.pdf', old);
  [...p.files.values()].find(f => f.name === 'foreign.pdf').owners = [{ emailAddress: 'someone@else.example' }];
  const holding = [...p.files.values()].find(f => f.name === BOOKING_FILES.holdingFolderName);
  const listed = await api().listHeld(holding.id);
  assert.deepEqual(listed.files.map(f => f.name).sort(), ['good-1.pdf', 'good-2.pdf']);
  assert.equal(listed.skipped, 1);
  const cleaned = await store.cleanupHeldFiles(api(), t0);
  assert.deepEqual(cleaned, { removed: 2, skipped: 1, failed: 0 });
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), ['foreign.pdf'], 'the odd file is left for a person to look at');
});

test('a delete that fails is counted, not swallowed, and does not stop the others', async () => {
  const { p, api } = drive();
  const t0 = 1_900_000_000_000, old = t0 - 3 * 24 * 60 * 60_000;
  await upload(api(), 'a.pdf', old); await upload(api(), 'b.pdf', old);
  const stuck = [...p.files.values()].find(f => f.name === 'a.pdf').id;
  const flaky = centralDriveApi({
    access: p.access, checkpoint: p.checkpoint,
    fetch: (input, init = {}) => init.method === 'DELETE' && String(input).endsWith(stuck) ? Promise.resolve(new Response('no', { status: 500 })) : p.fetch(input, init),
  });
  assert.deepEqual(await store.cleanupHeldFiles(flaky, t0), { removed: 1, skipped: 0, failed: 1 });
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), ['a.pdf']);
});

test('housekeeping reports a failure without throwing, and a pause still stops it', async () => {
  const { p, api } = drive();
  const old = Date.now() - 3 * 24 * 60 * 60_000;
  await upload(api(), 'odd.pdf', old);
  [...p.files.values()].find(f => f.name === 'odd.pdf').permissions = [{ type: 'anyone' }];
  const result = await store.settleHeldFiles(api());
  assert.equal(result.failure, 'files');
  assert.equal(result.problems, 1);
  const client = api();
  p.pause();
  await assert.rejects(store.settleHeldFiles(client), /paused/);
});

// ── the daily cap is counted from storage ──────────────────────────────────
test('uploads in the last day are counted from the holding folder and the claims, each file once', () => {
  const now = 1_900_000_000_000, day = 24 * 60 * 60_000;
  const { student, bookingId } = booking();
  const insert = handle().prepare('INSERT INTO booking_files (file_id, booking_id, student_id, name, size, claimed_at) VALUES (?, ?, ?, ?, ?, ?)');
  insert.run('claimedToday00001', bookingId, student.id, 'a.pdf', 1, new Date(now - 60_000).toISOString());
  insert.run('claimedBothPlaces01', bookingId, student.id, 'b.pdf', 1, new Date(now - 60_000).toISOString());
  insert.run('claimedLongAgo0001', bookingId, student.id, 'c.pdf', 1, new Date(now - 2 * day).toISOString());
  const held = [
    { id: 'claimedBothPlaces01', appProperties: { meaUploadAt: String(now - 3_600_000) } },
    { id: 'heldToday000000001', appProperties: { meaUploadAt: String(now - 3_600_000) } },
    { id: 'heldLongAgo0000001', appProperties: { meaUploadAt: String(now - 2 * day) } },
    { id: 'heldNoStamp0000001', appProperties: {} },
  ];
  assert.equal(store.uploadsInTheLastDay(held, now), 3, 'claimedToday, claimedBothPlaces (once) and heldToday');
  assert.equal(store.uploadsInTheLastDay([], now), 2);
});

test('the site\'s 100 uploads a day survive a restart: a fresh process counts them again from storage', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  const now = Date.now();
  const insert = handle().prepare('INSERT INTO booking_files (file_id, booking_id, student_id, name, size, claimed_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < BOOKING_FILES.perSite - 1; i++) insert.run(`dayCapFile${String(i).padStart(8, '0')}`, bookingId, student.id, `d${i}.pdf`, 1, new Date(now - 1000).toISOString());
  assert.equal((await upload(api(), 'hundredth.pdf', now)).ok, true, 'the hundredth is the last one let through');
  limits.resetUploadLimits(); // what a restart does to everything held in memory
  assert.deepEqual(await upload(api(), 'over.pdf', now), { ok: false, refusal: 'full' }, 'a new client and an empty memory still refuse');
  assert.equal(names(p).includes('over.pdf'), false);
  assert.equal((await upload(api(), 'tomorrow.pdf', now + BOOKING_FILES.siteWindowMs + 1000)).ok, true, 'a day later the window has moved on');
});

// ── one folder, whoever asks first ─────────────────────────────────────────
// Drive's search can lag a create by seconds: it is made to answer "nothing" for every folder search.
function laggingSearch(p) {
  return (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === '/drive/v3/files' && !init.method && (url.searchParams.get('q') ?? '').includes("key='meaCentralKey'")) return Promise.resolve(Response.json({ files: [] }));
    return p.fetch(input, init);
  };
}
const clientOn = (p, fetch) => centralDriveApi({ access: p.access, fetch, checkpoint: p.checkpoint });
const foldersNamed = (p, name) => [...p.files.values()].filter(f => f.mimeType === 'application/vnd.google-apps.folder' && f.name === name);

test('a booking and the sync loop asking for one folder at the same moment make one, even while Drive search lags', async () => {
  const p = provider(), lag = laggingSearch(p);
  const booking = clientOn(p, lag), sync = clientOn(p, lag);
  await sync.prepare();
  const [a, b, c] = await Promise.all([
    booking.ensureFolder('site', '02 תלמידים ומעקב', booking.rootId),
    sync.folder('site', '02 תלמידים ומעקב', sync.rootId),
    booking.ensureFolder('site', '02 תלמידים ומעקב', booking.rootId),
  ]);
  assert.equal(foldersNamed(p, '02 תלמידים ומעקב').length, 1, 'one folder, not a twin that would stop the sync with a conflict');
  assert.equal(a.id, b.id); assert.equal(b.id, c.id);
});

test('a folder made a moment ago is found by its id, not by a search that has not caught up', async () => {
  const p = provider(), lag = laggingSearch(p);
  const sync = clientOn(p, lag), booking = clientOn(p, lag);
  const site = await booking.ensureFolder('site', '02 תלמידים ומעקב', booking.rootId);
  await sync.prepare(); // its listing was taken before the next folder exists
  const made = await booking.ensureFolder('booking-uploads', BOOKING_FILES.holdingFolderName, site.id);
  const adopted = await sync.folder('booking-uploads', BOOKING_FILES.holdingFolderName, site.id);
  assert.equal(adopted.id, made.id);
  assert.equal(foldersNamed(p, BOOKING_FILES.holdingFolderName).length, 1);
  // The sync's own client now knows it, and a third caller finds it as well.
  assert.equal((await clientOn(p, lag).ensureFolder('booking-uploads', BOOKING_FILES.holdingFolderName, site.id)).id, made.id);
});

test('a remembered folder that was deleted is forgotten and made again', async () => {
  const p = provider(), api = clientOn(p, p.fetch);
  const first = await api.ensureFolder('students', '02 תיקי תלמידים', api.rootId);
  p.files.delete(first.id);
  const second = await clientOn(p, p.fetch).ensureFolder('students', '02 תיקי תלמידים', api.rootId);
  assert.notEqual(second.id, first.id);
  assert.equal(foldersNamed(p, '02 תיקי תלמידים').length, 1);
});

test('a folder a tutor moved or trashed is a conflict, never a twin; put back, it is found again', async () => {
  const p = provider(), api = () => clientOn(p, p.fetch);
  const students = await api().ensureFolder('students', '02 תיקי תלמידים', api().rootId);
  const home = students.parents[0], elsewhere = await api().ensureFolder('site', '02 תלמידים ומעקב', home);
  // Moved by hand into another folder: asking for it again must not make a second one with the same key.
  p.files.get(students.id).parents = [elsewhere.id];
  await assert.rejects(api().ensureFolder('students', '02 תיקי תלמידים', home), /conflict/);
  assert.equal(foldersNamed(p, '02 תיקי תלמידים').length, 1, 'no twin was made');
  p.files.get(students.id).parents = [home];
  assert.equal((await api().ensureFolder('students', '02 תיקי תלמידים', home)).id, students.id, 'put back, it is the same folder');
  // Trashed: the same, and restoring it is the way out.
  p.files.get(students.id).trashed = true;
  await assert.rejects(api().ensureFolder('students', '02 תיקי תלמידים', home), /conflict/);
  assert.equal(foldersNamed(p, '02 תיקי תלמידים').length, 1, 'no twin was made');
  delete p.files.get(students.id).trashed;
  assert.equal((await api().ensureFolder('students', '02 תיקי תלמידים', home)).id, students.id);
});

test('a student folder that was moved stops the move home with a conflict, not a twin that blocks the sync', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  store.claimBookingFiles([(await upload(api())).token], { studentId: student.id, bookingId });
  assert.equal((await store.settleClaimedFiles(api())).moved, 1);
  const folder = foldersNamed(p, student.name)[0], home = folder.parents[0];
  const second = await upload(api(), 'שני.pdf');
  store.claimBookingFiles([second.token], { studentId: student.id, bookingId: booking().bookingId });
  folder.parents = [config.learningFolderId]; // moved out of 02 תיקי תלמידים by hand
  const quiet = console.error; console.error = () => {};
  try { assert.deepEqual(await store.settleClaimedFiles(api()), { moved: 0, pending: 1, failed: 1, missing: 0 }); } finally { console.error = quiet; }
  assert.equal(foldersNamed(p, student.name).length, 1, 'no second folder for the student');
  folder.parents = [home];
  assert.deepEqual(await store.settleClaimedFiles(api()), { moved: 1, pending: 0, failed: 0, missing: 0 }, 'moved back, the next run files it');
  await api().prepare(); // and the sync's own full read is not blocked by a twin
});

test('a run begun under an older consent epoch is not shared with a later one: its pause is not reported to the new caller', async () => {
  const { p, api } = drive();
  const { student, bookingId } = booking();
  store.claimBookingFiles([(await upload(api())).token], { studentId: student.id, bookingId });
  const old = api();
  p.pause(); // the old consent is over; its run will meet the pause
  const current = centralDriveApi({ access: { ...p.access, epoch: 'two', assertCurrent() {} }, fetch: p.fetch, checkpoint: p.checkpoint });
  const [stale, fresh] = await Promise.allSettled([store.settleClaimedFiles(old), store.settleClaimedFiles(current)]);
  assert.match(String(stale.reason), /paused/);
  assert.equal(fresh.status, 'fulfilled', 'the new epoch ran for itself');
  assert.equal(fresh.value.moved, 1);
});

// ── the sync loop's housekeeping runs on its own ───────────────────────────
async function syncOnce(p, { inventory } = {}) {
  const { centralSyncController } = await import('../../src/lib/server/central-drive/sync.ts');
  const dir = await mkdtemp(join(tmpdir(), 'booking-files-sync-'));
  const quiet = console.error; console.error = () => {};
  try {
    const sync = centralSyncController({
      path: join(dir, 'state.json'), fetch: p.fetch,
      service: () => ({ status: () => ({ state: 'verified', account: config.ownerEmail, automaticSyncEnabled: true }), syncAccess: () => p.access, setAutomaticSync: async () => {} }),
      inventory: inventory ?? (async () => ({ artifacts: [], progress: [], fingerprint: 'x', students: [] })),
    });
    sync.queue(); await sync.settled();
    return sync.view();
  } finally { console.error = quiet; await rm(dir, { recursive: true, force: true }); }
}
const threeDaysAgo = () => Date.now() - 3 * 24 * 60 * 60_000;

test('expired files are deleted even when the rest of the sync fails', async () => {
  const { p, api } = drive();
  await upload(api(), 'expired.pdf', threeDaysAgo());
  await upload(api(), 'fresh.pdf');
  const view = await syncOnce(p, { inventory: async () => { throw Error('source_changed'); } });
  assert.equal(view.phase, 'failed');
  assert.equal(view.error, 'source_changed');
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), ['fresh.pdf'], 'the 24 hour deletion did not wait for a sync that never finished');
});

test('a file that fails Drive\'s checks no longer stops the deletion, and the failure is reported by the sync', async () => {
  const { SYNC_ERRORS } = await import('../../src/lib/server/central-drive/sync.ts');
  const { p, api } = drive();
  await upload(api(), 'expired-1.pdf', threeDaysAgo());
  await upload(api(), 'shared.pdf', threeDaysAgo());
  await upload(api(), 'expired-2.pdf', threeDaysAgo());
  [...p.files.values()].find(f => f.name === 'shared.pdf').permissions = [{ type: 'anyone' }];
  const view = await syncOnce(p);
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), ['shared.pdf'], 'the two expired files went; the odd one waits for a person');
  assert.equal(view.phase, 'complete', 'the rest of the sync was not lost to it');
  assert.equal(view.error, 'files');
  assert.equal(view.message, SYNC_ERRORS.files);
  // Once the odd file is dealt with, the next run is clean again.
  p.files.delete([...p.files.values()].find(f => f.name === 'shared.pdf').id);
  const again = await syncOnce(p);
  assert.equal(again.error, null);
});

test('housekeeping does not wait for the full read of managed files: a malformed key stops the sync, not the deletion', async () => {
  const { p, api } = drive();
  await upload(api(), 'expired.pdf', threeDaysAgo());
  p.files.set('malformedKey0001', {
    id: 'malformedKey0001', name: 'odd', mimeType: 'application/octet-stream', parents: [config.learningFolderId],
    appProperties: { meaCentralScope: api().scope, meaCentralKey: 'not-a-managed-key' },
  });
  await assert.rejects(api().prepare(), /conflict/, 'the full read does fail on it');
  const view = await syncOnce(p);
  assert.equal(view.phase, 'failed');
  assert.equal(view.error, 'conflict');
  assert.deepEqual(names(p).filter(n => /\.pdf$/.test(n)), [], 'the expired file went all the same');
  const direct = drive();
  await upload(direct.api(), 'expired.pdf', threeDaysAgo());
  assert.equal((await store.cleanupHeldFiles(direct.api())).removed, 1, 'cleanup needs the private root and nothing else');
});

test('a claimed file Drive no longer has is counted once in the sync report, then forgotten', async () => {
  const { SYNC_ERRORS } = await import('../../src/lib/server/central-drive/sync.ts');
  const { p, api } = drive();
  const { student, bookingId } = booking();
  const [gone, kept] = [await upload(api(), 'gone.pdf'), await upload(api(), 'kept.pdf')];
  store.claimBookingFiles([gone.token, kept.token], { studentId: student.id, bookingId });
  p.files.delete(verifyFileToken(gone.token).claims.id);
  // A booking request that finds it gone leaves it for the sync, which is the one that reports.
  const fromBooking = await store.settleClaimedFiles(api(), { keepGone: true });
  assert.deepEqual([fromBooking.moved, fromBooking.missing, fromBooking.pending], [1, 0, 1]);
  assert.equal(handle().prepare('SELECT state FROM booking_files WHERE file_id = ?').get(verifyFileToken(gone.token).claims.id).state, 'claimed');
  const view = await syncOnce(p);
  assert.equal(view.phase, 'complete');
  assert.equal(view.error, 'files_missing', 'its own message: nothing to fix in Drive, only to ask the family');
  assert.equal(view.message, SYNC_ERRORS.files_missing);
  assert.notEqual(SYNC_ERRORS.files_missing, SYNC_ERRORS.files);
  assert.equal(handle().prepare('SELECT state FROM booking_files WHERE file_id = ?').get(verifyFileToken(gone.token).claims.id).state, 'missing');
  assert.equal((await syncOnce(p)).error, null, 'the sync reports it once');
  // The sync's warning goes, but the lost file does not: tutors keep seeing it, by name, with no link.
  assert.deepEqual(store.filedFiles(student.id).map(f => [f.name, f.missing, f.url === null]).sort(), [['gone.pdf', true, true], ['kept.pdf', false, false]]);
});
