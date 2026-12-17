/**
 * Server-side revocation for signed session cookies.
 *
 * Every subject a session can name (a tutor, a family account, one student)
 * has a `session_version` column. A token carries the version it was minted
 * under and is refused once the row's version has moved on, so raising it
 * signs that subject out everywhere. A token with no version field (minted
 * before migration 088) counts as version 0.
 */
import { handle } from './db.ts';

export type SessionSubject = 'teacher' | 'account' | 'student';

// Fixed names, never request input: they are spliced into the SQL below.
const TABLE: Record<SessionSubject, string> = { teacher: 'teachers', account: 'accounts', student: 'students_v2' };

/** The subject's current version, or null when the row no longer exists. */
export function sessionVersion(subject: SessionSubject, id: number): number | null {
  const row = handle().prepare(`SELECT session_version FROM ${TABLE[subject]} WHERE id = ?`)
    .get(id) as { session_version: number } | undefined;
  return row?.session_version ?? null;
}

/** Ends every session of this subject. A session minted afterwards is unaffected. */
export function revokeSessions(subject: SessionSubject, id: number): void {
  handle().prepare(`UPDATE ${TABLE[subject]} SET session_version = session_version + 1 WHERE id = ?`).run(id);
}

/**
 * The account has just proved it controls its inbox (redeemed an emailed link,
 * confirmed a booking from it, or signed in with a verified Google address).
 * A booking that creates an account signs the booker in without that proof,
 * so the first proof ends every session from before it. Later proofs leave
 * the family's remembered devices alone.
 */
export function proveAccountInbox(accountId: number): void {
  handle().prepare(`
    UPDATE accounts SET email_verified_at = ?, session_version = session_version + 1
    WHERE id = ? AND email_verified_at IS NULL
  `).run(new Date().toISOString(), accountId);
}
