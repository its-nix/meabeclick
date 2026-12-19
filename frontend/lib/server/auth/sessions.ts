import type { DatabaseSync } from 'node:sqlite';
import { activeTutorById, isPayer, normalizeEmail, type Tutor } from '../accounts.ts';
import { hashToken, newToken, TOKEN_PATTERN } from './tokens.ts';

export const TUTOR_SESSION_DAYS = 7, FAMILY_GOOGLE_SESSION_DAYS = 180, LINK_SESSION_HOURS = 12;
const HOUR = 3_600_000, DAY = 24 * HOUR;

export type NewSession = { kind: 'tutor'; tutorId: number } | { kind: 'family'; email: string; studentId: number | null };
export type Session =
  | { kind: 'tutor'; tutor: Tutor }
  | { kind: 'family'; email: string; studentId: number | null; isPayer: boolean };

/**
 * Persistent sessions come from Google: 7 days for a tutor, 180 for a family.
 * A session from a link lives in the browser session only, and 12 hours at most on the server.
 */
export function createSession(db: DatabaseSync, s: NewSession, persistent: boolean, now: Date): { token: string; expiresAt: Date; persistent: boolean } {
  if (s.kind === 'tutor' && !persistent) throw new Error('a tutor session is always persistent');
  const ms = !persistent ? LINK_SESSION_HOURS * HOUR : s.kind === 'tutor' ? TUTOR_SESSION_DAYS * DAY : FAMILY_GOOGLE_SESSION_DAYS * DAY;
  const expiresAt = new Date(now.getTime() + ms);
  const token = newToken();
  let email: string | null = null;
  if (s.kind === 'family') {
    email = normalizeEmail(s.email);
    if (!email) throw new Error('a family session needs an email');
  }
  db.prepare('INSERT INTO sessions (token_hash, kind, tutor_id, email, student_id, persistent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    hashToken(token), s.kind, s.kind === 'tutor' ? s.tutorId : null, email, s.kind === 'family' ? s.studentId : null,
    persistent ? 1 : 0, now.toISOString(), expiresAt.toISOString(),
  );
  return { token, expiresAt, persistent };
}

type Row = { token_hash: string; kind: 'tutor' | 'family'; tutor_id: number | null; email: string | null; student_id: number | null; expires_at: string };

const emailOnStudent = (db: DatabaseSync, email: string, studentId: number) =>
  !!db.prepare('SELECT 1 FROM student_emails WHERE email = ? AND student_id = ?').get(email, studentId);
const emailOnAnyStudent = (db: DatabaseSync, email: string) =>
  !!db.prepare('SELECT 1 FROM student_emails WHERE email = ?').get(email);

/** The live session for a token, or null. Every read rechecks that the tutor is active and the email is still on its student. */
export function readSession(db: DatabaseSync, token: string | undefined, now: Date): Session | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  const row = db.prepare('SELECT token_hash, kind, tutor_id, email, student_id, expires_at FROM sessions WHERE token_hash = ?').get(hash) as Row | undefined;
  if (!row) return null;
  if (row.expires_at <= now.toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  if (row.kind === 'tutor') {
    const tutor = activeTutorById(db, Number(row.tutor_id));
    return tutor ? { kind: 'tutor', tutor } : null;
  }
  const email = row.email as string;
  const studentId = row.student_id === null ? null : Number(row.student_id);
  if (studentId === null ? !emailOnAnyStudent(db, email) : !emailOnStudent(db, email, studentId)) return null;
  return { kind: 'family', email, studentId, isPayer: studentId !== null && isPayer(db, studentId, email) };
}

/** Points a family session at one of the students its email is on. False for any other student. */
export function selectStudent(db: DatabaseSync, token: string, studentId: number, now: Date): boolean {
  const session = readSession(db, token, now);
  if (!session || session.kind !== 'family' || !Number.isInteger(studentId)) return false;
  if (!emailOnStudent(db, session.email, studentId)) return false;
  db.prepare('UPDATE sessions SET student_id = ? WHERE token_hash = ?').run(studentId, hashToken(token));
  return true;
}

export function endSession(db: DatabaseSync, token: string): void {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
