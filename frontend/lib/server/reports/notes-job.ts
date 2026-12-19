/**
 * The 'report.notes' job: moves a report's Notability PDF from the database into the lesson's Drive folder.
 * The bytes are deleted only in the same transaction that points the report at its Drive file, so neither a Drive
 * outage nor a crash loses them; a retry after a crash finds the file already uploaded and reuses it.
 */
import { getStudent } from '../accounts.ts';
import { inTransaction } from '../db.ts';
import type { DriveApi } from '../drive/api.ts';
import { ensureFolders } from '../drive/folders.ts';
import { storeFile } from '../drive/files.ts';
import { lessonFolders, studentFolders } from '../drive/layout.ts';
import type { JobHandler } from '../jobs/runner.ts';
import { israelDay } from '../../../../src/lib/dates.ts';

/** A job failure with a short code, such as 'drive-unavailable'. */
export class JobError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

type ReportRow = { id: number; booking_id: number; student_id: number; pdf_sha256: string; notes_file_id: number | null };

export function notesUploadHandler(deps: { drive: () => DriveApi | null }): JobHandler {
  return async (job, { db, now }) => {
    const reportId = Number((job.payload as { reportId?: unknown } | null)?.reportId);
    const report = db.prepare('SELECT id, booking_id, student_id, pdf_sha256, notes_file_id FROM lesson_reports WHERE id = ?')
      .get(reportId) as ReportRow | undefined;
    if (!report) throw new JobError('report-missing');
    const upload = db.prepare('SELECT bytes FROM report_uploads WHERE report_id = ?').get(report.id) as { bytes: Uint8Array } | undefined;
    if (!upload) {
      if (report.notes_file_id !== null) return;
      throw new JobError('upload-missing');
    }

    const api = deps.drive();
    if (!api) throw new JobError('drive-unavailable');
    const studentId = Number(report.student_id), bookingId = Number(report.booking_id);
    const student = getStudent(db, studentId);
    const booking = db.prepare('SELECT start FROM bookings WHERE id = ?').get(bookingId) as { start: string } | undefined;
    if (!student || !booking) throw new JobError('report-missing');
    await ensureFolders(db, api, [
      ...studentFolders({ id: student.id, firstName: student.firstName, lastName: student.lastName }),
      ...lessonFolders(studentId, bookingId, israelDay(booking.start)),
    ], now());

    const folderKey = `students/s${studentId}/lessons/b${bookingId}`;
    const existing = db.prepare(`SELECT id FROM drive_files WHERE folder_key = ? AND kind = 'lesson-notes' AND sha256 = ? AND trashed_at IS NULL
      ORDER BY id LIMIT 1`).get(folderKey, report.pdf_sha256) as { id: number } | undefined;
    const fileId = existing ? Number(existing.id) : (await storeFile(db, api, {
      folderKey, name: 'lesson-notes.pdf', kind: 'lesson-notes', mimeType: 'application/pdf', bytes: new Uint8Array(upload.bytes), studentId,
    }, now())).id;

    inTransaction(db, () => {
      db.prepare('UPDATE lesson_reports SET notes_file_id = ? WHERE id = ?').run(fileId, report.id);
      db.prepare('DELETE FROM report_uploads WHERE report_id = ?').run(report.id);
    });
  };
}
