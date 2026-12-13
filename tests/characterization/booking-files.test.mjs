// The booking file routes as the server serves them, with the tutors' Drive
// not connected: every refusal that does not need Drive, the hand-off of a
// receipt into a booking, and a booking that never fails over a file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, login } from './harness.mjs';
import { fixture } from './booking-wiring-fixture.mjs';

process.env.SESSION_SECRET = 'test-secret-not-a-real-one'; // the harness server's secret
const { signFileToken, verifyFileToken } = await import('../../src/lib/server/booking-files/token.ts');
const { BOOKING_FILES, BOOKING_FILE_MESSAGES } = await import('../../src/lib/booking-files.ts');

const next = process.env.MEABECLICK_TEST_RUNTIME === 'next';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
const upload = (baseUrl, bytes, name = 'a.pdf', type = 'application/pdf') => {
  const form = new FormData();
  form.set('file', new Blob([bytes], { type }), name);
  return fetch(`${baseUrl}/api/book/files`, { method: 'POST', headers: { Origin: baseUrl }, body: form });
};
const body = (name, extra = {}) => ({
  name, subject: 'מתמטיקה', request: '', phone: '0501234567', email: `${encodeURIComponent(name)}@example.com`.replace(/%/g, ''),
  level: 'כיתה ט', durationMin: 45, start: '2027-05-12T10:00:00+03:00', end: '2027-05-12T10:45:00+03:00', ...extra,
});
const book = (baseUrl, payload) => fetch(`${baseUrl}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
const query = (dbPath, sql, ...params) => {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
};

test('with Drive not connected the booking page offers no upload and the route refuses with a way forward', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const page = await (await fetch(`${baseUrl}/api/frontend/booking`)).json();
    assert.equal(page.fileUploads, false);
    const refused = await upload(baseUrl, PDF);
    assert.equal(refused.status, 503);
    assert.deepEqual(await refused.json(), { error: BOOKING_FILE_MESSAGES.full, code: 'full' });
  } finally { await stop(); }
});

test('a file is refused for what it is: wrong content, empty, too large, a non-file, a cross-site post', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const wrong = await upload(baseUrl, Buffer.from('MZ\u0090 not a pdf'), 'looks-like.pdf', 'application/pdf');
    assert.equal(wrong.status, 415);
    assert.equal((await wrong.json()).error, BOOKING_FILE_MESSAGES.type);
    const empty = await upload(baseUrl, Buffer.alloc(0));
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).code, 'empty');
    // The legacy runtime (adapter-node) caps every body at 512 KB and cannot take an upload past it; only the unified runtime does.
    if (next) {
      const big = await upload(baseUrl, Buffer.concat([PDF, Buffer.alloc(BOOKING_FILES.maxBytes)]));
      assert.equal(big.status, 413);
      assert.equal((await big.json()).code, 'size');
      const huge = await upload(baseUrl, Buffer.alloc(BOOKING_FILES.maxRequestBytes + 1024 * 1024, 37));
      assert.equal(huge.status, 413, 'a request past the one large-body allowance is cut off');
      assert.deepEqual(await huge.json(), { error: BOOKING_FILE_MESSAGES.size, code: 'size' }, 'in Hebrew, not plain English');
    }
    const form = new FormData();
    form.set('file', 'a string, not a file');
    const notFile = await fetch(`${baseUrl}/api/book/files`, { method: 'POST', headers: { Origin: baseUrl }, body: form });
    assert.equal(notFile.status, 400);
    const crossSite = await fetch(`${baseUrl}/api/book/files`, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: (() => { const f = new FormData(); f.set('file', new Blob([PDF]), 'a.pdf'); return f; })() });
    assert.equal(crossSite.status, 403);
  } finally { await stop(); }
});

test('the fifth attempt in ten minutes is the last; the sixth is asked to wait', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    for (let i = 0; i < BOOKING_FILES.perClient; i++) assert.equal((await upload(baseUrl, PDF)).status, 503, `attempt ${i + 1}`);
    const sixth = await upload(baseUrl, PDF);
    assert.equal(sixth.status, 429);
    assert.equal((await sixth.json()).code, 'rate');
  } finally { await stop(); }
});

test('a booking with valid receipts claims them and keeps the family\'s own links apart from the files', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const a = signFileToken({ id: 'heldFileAAAA1111', size: 1000, name: 'a.pdf' }).token;
    const b = signFileToken({ id: 'heldFileBBBB2222', size: 2000, name: 'b.png' }).token;
    const typed = 'https://drive.google.com/file/d/typedLink12345/view';
    const reply = await book(baseUrl, body('קבצים בהזמנה', { intake: { intake_material_links: typed, intake_file_tokens: [a, b] } }));
    assert.equal(reply.status, 200, await reply.clone().text());
    assert.equal((await reply.json()).filesNotice, undefined, 'nothing to report when every file came along');
    const rows = query(dbPath, 'SELECT file_id, state, name, size FROM booking_files ORDER BY file_id');
    assert.deepEqual(rows.map(r => [r.file_id, r.state, r.name, r.size]), [['heldFileAAAA1111', 'claimed', 'a.pdf', 1000], ['heldFileBBBB2222', 'claimed', 'b.png', 2000]]);
    const [snapshot] = query(dbPath, `SELECT i.intake_json FROM booking_intake_snapshots i JOIN students_v2 s ON s.id = i.student_id WHERE s.name = ?`, 'קבצים בהזמנה');
    assert.deepEqual(JSON.parse(snapshot.intake_json).materialLinks, [typed], 'the links a family can edit hold only what the family typed');
    const [saved] = query(dbPath, `SELECT l.material_links FROM learner_intake l JOIN students_v2 s ON s.id = l.student_id WHERE s.name = ?`, 'קבצים בהזמנה');
    assert.deepEqual(JSON.parse(saved.material_links), [typed]);
  } finally { await stop(); }
});

test('a forged, expired or repeated receipt never fails the booking; it is ignored and the family is told', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const expired = signFileToken({ id: 'heldFileOLD00001', size: 5, name: 'old.pdf' }, Date.now() - 3 * 24 * 60 * 60_000).token;
    const good = signFileToken({ id: 'heldFileGOOD0001', size: 5, name: 'good.pdf' }).token;
    const reply = await book(baseUrl, body('קבצים פגומים', { intake: { intake_file_tokens: [expired, 'v1.forged.token', good, good, 7] } }));
    assert.equal(reply.status, 200, await reply.clone().text());
    const result = await reply.json();
    assert.match(result.filesNotice, /ההזמנה נשמרה/);
    assert.match(result.filesNotice, /3 קבצים לא צורפו/);
    assert.deepEqual(query(dbPath, 'SELECT file_id FROM booking_files').map(r => r.file_id), ['heldFileGOOD0001']);
    assert.equal(query(dbPath, `SELECT count(*) n FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id WHERE s.name = ?`, 'קבצים פגומים')[0].n, 1);
  } finally { await stop(); }
});

test('a receipt is good for one booking; a second family using it is told and still books', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const token = signFileToken({ id: 'heldFileONCE0001', size: 5, name: 'once.pdf' }).token;
    assert.equal((await (await book(baseUrl, body('ראשון', { intake: { intake_file_tokens: [token] } }))).json()).filesNotice, undefined);
    const second = await book(baseUrl, body('שני', { start: '2027-05-13T10:00:00+03:00', end: '2027-05-13T10:45:00+03:00', intake: { intake_file_tokens: [token] } }));
    assert.equal(second.status, 200);
    assert.match((await second.json()).filesNotice, /קובץ אחד לא צורף/);
    assert.equal(query(dbPath, 'SELECT count(*) n FROM booking_files')[0].n, 1);
  } finally { await stop(); }
});

test('a booking without files is unchanged', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const reply = await book(baseUrl, body('בלי קבצים', { intake: { intake_goals: 'להתכונן' } }));
    assert.equal(reply.status, 200);
    assert.equal(Object.hasOwn(await reply.json(), 'filesNotice'), false);
    assert.equal(query(dbPath, 'SELECT count(*) n FROM booking_files')[0].n, 0);
  } finally { await stop(); }
});

test('a family clearing or replacing its links never loses the tutors\' links to its files', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const mine = 'https://docs.google.com/document/d/mine12345678/edit';
    const first = await book(baseUrl, body('משפחה חוזרת', { intake: { intake_material_links: mine, intake_file_tokens: [signFileToken({ id: 'heldFileKEEP0001', size: 5, name: 'keep.pdf' }).token] } }));
    assert.equal(first.status, 200, await first.clone().text());
    const cookie = first.headers.getSetCookie().find(c => c.startsWith('maab_family='))?.split(';')[0];
    assert.ok(cookie, 'the first booking signs the family in');
    const saved = () => JSON.parse(query(dbPath, `SELECT l.material_links FROM learner_intake l JOIN students_v2 s ON s.id = l.student_id WHERE s.name = ?`, 'משפחה חוזרת')[0].material_links);
    const filed = () => query(dbPath, `SELECT f.file_id FROM booking_files f JOIN students_v2 s ON s.id = f.student_id WHERE s.name = ? AND f.state != 'missing'`, 'משפחה חוזרת').map(r => r.file_id);
    assert.deepEqual(saved(), [mine], 'the family-editable links hold the family\'s links only');

    const page = await (await fetch(`${baseUrl}/api/frontend/booking`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(page.students[0].intake.materialLinks, [mine], 'the form shows the family what it typed');

    const again = (day, intake) => fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body('משפחה חוזרת', { start: `2027-05-${day}T10:00:00+03:00`, end: `2027-05-${day}T10:45:00+03:00`, intake })),
    });
    assert.equal((await again(14, { intake_material_links: 'https://docs.google.com/document/d/other12345678/edit' })).status, 200);
    assert.deepEqual(saved(), ['https://docs.google.com/document/d/other12345678/edit'], 'replaced');
    assert.equal((await again(15, { intake_clear: ['materialLinks'] })).status, 200);
    assert.deepEqual(saved(), [], '"remove my saved links" clears the family\'s links');
    assert.equal((await again(16, { intake_clear: ['materialLinks'], intake_material_links: 'https://docs.google.com/document/d/third1234567/edit' })).status, 200);
    assert.deepEqual(filed(), ['heldFileKEEP0001'], 'through all of that the file stays on file for the tutors');
  } finally { await stop(); }
});

test('tutors see the attached files on the student\'s page, with a link each; the family\'s own page never lists them', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const token = signFileToken({ id: 'heldFileSEEN0001', size: 2048, name: 'דף עבודה.pdf' }).token;
    const reply = await book(baseUrl, body('תלמידת קבצים', { intake: { intake_file_tokens: [token] } }));
    assert.equal(reply.status, 200, await reply.clone().text());
    const [{ code }] = query(dbPath, 'SELECT code FROM students_v2 WHERE name = ?', 'תלמידת קבצים');
    const tutor = await login(baseUrl);
    const view = await (await fetch(`${baseUrl}/api/frontend/dashboard?student=${encodeURIComponent(code)}`, { headers: { Cookie: tutor } })).json();
    const [claim] = query(dbPath, 'SELECT f.booking_id, f.claimed_at, b.start FROM booking_files f JOIN bookings_v2 b ON b.id = f.booking_id');
    assert.deepEqual(view.detail.attachedFiles, [{
      id: 'heldFileSEEN0001', bookingId: claim.booking_id, bookingStart: claim.start, name: 'דף עבודה.pdf', size: 2048,
      url: 'https://drive.google.com/file/d/heldFileSEEN0001/view', missing: false, claimedAt: claim.claimed_at,
    }], 'each file says which booking it came with, and when');
    const family = reply.headers.getSetCookie().find(c => c.startsWith('maab_family='))?.split(';')[0];
    const page = await (await fetch(`${baseUrl}/api/frontend/booking`, { headers: { Cookie: family } })).json();
    assert.doesNotMatch(JSON.stringify(page), /heldFileSEEN0001/, 'no link to an attached file reaches the family');
  } finally { await stop(); }
});

test('the tutor\'s booking email lists the attached files with their links; the family\'s copy does not', async t => {
  const { book: bookIt, mail, db } = await fixture(t, true);
  const token = signFileToken({ id: 'heldFileMAIL0001', size: 10, name: 'שאלון.pdf' }).token;
  const response = await bookIt({ intake: { intake_file_tokens: [token] } });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(db.prepare('SELECT COUNT(*) n FROM booking_files').get().n, 1);
  const url = 'https://drive.google.com/file/d/heldFileMAIL0001/view';
  const tutorCopy = mail().find(m => m.to === 'owner@example.test' && /שיעור חדש/.test(m.subject));
  assert.ok(tutorCopy, 'the tutor\'s email was sent');
  assert.match(tutorCopy.text, /שאלון\.pdf: https:\/\/drive\.google\.com\/file\/d\/heldFileMAIL0001\/view/);
  assert.ok(tutorCopy.html.includes(`href="${url}"`), 'the file is a link in the tutor\'s email');
  const familyCopy = mail().find(m => m.to === 'learner@example.test');
  assert.ok(familyCopy, 'the family\'s email was sent');
  assert.doesNotMatch(JSON.stringify(familyCopy), /heldFileMAIL0001|שאלון/, 'the family is never sent a link to its files');
});

// A signed-out family with a known email gets a held booking, a day to confirm; a file's receipt lasts a day too.
test('a known family confirming late keeps the files it attached, and is told about any that were lost', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const first = await book(baseUrl, body('נוגה', { email: 'known-files@example.com' }));
    assert.equal(first.status, 200, await first.clone().text());
    // A receipt with four seconds left: good when the booking is sent, expired by the time it is confirmed.
    const lifeLeft = 4_000;
    const dying = signFileToken({ id: 'heldFileLATE0001', size: 12, name: 'late.pdf' }, Date.now() - BOOKING_FILES.tokenTtlMs + lifeLeft).token;
    const forged = 'v1.forged.receipt';
    const held = await book(baseUrl, body('זר', {
      email: 'known-files@example.com', start: '2027-05-13T10:00:00+03:00', end: '2027-05-13T10:45:00+03:00',
      intake: { intake_file_tokens: [dying, forged] },
    }));
    assert.equal(held.status, 200, await held.clone().text());
    const heldBody = await held.json();
    assert.equal(heldBody.awaitingConfirmation, true);
    assert.match(heldBody.filesNotice, /קובץ אחד לא צורף/, 'the family hears about the forged one at once, not only after confirming');
    const [hold] = query(dbPath, 'SELECT id, expires_at, body, held_files FROM pending_bookings ORDER BY id DESC LIMIT 1');
    assert.deepEqual(JSON.parse(hold.held_files).files.map(f => f.id), ['heldFileLATE0001'], 'the verified claim is kept with the hold');
    assert.doesNotMatch(hold.body, /v1\./, 'the raw receipts are not kept');

    await new Promise(resolve => setTimeout(resolve, lifeLeft + 600));
    assert.equal(verifyFileToken(dying).ok, false, 'the receipt itself has expired by now');

    const expires = Date.parse(hold.expires_at);
    const payload = `p.${hold.id}.${expires}`;
    const confirm = `${payload}.${createHmac('sha256', 'test-secret-not-a-real-one').update(payload).digest('base64url')}`;
    const confirmed = await fetch(`${baseUrl}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }) });
    assert.equal(confirmed.status, 200, await confirmed.clone().text());
    const result = await confirmed.json();
    assert.match(result.filesNotice, /קובץ אחד לא צורף/, 'the confirmation says a file did not come along');
    assert.deepEqual(query(dbPath, 'SELECT file_id, state FROM booking_files').map(r => [r.file_id, r.state]), [['heldFileLATE0001', 'claimed']], 'the file that was good when sent is still attached');
    const replay = await fetch(`${baseUrl}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }) });
    assert.equal((await replay.json()).filesNotice, result.filesNotice, 'a replay returns the same outcome');
  } finally { await stop(); }
});

// A family cannot write its own receipts: what a hold keeps is only what this server verified.
test('a heldFiles field sent in a booking request is ignored: no claim, no protection from the cleanup', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const first = await book(baseUrl, body('נוגה', { email: 'forger@example.com' }));
    assert.equal(first.status, 200, await first.clone().text());
    const forged = [{ id: 'forgedClaimFile01', size: 1, name: 'forged.pdf', expires: Date.now() + 1e12 }];
    const real = signFileToken({ id: 'realFileForHold01', size: 12, name: 'real.pdf' }).token;
    // A known family's booking is held for confirmation: once with only a forged claim, once with a real receipt beside one.
    const sent = [
      await book(baseUrl, body('זר', { email: 'forger@example.com', start: '2027-05-13T10:00:00+03:00', end: '2027-05-13T10:45:00+03:00', heldFiles: forged, heldFilesSkipped: 7 })),
      await book(baseUrl, body('זר', {
        email: 'forger@example.com', start: '2027-05-14T10:00:00+03:00', end: '2027-05-14T10:45:00+03:00',
        heldFiles: forged, heldFilesSkipped: 7, intake: { intake_file_tokens: [real], heldFiles: forged },
      })),
    ];
    for (const reply of sent) { assert.equal(reply.status, 200, await reply.clone().text()); assert.equal((await reply.json()).awaitingConfirmation, true); }
    const holds = query(dbPath, 'SELECT id, body, held_files FROM pending_bookings ORDER BY id');
    assert.equal(holds.length, 2);
    // (A stray `intake.heldFiles` is stored with the rest of the family's intake, as any extra intake key is; nothing reads it.)
    for (const hold of holds) {
      const stored = JSON.parse(hold.body);
      assert.equal(Object.hasOwn(stored, 'heldFiles'), false, 'the request\'s heldFiles is not kept with the hold');
      assert.equal(Object.hasOwn(stored, 'heldFilesSkipped'), false);
    }
    assert.equal(holds[0].held_files, null, 'a forged claim alone leaves the hold with no files');
    assert.deepEqual(JSON.parse(holds[1].held_files), { files: [{ id: 'realFileForHold01', size: 12, name: 'real.pdf', expires: verifyFileToken(real).claims.expires }], skipped: 0 },
      'only the verified receipt is kept, and the forged skipped count is not');
    // What the cleanup reads, and so what it protects, is that column alone.
    const protectedIds = query(dbPath, `SELECT held_files FROM pending_bookings WHERE held_files IS NOT NULL AND status = 'pending'`)
      .flatMap(row => JSON.parse(row.held_files).files.map(file => file.id));
    assert.deepEqual(protectedIds, ['realFileForHold01']);
    // Confirming the second hold claims the real file and never the forged one.
    const [{ id, expires_at: expiresAt }] = query(dbPath, 'SELECT id, expires_at FROM pending_bookings WHERE id = ?', holds[1].id);
    const payload = `p.${id}.${Date.parse(expiresAt)}`;
    const confirm = `${payload}.${createHmac('sha256', 'test-secret-not-a-real-one').update(payload).digest('base64url')}`;
    const confirmed = await fetch(`${baseUrl}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }) });
    assert.equal(confirmed.status, 200, await confirmed.clone().text());
    assert.deepEqual(query(dbPath, 'SELECT file_id FROM booking_files').map(r => r.file_id), ['realFileForHold01']);
    // The same field on an ordinary booking claims nothing either.
    const plain = await book(baseUrl, body('אחר', { start: '2027-05-15T10:00:00+03:00', end: '2027-05-15T10:45:00+03:00', heldFiles: forged }));
    assert.equal(plain.status, 200, await plain.clone().text());
    assert.deepEqual(query(dbPath, 'SELECT file_id FROM booking_files').map(r => r.file_id), ['realFileForHold01']);
  } finally { await stop(); }
});

// A body with no Content-Length has to be read to be measured. The unified runtime reads it itself, so it
// must apply the per-client limit first, and stop at the size cap, rather than buffer and only then ask.
const nextOnly = process.env.MEABECLICK_TEST_RUNTIME !== 'next' && 'The unified runtime reads chunked bodies itself';
const chunkedHeaders = baseUrl => ({ Origin: baseUrl, 'content-type': 'multipart/form-data; boundary=x' });

test('a client over its upload limit is turned away before a chunked body is read; those under it are counted once', { skip: nextOnly }, async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const url = `${baseUrl}/api/book/files`;
    const finished = () => new Promise((resolve, reject) => {
      const req = request(url, { method: 'POST', headers: chunkedHeaders(baseUrl) }, response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject);
      req.write('--x\r\n'); req.end('nothing a file would be\r\n--x--\r\n');
    });
    for (let i = 0; i < BOOKING_FILES.perClient; i++) assert.notEqual(await finished(), 429, `attempt ${i + 1} is within the limit, and counted once, not twice`);

    // The sixth never finishes its body: the answer has to come while the request is still open.
    const answer = await new Promise((resolve, reject) => {
      const req = request(url, { method: 'POST', headers: chunkedHeaders(baseUrl) }, response => {
        response.resume();
        resolve({ status: response.statusCode, bodyStillOpen: !req.writableEnded });
        req.destroy();
      });
      req.on('error', () => {});
      req.write(Buffer.alloc(16 * 1024, 120));
      setTimeout(() => { resolve({ status: null, bodyStillOpen: true }); req.destroy(); }, 8_000).unref();
    });
    assert.deepEqual(answer, { status: 429, bodyStillOpen: true });
  } finally { await stop(); }
});

test('a chunked body that passes the size cap is cut off, not read to its end', { skip: nextOnly }, async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const chunk = Buffer.alloc(256 * 1024, 120);
    const outcome = await new Promise((resolve, reject) => {
      let written = 0;
      let answered = false;
      const req = request(`${baseUrl}/api/book/files`, { method: 'POST', headers: chunkedHeaders(baseUrl) }, response => {
        answered = true;
        let text = '';
        response.on('data', part => { text += part; }).on('end', () => { try { resolve({ status: response.statusCode, written, code: JSON.parse(text).code }); } catch { resolve({ status: response.statusCode, written }); } req.destroy(); });
      });
      req.on('error', error => { if (!answered) reject(error); });
      (function send() {
        if (answered || written > 64 * 1024 * 1024) return;
        written += chunk.length;
        if (req.write(chunk)) setImmediate(send); else req.once('drain', send);
      })();
    });
    assert.equal(outcome.status, 413);
    assert.equal(outcome.code, 'size', 'the answer is the Hebrew one');
    assert.ok(outcome.written < 32 * 1024 * 1024, `the sender was cut off after ${outcome.written} bytes`);
  } finally { await stop(); }
});

// ── the tutors' Drive, faked at Google as the other central Drive journeys do ─────────────────────────────
const workspace = {
  version: 1, ownerEmail: 'owner@example.com', projectFolderId: 'project12345', learningFolderId: 'learning12345', spreadsheetId: 'spreadsheet12345',
  templatesFolderId: 'templates12345', libraryFolderId: 'library12345', studentsFolderId: 'students12345', reviewFolderId: 'review12345',
  studentProfileTemplateId: 'profile12345', lessonBriefTemplateId: 'brief12345',
};
const connection = '/api/frontend/library/connection';
const until = async (read, what, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { const value = await read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.fail(`never happened: ${what}`);
};

async function withDrive(run) {
  const dir = await mkdtemp(join(tmpdir(), 'booking-files-drive-'));
  await writeFile(join(dir, 'workspace.json'), JSON.stringify(workspace));
  const revoked = join(dir, 'revoked');
  const server = await startServer({
    fakeGoogle: true,
    env: {
      LEARNING_GOOGLE_CLIENT_ID: 'synthetic-learning-client', LEARNING_GOOGLE_CLIENT_SECRET: 'synthetic-learning-secret',
      LEARNING_GOOGLE_WORKSPACE_FILE: join(dir, 'workspace.json'), LEARNING_GOOGLE_TOKEN_KEY: 'ab'.repeat(32), FAKE_LEARNING_ABOUT_FAILS: revoked,
    },
  });
  try {
    const { baseUrl } = server;
    const cookie = await login(baseUrl);
    const start = await fetch(`${baseUrl}${connection}?action=connect`, { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl } });
    const provider = new URL((await start.json()).destination);
    const browser = start.headers.getSetCookie()[0].split(';')[0];
    const callback = await fetch(`${baseUrl}/auth/google/callback?${new URLSearchParams({ state: provider.searchParams.get('state'), code: 'learning.synthetic-code', picked_file_ids: workspace.learningFolderId })}`, { redirect: 'manual', headers: { Cookie: `${cookie}; ${browser}` } });
    assert.equal(callback.status, 303);
    const sync = async () => (await (await fetch(`${baseUrl}/api/central-drive`, { headers: { Cookie: cookie } })).json()).phase;
    await until(async () => (await sync()) === 'complete', 'the first sync settles');
    await run({ ...server, cookie, revoke: () => writeFile(revoked, '') });
  } finally { await server.stop(); await rm(dir, { recursive: true, force: true }); }
}

test('with Drive connected a small PDF and one past 4 MB upload, and a booking files both in the student\'s own folder', async () => {
  await withDrive(async ({ baseUrl, dbPath, googleRequests }) => {
    // Only the unified runtime takes a file past 512 KB, so only it offers the control; the route itself works in both.
    assert.equal((await (await fetch(`${baseUrl}/api/frontend/booking`)).json()).fileUploads, next);
    const small = await upload(baseUrl, PDF, 'שאלון.pdf');
    assert.equal(small.status, 200, await small.clone().text());
    const receipts = [(await small.json()).token];
    // Past 4 MB the file goes up in a resumable request; the legacy runtime cannot take a body that large at all.
    if (next) {
      const large = await upload(baseUrl, Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024 + 1024, 32)]), 'גדול.pdf');
      assert.equal(large.status, 200, await large.clone().text());
      receipts.push((await large.json()).token);
    }
    const ids = receipts.map(token => verifyFileToken(token).claims.id);

    const reply = await book(baseUrl, body('תלמיד בדרייב', { intake: { intake_file_tokens: receipts } }));
    assert.equal(reply.status, 200, await reply.clone().text());
    await until(() => query(dbPath, `SELECT count(*) n FROM booking_files WHERE state = 'moved'`)[0].n === ids.length, 'every file moves home');
    assert.deepEqual(query(dbPath, 'SELECT file_id FROM booking_files ORDER BY file_id').map(r => r.file_id), [...ids].sort());

    // Where it went, as Google was told: one folder named for the student, and each file moved into it.
    const calls = googleRequests().filter(r => new URL(r.url).hostname === 'www.googleapis.com');
    const folder = calls.find(r => r.method === 'POST' && r.body?.startsWith('{') && JSON.parse(r.body).name === 'תלמיד בדרייב');
    assert.ok(folder, 'the student\'s folder was made');
    const home = JSON.parse(folder.body).id;
    const moves = calls.filter(r => r.method === 'PATCH' && new URL(r.url).searchParams.get('addParents') === home);
    assert.deepEqual(moves.map(r => new URL(r.url).pathname.split('/').at(-1)).sort(), [...ids].sort(), 'every file went into that folder');
    assert.ok(calls.some(r => r.body?.includes('%PDF-1.7') && r.url.includes('/upload/drive/v3/files')), 'the file\'s own bytes were uploaded');
    assert.equal(calls.filter(r => /\/permissions/.test(r.url)).length, 0, 'no one was given access to a file');
  });
});

test('uploads are offered only while the Drive connection is on and last checked fine', async () => {
  await withDrive(async ({ baseUrl, cookie, revoke }) => {
    const offered = async () => (await (await fetch(`${baseUrl}/api/frontend/booking`)).json()).fileUploads;
    const act = action => fetch(`${baseUrl}/api/central-drive`, { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    const refused = async () => { const r = await upload(baseUrl, PDF); return [r.status, (await r.json()).code]; };
    assert.equal(await offered(), next);

    assert.equal((await act('pause')).status, 200);
    assert.equal(await offered(), false, 'paused');
    assert.deepEqual(await refused(), [503, 'full']);
    assert.equal((await act('resume')).status, 200);
    assert.equal(await offered(), next, 'resumed');

    // Access revoked: the next check fails and is kept on record, and the control goes away until it passes again.
    await revoke();
    const verify = await fetch(`${baseUrl}${connection}?action=verify`, { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl } });
    assert.notEqual(verify.status, 200);
    assert.equal(await offered(), false, 'failed');
    assert.deepEqual(await refused(), [503, 'full']);
  });
});
