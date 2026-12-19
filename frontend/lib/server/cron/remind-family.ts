/**
 * The family's reminder before a lesson: one email per booking, sent when the lesson starts 2 to 24 hours from
 * now, to the booking's contact email.
 *
 * Each booking is claimed with a `reminders` row before anything is sent, so two runs at once send it once. A
 * failed send stays failed (the morning health check reports it); its detail never holds an address.
 */
import type { DatabaseSync } from 'node:sqlite';
import { esc, type Mailer, type MailMessage } from '../mail.ts';
import { lessonPlace, placeLine, type LessonMode } from '../../shared/lesson-mode.ts';
import { TUTOR_PHONE } from '../../shared/contact.ts';
import { readTutorCalendar } from '../booking/tutor-calendar.ts';
import { when, type LessonFacts } from '../booking/emails.ts';

export const NEAR_MS = 2 * 3_600_000, FAR_MS = 24 * 3_600_000;

/** Booked lessons starting in [now + 2 h, now + 24 h] with no reminder yet, earliest first. */
export function familyReminderCandidates(db: DatabaseSync, now: Date): number[] {
  const from = new Date(now.getTime() + NEAR_MS).toISOString(), to = new Date(now.getTime() + FAR_MS).toISOString();
  const rows = db.prepare(`SELECT b.id FROM bookings b WHERE b.status = 'booked' AND b.history_only = 0 AND b.start >= ? AND b.start <= ?
    AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.booking_id = b.id AND r.kind = 'before-lesson')
    ORDER BY b.start, b.id`).all(from, to) as { id: number }[];
  return rows.map(r => Number(r.id));
}

export function familyReminderEmail(to: string, f: LessonFacts, tutorPhone: string): MailMessage {
  const subject = 'תזכורת לשיעור הקרוב';
  const wa = `https://wa.me/${tutorPhone.replace(/\D/g, '')}`;
  const paragraphs = [
    [subject],
    [`👤 תלמיד/ה: ${f.studentName}`, `📅 מועד: ${when(f.start)}`, `⏱️ אורך: ${f.minutes} דקות`, placeLine(f.place)],
    ['צריך לשנות או לבטל? כתבו למורה בוואטסאפ:', wa],
  ];
  const text = paragraphs.map(p => p.join('\n')).join('\n\n');
  const html = paragraphs.map(lines => `<p dir="rtl">${lines.map(line =>
    line === wa ? `<a href="${esc(wa)}">${esc(wa)}</a>` : esc(line)).join('<br>')}</p>`).join('\n');
  return { to, subject, text, html };
}

interface Row { id: number; start: string; minutes: number; mode: string; contact_email: string; tutor_id: number; first_name: string; last_name: string; tutor_name: string }

/** An error message cut to 200 characters with every address taken out. */
const safeDetail = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/[^\s<>"']*@[^\s<>"']*/g, '[address]').slice(0, 200) || 'error';

export async function sendFamilyReminders(deps: { db: DatabaseSync; mailer: Mailer | null; now: () => Date }): Promise<{ considered: number; sent: number; failed: number }> {
  const { db } = deps;
  const now = deps.now();
  const at = now.toISOString();
  const claimed: number[] = [];
  for (const id of familyReminderCandidates(db, now)) {
    try {
      db.prepare("INSERT INTO reminders (booking_id, kind, status, at) VALUES (?, 'before-lesson', 'pending', ?)").run(id, at);
      claimed.push(id);
    } catch (e) {
      // Another run claimed it first.
      if (/UNIQUE/.test(String((e as Error).message))) continue;
      throw e;
    }
  }
  const finish = (id: number, status: 'sent' | 'failed', detail: string | null) =>
    db.prepare("UPDATE reminders SET status = ?, detail = ? WHERE booking_id = ? AND kind = 'before-lesson'").run(status, detail, id);
  let sent = 0, failed = 0;
  for (const id of claimed) {
    if (!deps.mailer) { finish(id, 'failed', 'no mailer'); failed++; continue; }
    const b = db.prepare(`SELECT b.id, b.start, b.minutes, b.mode, b.contact_email, b.tutor_id, s.first_name, s.last_name, t.name AS tutor_name
      FROM bookings b JOIN students s ON s.id = b.student_id JOIN tutors t ON t.id = b.tutor_id WHERE b.id = ?`).get(id) as unknown as Row;
    const facts: LessonFacts = {
      studentName: `${b.first_name} ${b.last_name}`, tutorName: b.tutor_name, start: b.start, minutes: Number(b.minutes),
      place: lessonPlace(b.mode as LessonMode, readTutorCalendar(db, Number(b.tutor_id))?.meetUrl ?? null), topic: '',
    };
    try {
      await deps.mailer.send(familyReminderEmail(b.contact_email, facts, TUTOR_PHONE));
      finish(id, 'sent', null);
      sent++;
    } catch (e) {
      finish(id, 'failed', safeDetail(e));
      failed++;
    }
  }
  return { considered: claimed.length, sent, failed };
}
