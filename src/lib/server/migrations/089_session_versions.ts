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
 * `accounts.email_verified_at` is when the account first proved its inbox: it
 * redeemed a link that was only ever sent to the account's address, confirmed
 * a held booking from that address, or signed in with a verified Google
 * address. A booking that creates an account signs the booker in without
 * proving that, and hands them a link of their own (`proves_inbox` = 0), so
 * neither counts. The first real proof raises the account's counter and ends
 * every session from before it, cancels every link of that kind still unused,
 * and removes any Google sign-in linked to the account in the meantime.
 *
 * Nothing is backfilled: an old consumed link may have been the one handed to
 * a booker, so no record on file shows the owner ever proved the inbox. Each
 * family's first proof after this migration signs its other devices out once.
 */
export const sql = `
ALTER TABLE teachers ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students_v2 ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN email_verified_at TEXT;

-- Proof is explicit at issuance. A link issued before this migration has unknown
-- provenance (it may be the one a booking handed back), so it does not count.
ALTER TABLE access_credentials ADD COLUMN proves_inbox INTEGER NOT NULL DEFAULT 0;
-- A Google identity linked to an account whose inbox was not yet proven, with an
-- address that did not match it. The first proof removes it. Identities that
-- exist now are not marked: nothing shows which of them were made that way.
ALTER TABLE google_identities ADD COLUMN provisional INTEGER NOT NULL DEFAULT 0;
`;
