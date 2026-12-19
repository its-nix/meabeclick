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
