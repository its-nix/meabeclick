/**
 * The report reminder: an email to the lesson's tutor when a lesson ended 30 minutes to 3 days ago without a report.
 * Once per booking, and marked only after the email went out, so a failed send is tried again on the next run.
 */
import type { DatabaseSync } from 'node:sqlite';
import { esc, type Mailer, type MailMessage } from '../mail.ts';
import { lessonWhen } from '../../shared/dates.ts';

export const SETTLE_MS = 30 * 60_000, CHASE_MS = 3 * 86_400_000;

export function reminderCandidates(db: DatabaseSync, now: Date): { bookingId: number; tutorEmail: string; tutorName: string; studentName: string; start: string }[] {
  const from = new Date(now.getTime() - CHASE_MS).toISOString(), to = new Date(now.getTime() - SETTLE_MS).toISOString();
  return (db.prepare(`SELECT b.id, b.start, t.email, t.name, s.first_name, s.last_name FROM bookings b
    JOIN tutors t ON t.id = b.tutor_id JOIN students s ON s.id = b.student_id
    WHERE b.status = 'booked' AND b.history_only = 0 AND b."end" >= ? AND b."end" <= ?
      AND NOT EXISTS (SELECT 1 FROM lesson_reports r WHERE r.booking_id = b.id)
      AND NOT EXISTS (SELECT 1 FROM report_prompts p WHERE p.booking_id = b.id)
    ORDER BY b."end", b.id`).all(from, to) as { id: number; start: string; email: string; name: string; first_name: string; last_name: string }[])
    .map(r => ({ bookingId: Number(r.id), tutorEmail: r.email, tutorName: r.name, studentName: `${r.first_name} ${r.last_name}`, start: r.start }));
}

export function reportPromptEmail(to: string, f: { tutorName: string; studentName: string; start: string; link: string }): MailMessage {
  const w = lessonWhen(f.start);
  const when = `${w.date} בשעה ${w.time}`;
  const paragraphs = [
    [`שלום ${f.tutorName},`],
    [`השיעור עם ${f.studentName} הסתיים (${when}), והדיווח עוד לא נשמר. אפשר למלא אותו כאן:`, f.link],
    ['אם כבר דיווחת, אפשר להתעלם מהמייל.'],
    ['מאה בקליק'],
  ];
  const text = paragraphs.map(p => p.join('\n')).join('\n\n');
  const html = paragraphs.map(lines => `<p dir="rtl">${lines.map(line =>
    line === f.link ? `<a href="${esc(line)}">${esc(line)}</a>` : esc(line)).join('<br>')}</p>`).join('\n');
  return { to, subject: `דיווח שיעור: ${f.studentName}, ${when}`, text, html };
}

export async function sendReportPrompts(deps: { db: DatabaseSync; mailer: Mailer | null; siteUrl: string; now: () => Date }):
  Promise<{ considered: number; emailed: number; failed: number }> {
  const candidates = reminderCandidates(deps.db, deps.now());
  let emailed = 0, failed = 0;
  for (const c of candidates) {
    if (!deps.mailer) { failed++; continue; }
    try {
      await deps.mailer.send(reportPromptEmail(c.tutorEmail, { ...c, link: `${deps.siteUrl}/tutor/report/${c.bookingId}` }));
    } catch (e) {
      failed++;
      console.error(`report prompt for booking ${c.bookingId} failed: ${(e as { code?: unknown }).code ?? 'error'}`);
      continue;
    }
    deps.db.prepare('INSERT OR IGNORE INTO report_prompts (booking_id, sent_at) VALUES (?, ?)').run(c.bookingId, deps.now().toISOString());
    emailed++;
  }
  return { considered: candidates.length, emailed, failed };
}
