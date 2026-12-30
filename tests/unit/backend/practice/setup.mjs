// Shared setup for the homework tests (not a test file itself): a filed report and its generated homework draft.
import assert from 'node:assert/strict';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { reportHomeworkHandler } from '../../../../frontend/lib/server/practice/homework-job.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { jobsByKey } from '../../../../frontend/lib/server/jobs/queue.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { addBooking, HOUR, loopDb, now } from '../tutor/loop-fixture.mjs';
import { fakeModel, homeworkAnswer } from './fakes.mjs';

export const pdf = Buffer.from('%PDF-1.7\nlesson page\n');

/** loopDb's "Test Student" (grade 8), a lesson an hour ago, a report marking alg.mid red and alg.base yellow, and its draft. */
export async function homeworkDraft({ answer = homeworkAnswer(), loop = {} } = {}) {
  const s = loopDb(loop);
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR });
  const r = fileReport({ db: s.db, master: s.master, now: () => now }, {
    tutor: s.tutor, bookingId, pdf, note: '', marks: [{ node: 'alg.mid', color: 'red' }, { node: 'alg.base', color: 'yellow' }],
  });
  assert.equal(r.kind, 'filed');
  const job = jobsByKey(s.db, `report:${r.reportId}:homework`)[0];
  await reportHomeworkHandler({ master: s.master, drive: () => d.api, model: fakeModel([answer]) })(job, { db: s.db, now: () => now });
  const item = s.db.prepare("SELECT id FROM library_items WHERE kind = 'homework'").get();
  assert.ok(item, 'the draft was made');
  const deps = { db: s.db, master: s.master, drive: () => d.api, now: () => now };
  return { ...s, d, deps, bookingId, reportId: r.reportId, itemId: Number(item.id) };
}

export const uploads = d => d.calls.filter(c => c.op === 'upload').length;

/** The draft approved as it is by the student's tutor: an open homework assignment. */
export async function approvedHomework({ before = () => {}, ...opts } = {}) {
  const { saveHomework } = await import('../../../../frontend/lib/server/practice/review.ts');
  const s = await homeworkDraft(opts);
  before(s);
  const file = s.db.prepare("SELECT drive_id FROM drive_files WHERE kind = 'homework-version'").get();
  const hw = JSON.parse(new TextDecoder().decode(s.d.files.get(file.drive_id).bytes));
  const r = await saveHomework(s.deps, { tutor: s.tutor, itemId: s.itemId, edit: { baseVersion: 1, questions: hw.questions.map(q => ({ id: q.id, prompt: q.prompt })), approve: true } });
  assert.equal(r.kind, 'saved');
  const a = s.db.prepare('SELECT id FROM assignments').get();
  return { ...s, assignmentId: Number(a.id), homework: hw };
}

const pad = (head, n = 64) => { const b = new Uint8Array(n); b.set(head); return b; };
export const jpeg = (n = 64) => pad([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46], n);
export const heic = () => pad([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
export const pdfBytes = () => new TextEncoder().encode('%PDF-1.4\nanswer\n');

/** A ZIP whose central directory names these entries (enough for the sniffer to call it a .docx). */
export function zip(names) {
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
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}
export const docx = () => zip(['[Content_Types].xml', 'word/document.xml', '_rels/.rels']);

/** A HEIC converter that returns JPEG bytes and counts its calls. */
export function fakeConverter() {
  const c = { calls: 0, fail: false };
  c.convert = async bytes => {
    c.calls++;
    if (c.fail) throw new Error('cannot decode');
    return jpeg(bytes.byteLength);
  };
  return c;
}
