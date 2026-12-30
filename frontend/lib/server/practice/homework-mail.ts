/**
 * The 'homework.mail' job: tells the family that approved homework waits on the student page. Approval queues one job
 * per email on the student, so a retry never writes again to an address that already got it. The payload holds ids only.
 */
import type { DatabaseSync } from 'node:sqlite';
import { issueSentLink } from '../auth/links.ts';
import { html, SIGN_OFF, text } from '../booking/emails.ts';
import { enqueueJob } from '../jobs/queue.ts';
import type { JobHandler } from '../jobs/runner.ts';
import type { Mailer, MailMessage } from '../mail.ts';
import { JobError } from '../reports/notes-job.ts';

export function homeworkReadyEmail(to: string, firstName: string, pageLink: string): MailMessage {
  const subject = `שיעורי הבית של ${firstName} מחכים בדף האישי`;
  const paragraphs = [
    ['שלום,'],
    [`יש שיעורי בית חדשים בשביל ${firstName}. הם בדף האישי, בלשונית תרגול:`, pageLink],
    ['פותרים כל שאלה על דף, מצלמים ושולחים לבדיקה.'],
    [SIGN_OFF],
  ];
  return { to, subject, text: text(paragraphs), html: html(paragraphs, [pageLink]) };
}

export function queueHomeworkMails(db: DatabaseSync, a: { studentId: number; versionId: number }, now: Date): void {
  const { id } = db.prepare('SELECT id FROM assignments WHERE student_id = ? AND version_id = ?').get(a.studentId, a.versionId) as { id: number };
  for (const e of db.prepare('SELECT id FROM student_emails WHERE student_id = ? ORDER BY id').all(a.studentId) as { id: number }[]) {
    enqueueJob(db, { kind: 'homework.mail', key: `homework:${id}:mail:${e.id}`, studentId: a.studentId, payload: { assignmentId: Number(id), emailId: Number(e.id) } }, now);
  }
}

export function homeworkMailHandler(deps: { mailer: () => Mailer | null; siteUrl: string }): JobHandler {
  return async (job, { db, now }) => {
    const p = job.payload as { assignmentId: number; emailId: number };
    // Gone when the address left the student or the homework was already sent for checking.
    const row = db.prepare(`SELECT e.email, s.id, s.first_name FROM assignments a JOIN students s ON s.id = a.student_id
      JOIN student_emails e ON e.student_id = s.id AND e.id = ? WHERE a.id = ? AND a.status = 'open'`).get(p.emailId, p.assignmentId) as
      { email: string; id: number; first_name: string } | undefined;
    if (!row) return;
    const mailer = deps.mailer();
    if (!mailer || !deps.siteUrl) throw new JobError('mail-unavailable');
    const link = `${deps.siteUrl}/signin/link?t=${issueSentLink(db, Number(row.id), row.email, now())}`;
    await mailer.send(homeworkReadyEmail(row.email, row.first_name, link));
  };
}
