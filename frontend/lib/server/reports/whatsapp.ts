/** The "send on WhatsApp" button after a report: wa.me to the booking's phone, with a sign-in link to the student page. */
import type { DatabaseSync } from 'node:sqlite';
import { issueSentLink } from '../auth/links.ts';
import { getBooking } from '../booking/store.ts';
import { waNumber } from '../../../../src/lib/contact.ts';

export function familyMessage(f: { tutorName: string; studentFirstName: string; link: string }): string {
  return `שלום, כאן ${f.tutorName} ממאה בקליק.\nסיימנו את השיעור עם ${f.studentFirstName}. סיכום השיעור והדף מהשיעור מחכים בדף האישי, ושם יופיע גם התרגול:\n${f.link}`;
}

export function whatsappUrl(phone: string, text: string): string {
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
}

/** A sent link signs in for the browser session only. The booking's contact email first, then the payer's, else plain sign-in. */
function pageLink(db: DatabaseSync, studentId: number, contactEmail: string, siteUrl: string, now: Date): string {
  const payer = db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(studentId) as { email: string } | undefined;
  for (const email of [contactEmail, payer?.email]) {
    if (!email) continue;
    try {
      return `${siteUrl}/signin/link?t=${issueSentLink(db, studentId, email, now)}`;
    } catch {
      // that email is no longer on the student
    }
  }
  return `${siteUrl}/signin`;
}

export function sendToFamilyUrl(db: DatabaseSync, bookingId: number, siteUrl: string, now: Date): string {
  const b = getBooking(db, bookingId);
  if (!b) throw new Error(`no booking ${bookingId}`);
  const tutor = db.prepare('SELECT name FROM tutors WHERE id = ?').get(b.tutorId) as { name: string };
  const student = db.prepare('SELECT first_name FROM students WHERE id = ?').get(b.studentId) as { first_name: string };
  const link = pageLink(db, b.studentId, b.contactEmail, siteUrl, now);
  return whatsappUrl(b.phone, familyMessage({ tutorName: tutor.name, studentFirstName: student.first_name, link }));
}
