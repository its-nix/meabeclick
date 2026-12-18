/**
 * Short-lived, single-use credentials for passwordless family entry.
 *
 * Raw secrets exist only in the issuance response. SQLite stores keyed
 * hashes, redemption is one conditional UPDATE, and reissue revokes older
 * unused credentials for exactly the same account/student scope.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { handle, inTransaction } from './db.ts';
import type { FamilyIdentity, FamilyKind } from './family-auth.ts';
import { proveAccountInbox, revokeSessions } from './session-version.ts';

const TTL_MS = 15 * 60 * 1000;
const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_AUDIT_ROWS = 10_000;

export type CredentialIssuer = {
  type: 'self_service' | 'parent' | 'admin' | 'system';
  id?: number | null;
};

type IssueOptions = {
  /** Said at every issue, never assumed. True only for a link that goes to the
   *  account's own address, or that a tutor hands to the family: redeeming it
   *  shows the family has it. False for one handed to whoever made the request
   *  (the booking response) or copied to staff: redeeming it proves nothing
   *  about the inbox. */
  provesInbox: boolean;
  /** Keep the account's other unused links valid, so this extra one does not
   *  cancel the emailed link issued just before it. */
  keepOthers?: boolean;
};

type IssuedLink = {
  id: string;
  link: string;
  createdAt: number;
  expiresAt: number;
};

// Same fallback as family-auth.ts: with no SESSION_SECRET every restart
// forgets the key, so outstanding links stop working rather than hashing
// under a key anyone knows.
const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
// A key of its own, derived from the session secret under a distinct label, so
// a stored hash is useless for forging a session token and vice versa.
const HASH_KEY = createHmac('sha256', SECRET).update('access-credential-hash-v1').digest();

function digest(secret: string): string {
  return createHmac('sha256', HASH_KEY).update(`link:${secret}`).digest('hex');
}

/** How links were stored before the keyed hash. Credentials issued before that
 *  change live at most INVITATION_TTL_MS and are still found by it; once that
 *  long has passed since the deploy, this and its uses can go. */
function legacyDigest(secret: string): string {
  return createHash('sha256').update(`link:${secret}`).digest('hex');
}

function insertCredential(
  scopeKind: FamilyKind,
  scopeId: number,
  secret: string,
  issuer: CredentialIssuer,
  createdAt: string,
  expiresAt: string,
  provesInbox: boolean,
): string {
  const id = randomUUID();
  handle().prepare(`
    INSERT INTO access_credentials (
      id, channel, scope_kind, scope_id, secret_hash, created_at, expires_at,
      consumed_at, revoked_at, issuer_type, issuer_id, audit_reason, proves_inbox
    ) VALUES (?, 'link', ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 'issued', ?)
  `).run(
    id, scopeKind, scopeId, digest(secret), createdAt, expiresAt,
    issuer.type, issuer.id ?? null, provesInbox ? 1 : 0,
  );
  return id;
}

function revokeUnused(scopeKind: FamilyKind, scopeId: number, now: string): void {
  handle().prepare(`
    UPDATE access_credentials
    SET revoked_at = ?, audit_reason = 'superseded'
    WHERE scope_kind = ? AND scope_id = ?
      AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
  `).run(now, scopeKind, scopeId, now);
}

function linkFor(secret: string): string {
  const site = process.env.SITE_URL?.replace(/\/+$/, '') ?? '';
  return `${site}/enter#${secret}`;
}

/** Outcomes for a credential that exists. Secrets that match none are counted, not recorded (see `rejected`). */
type AuditOutcome = 'consumed' | 'unknown' | 'expired' | 'replayed' | 'revoked';

/** Secrets that were malformed or matched nothing. They are not evidence about
 *  any credential, and anyone can send unlimited junk, so they are counted
 *  here instead of written to the capped audit table, where they could push
 *  out the rows that are. Reset by a restart. */
const rejected = { malformed: 0, unknown: 0 };
export const rejectedCredentialCounts = (): Readonly<typeof rejected> => ({ ...rejected });

function recordAudit(credentialId: string | null, outcome: AuditOutcome, at: string): void {
  const inserted = handle().prepare(`
    INSERT INTO access_credential_audit (credential_id, outcome, at) VALUES (?, ?, ?)
  `).run(credentialId, outcome, at);
  const newestId = Number(inserted.lastInsertRowid);
  if (newestId > MAX_AUDIT_ROWS) {
    handle().prepare(`DELETE FROM access_credential_audit WHERE id <= ?`)
      .run(newestId - MAX_AUDIT_ROWS);
  }
}

export function issueAccountCredential(accountId: number, issuer: CredentialIssuer, options: IssueOptions): IssuedLink {
  return inTransaction(() => {
    const createdAt = Date.now();
    const createdIso = new Date(createdAt).toISOString();
    const expiresAt = createdAt + TTL_MS;
    const secret = randomBytes(32).toString('base64url');
    if (!options.keepOthers) revokeUnused('account', accountId, createdIso);
    const id = insertCredential(
      'account', accountId, secret, issuer, createdIso, new Date(expiresAt).toISOString(), options.provesInbox,
    );
    return { id, link: linkFor(secret), createdAt, expiresAt };
  });
}

export function issueStudentCredentials(studentId: number, issuer: CredentialIssuer): IssuedLink {
  return inTransaction(() => {
    const createdAt = Date.now();
    const createdIso = new Date(createdAt).toISOString();
    const expiresAt = createdAt + INVITATION_TTL_MS;
    const secret = randomBytes(32).toString('base64url');
    revokeUnused('student', studentId, createdIso);
    // Ends the sessions the previous link opened, here and on every device.
    revokeSessions('student', studentId);
    const id = insertCredential('student', studentId, secret, issuer, createdIso, new Date(expiresAt).toISOString(), false);
    return { id, link: linkFor(secret), createdAt, expiresAt };
  });
}

export function consumeLinkCredential(rawSecret: unknown): FamilyIdentity | null {
  const secret = String(rawSecret ?? '');
  const now = new Date().toISOString();
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) {
    rejected.malformed += 1;
    return null;
  }
  return inTransaction(() => {
    const row = handle().prepare(`
      SELECT id, scope_kind, scope_id, expires_at, consumed_at, revoked_at, proves_inbox FROM access_credentials
      WHERE channel = 'link' AND secret_hash IN (?, ?)
    `).get(digest(secret), legacyDigest(secret)) as {
      id: string; scope_kind: FamilyKind; scope_id: number;
      expires_at: string; consumed_at: string | null; revoked_at: string | null; proves_inbox: number;
    } | undefined;
    if (!row) {
      rejected.unknown += 1;
      return null;
    }
    const updated = handle().prepare(`
      UPDATE access_credentials
      SET consumed_at = ?, audit_reason = 'consumed'
      WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
    `).run(now, row.id, now);
    const outcome = updated.changes === 1
      ? 'consumed'
      : row.revoked_at ? 'revoked' : row.consumed_at ? 'replayed' : row.expires_at <= now ? 'expired' : 'unknown';
    recordAudit(row.id, outcome, now);
    if (updated.changes !== 1) return null;
    return redeemed(row);
  });
}

/** What a successful redemption leaves behind, whichever way the link was opened:
 *  the identity it opens, and the inbox proof when this link carries one. */
function redeemed(row: { scope_kind: FamilyKind; scope_id: number; proves_inbox: number }): FamilyIdentity {
  if (row.scope_kind === 'account' && row.proves_inbox) proveAccountInbox(row.scope_id);
  return { kind: row.scope_kind, id: row.scope_id };
}

/** Read only: neither a chat preview nor starting Google consumes the invitation. */
export function peekLinkCredential(secret: unknown): { credentialId: string; identity: FamilyIdentity } | null {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  const row = handle().prepare(`SELECT id, scope_kind, scope_id FROM access_credentials
    WHERE channel = 'link' AND secret_hash IN (?, ?) AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?`)
    .get(digest(secret), legacyDigest(secret), new Date().toISOString()) as { id: string; scope_kind: FamilyKind; scope_id: number } | undefined;
  return row ? { credentialId: row.id, identity: { kind: row.scope_kind, id: row.scope_id } } : null;
}

/** Server-only handle captured before OAuth; recheck expiry/revocation at completion. */
export function consumeCredentialId(id: string): FamilyIdentity | null {
  return inTransaction(() => {
    const now = new Date().toISOString();
    const row = handle().prepare(`SELECT scope_kind, scope_id, proves_inbox FROM access_credentials WHERE id = ? AND channel = 'link'`)
      .get(id) as { scope_kind: FamilyKind; scope_id: number; proves_inbox: number } | undefined;
    if (!row) return null;
    const result = handle().prepare(`UPDATE access_credentials SET consumed_at = ?, audit_reason = 'consumed'
      WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?`).run(now, id, now);
    if (result.changes !== 1) return null;
    recordAudit(id, 'consumed', now);
    return redeemed(row);
  });
}
