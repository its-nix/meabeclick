import type { DatabaseSync } from 'node:sqlite';
import { normalizeEmail } from '../accounts.ts';
import { hashToken, newToken, TOKEN_PATTERN } from './tokens.ts';

/** A link someone asks for by email: one use, 20 minutes. */
export const EMAIL_LINK_MINUTES = 20;
/** A link the site sends in the booking email or on WhatsApp: many uses, 30 days. */
export const SENT_LINK_DAYS = 30;

function insert(db: DatabaseSync, kind: 'email' | 'sent', email: string, studentId: number | null, now: Date, ms: number): string {
  const token = newToken();
  db.prepare('INSERT INTO sign_in_links (token_hash, kind, email, student_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), kind, email, studentId, now.toISOString(), new Date(now.getTime() + ms).toISOString());
  return token;
}

/** A one-use sign-in link for an email, or null when the email is on no student. The picker decides the student. */
export function issueEmailLink(db: DatabaseSync, email: string, now: Date): string | null {
  const normal = normalizeEmail(email);
  if (!normal || !db.prepare('SELECT 1 FROM student_emails WHERE email = ?').get(normal)) return null;
  return insert(db, 'email', normal, null, now, EMAIL_LINK_MINUTES * 60_000);
}

/** A reusable sign-in link to one student's page, for the booking email and WhatsApp. */
export function issueSentLink(db: DatabaseSync, studentId: number, email: string, now: Date): string {
  const normal = normalizeEmail(email);
  if (!normal || !db.prepare('SELECT 1 FROM student_emails WHERE email = ? AND student_id = ?').get(normal, studentId)) {
    throw new Error('the email is not on this student');
  }
  return insert(db, 'sent', normal, studentId, now, SENT_LINK_DAYS * 24 * 3_600_000);
}

/** Who a link signs in, or null. Emailed links are used up here; sent links stay good until they expire. */
export function redeemLink(db: DatabaseSync, token: string, now: Date): { email: string; studentId: number | null } | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  const at = now.toISOString();
  const row = db.prepare('SELECT kind, email, student_id FROM sign_in_links WHERE token_hash = ? AND expires_at > ?').get(hash, at) as
    { kind: 'email' | 'sent'; email: string; student_id: number | null } | undefined;
  if (!row) return null;
  if (row.kind === 'email') {
    const used = db.prepare('UPDATE sign_in_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').run(at, hash, at);
    if (Number(used.changes) !== 1) return null;
  }
  const studentId = row.student_id === null ? null : Number(row.student_id);
  const stillOn = studentId === null
    ? db.prepare('SELECT 1 FROM student_emails WHERE email = ?').get(row.email)
    : db.prepare('SELECT 1 FROM student_emails WHERE email = ? AND student_id = ?').get(row.email, studentId);
  return stillOn ? { email: row.email, studentId } : null;
}
