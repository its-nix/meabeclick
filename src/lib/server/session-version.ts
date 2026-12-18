/**
 * Server-side revocation for signed session cookies.
 *
 * Every subject a session can name (a tutor, a family account, one student)
 * has a `session_version` column. A token carries the version it was minted
 * under and is refused once the row's version has moved on, so raising it
 * signs that subject out everywhere. A token with no version field (minted
 * before migration 089) counts as version 0.
 */
import { handle, inTransaction } from './db.ts';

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

export function accountInboxProven(accountId: number): boolean {
  const row = handle().prepare('SELECT email_verified_at FROM accounts WHERE id = ?')
    .get(accountId) as { email_verified_at: string | null } | undefined;
  return !!row?.email_verified_at;
}

/**
 * The account has just proved it controls its inbox (redeemed a link that was
 * emailed to it, confirmed a held booking from that email, or signed in with
 * a verified Google address that is its own).
 *
 * A booking that creates an account signs the booker in without that proof,
 * and gives them a link and possibly a Google sign-in. The first proof ends
 * every session from before it, cancels the links that were not sent to the
 * address (so none can open a session afterwards) and removes Google sign-ins
 * linked in the meantime. Later proofs leave the family's devices alone.
 */
export function proveAccountInbox(accountId: number): void {
  inTransaction(() => {
    const now = new Date().toISOString();
    const first = handle().prepare(`
      UPDATE accounts SET email_verified_at = ?, session_version = session_version + 1
      WHERE id = ? AND email_verified_at IS NULL
    `).run(now, accountId).changes === 1;
    if (!first) return;
    handle().prepare(`
      UPDATE access_credentials SET revoked_at = ?, audit_reason = 'superseded'
      WHERE scope_kind = 'account' AND scope_id = ? AND proves_inbox = 0
        AND consumed_at IS NULL AND revoked_at IS NULL
    `).run(now, accountId);
    handle().prepare(`DELETE FROM google_identities WHERE scope_kind = 'account' AND scope_id = ? AND provisional = 1`)
      .run(accountId);
  });
}
