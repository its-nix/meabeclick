/**
 * Migration 089 - sessions that can be revoked on the server.
 *
 * A signed session cookie carries its own expiry, so until now the only way to
 * end one early was to rotate SESSION_SECRET and sign everyone out. Each
 * subject a session can name now has a counter, and the signed token carries
 * the counter it was minted under: raising the counter ends every session for
 * that subject at once. Tokens minted before this migration carry no counter
 * and count as 0, so nobody is signed out by the deploy.
 *
 * `accounts.email_verified_at` is when the account first proved its inbox (a
 * redeemed link, a confirmed booking or a Google sign-in). A booking that
 * creates an account signs the booker in without proving that, so the first
 * proof raises the account's counter and ends any session from before it.
 * Accounts that already proved their inbox keep their sessions: they are
 * marked here from the credentials and Google sign-ins on record.
 */
export const sql = `
ALTER TABLE teachers ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students_v2 ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN email_verified_at TEXT;

UPDATE accounts SET email_verified_at = created_at
WHERE id IN (SELECT scope_id FROM access_credentials WHERE scope_kind = 'account' AND consumed_at IS NOT NULL)
   OR id IN (SELECT scope_id FROM google_identities WHERE scope_kind = 'account');
`;
