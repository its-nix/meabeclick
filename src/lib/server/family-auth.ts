/**
 * Family access: magic links in, a signed session cookie afterwards.
 *
 * ## What this replaces
 *
 * A password the parent invented once during booking, which was never
 * echoed back, never sent to them, blocked from password managers by
 * `autocomplete="off"`, and then demanded by three later screens. Its only
 * recovery path was messaging the tutor. It was also globally unique across
 * all families, so a returning parent could be told their own password
 * belonged to someone else.
 *
 * Nothing here is memorized. Identity travels in a link the product sends
 * to an address the family already controls.
 *
 * ## The two session kinds
 *
 * `account` reaches the whole account — every student under it, plus the
 * parent view. It is minted for the address on the account and nowhere
 * else.
 *
 * `student` reaches exactly one student's own board. A parent mints one
 * from their portal and forwards it to their child, whose device then
 * holds it. A child with a student token can never see the parent view or
 * a sibling's board, which is the entire reason the two kinds exist rather
 * than one shared secret — the split the PRD left open as "הפין משותף
 * להורה+תלמיד — זה מכוון או שצריך הפרדה?".
 *
 * ## How long sessions last
 *
 * Entry links are separate, server-stored one-time credentials in
 * access-credentials.ts. This module signs only the session cookie
 * established after a successful exchange. Only a Google sign-in gets the
 * six-month persistent session; an email link, a booking or a child's code
 * gets a browser-session cookie whose token also expires within 12 hours,
 * because it may have been opened on a stranger's computer (Lior, 2026-11-16).
 *
 * ## Ending sessions early
 *
 * A token also carries the session version of the account or student it
 * names, checked against the database on every request (session-version.ts).
 * Signing out, or issuing a student a new link, raises the version and ends
 * every session for that subject at once. A token without the field was
 * minted before versions existed and counts as version 0.
 */

import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import type { Cookies } from './runtime-responses.ts';
import { revokeSessions, sessionVersion } from './session-version.ts';

// process.env rather than `$env/dynamic/private`, matching auth.ts and
// urls.ts: that import is a Vite virtual module and would make this file
// unimportable by `node --test`, which is how its unit tests load it.
//
// The random fallback follows the same precedent. Signing with '' would
// let anyone mint a token for any account — an HMAC keyed with the empty
// string needs no secret knowledge to forge — so an unset secret becomes a
// random one, and the only cost is that links and sessions stop verifying
// across a restart.
const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) {
  console.warn('SESSION_SECRET is not set — family links and sessions drop on restart.');
}

export const FAMILY_COOKIE = 'maab_family';

const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000;  // 6 months
/** Lior 2026-11-16: a link from an email may be opened on a stranger's computer, so it never
 *  gets a persistent session. Only a Google sign-in does. The signed token is short-lived too,
 *  so a copied cookie value stops working within hours, not just when the browser closes. */
const TEMPORARY_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export type FamilyKind = 'account' | 'student';
export interface FamilyIdentity {
  kind: FamilyKind;
  id: number;
}

// One character on the wire, so the payload stays short enough to read in a
// URL without wrapping in an email client.
const KIND_CODE: Record<FamilyKind, string> = { account: 'a', student: 's' };
const KIND_OF: Record<string, FamilyKind> = { a: 'account', s: 'student' };

const sign = (payload: string): string =>
  createHmac('sha256', SECRET).update(payload).digest('base64url');

function mintSession(kind: FamilyKind, id: number, ttlMs: number): string {
  const payload = `u.${KIND_CODE[kind]}.${id}.${Date.now() + ttlMs}.${sessionVersion(kind, id) ?? 0}`;
  return `${payload}.${sign(payload)}`;
}

/**
 * Returns the identity a token carries, or null for anything that is not a
 * currently-valid token this server minted.
 *
 * Signature first, expiry second, and both before the id is trusted: an
 * expiry check on an unverified payload reads an attacker-supplied number.
 * Last, the session version is compared with the database's, which is what
 * makes a revoked session stop working.
 */
export function verifyFamilyToken(token: string | null | undefined): FamilyIdentity | null {
  if (typeof token !== 'string') return null;

  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;

  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const want = Buffer.from(sign(payload));
  // Length check first — timingSafeEqual throws on mismatched lengths
  // rather than returning false.
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

  const [audience, kindCode, rawId, rawExp, rawVersion = '0'] = payload.split('.');
  const kind = KIND_OF[kindCode];
  const id = Number(rawId);
  const exp = Number(rawExp);
  const version = Number(rawVersion);
  if (audience !== 'u' || !kind || !Number.isInteger(id) || id <= 0 || !Number.isFinite(exp)) return null;
  if (exp <= Date.now() || !Number.isInteger(version) || sessionVersion(kind, id) !== version) return null;

  return { kind, id };
}

/* ── Booking confirmation ─────────────────────────────────────────────
   A different kind of token on purpose: `p` is not in KIND_OF, so
   verifyFamilyToken refuses it and it can never become a session; and a
   family token lacks the `p`, so it is never a confirmation. See
   pending-bookings.ts. */

export function mintPendingToken(pendingId: number, expiresMs: number): string {
  const payload = `p.${pendingId}.${expiresMs}`;
  return `${payload}.${sign(payload)}`;
}

/** The held booking a confirmation token names, or null. */
export function verifyPendingToken(token: string | null | undefined): number | null {
  if (typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const want = Buffer.from(sign(payload));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const [kind, rawId, rawExp] = payload.split('.');
  const id = Number(rawId);
  const exp = Number(rawExp);
  if (kind !== 'p' || !Number.isInteger(id) || id <= 0 || !Number.isFinite(exp)) return null;
  if (exp <= Date.now()) return null;
  return id;
}

/* ── The session cookie ──────────────────────────────────────────────── */

/**
 * `sameSite: 'lax'` is load-bearing rather than a default: the cookie is
 * set during a top-level navigation the user arrives at from their mail
 * client or WhatsApp, and 'strict' would withhold it on exactly that
 * first cross-site hop — the family would land logged out on the very
 * link that was supposed to let them in.
 */
export function setFamilySession(
  cookies: Cookies,
  identity: FamilyIdentity,
  options: { persistent: boolean },
): void {
  /* Required, with no default: every caller must decide, so a new sign-in path cannot
     quietly become a six-month login. */
  if (typeof options?.persistent !== 'boolean') throw new TypeError('setFamilySession: persistent must be stated');
  const ttlMs = options.persistent ? SESSION_TTL_MS : TEMPORARY_SESSION_TTL_MS;
  cookies.set(FAMILY_COOKIE, mintSession(identity.kind, identity.id, ttlMs), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    // No maxAge for a temporary session: the browser drops it when it closes.
    ...(options.persistent ? { maxAge: Math.floor(SESSION_TTL_MS / 1000) } : {}),
  });
}

/** Signs the family or student out of this device, and of every other one. */
export function clearFamilySession(cookies: Cookies, identity?: FamilyIdentity | null): void {
  if (identity) revokeSessions(identity.kind, identity.id);
  cookies.delete(FAMILY_COOKIE, { path: '/' });
}

export function readFamilySession(cookies: Pick<Cookies, 'get'>): FamilyIdentity | null {
  return verifyFamilyToken(cookies.get(FAMILY_COOKIE) ?? null);
}
