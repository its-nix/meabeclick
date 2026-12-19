/**
 * Server-side login for the tutor dashboard.
 *
 * Replaces `const PASSWORD = 'nikol2026'` sitting in readable page source.
 * The password never reaches the browser; the browser only ever holds an
 * HMAC-signed, httpOnly session cookie it cannot read or forge.
 *
 * No session store and no extra dependency: the cookie carries its own expiry
 * and signature. Rotating SESSION_SECRET invalidates every session at once.
 */

import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { error, json, redirect, type RequestEvent } from './runtime-responses.ts';
import { getTeacher, type TeacherRole } from './entities.ts';
import { revokeSessions } from './session-version.ts';

export type TutorIdentity = { teacherId: number; role: TeacherRole };

export const COOKIE_NAME = 'maab_session';
const MAX_AGE  = 7 * 24 * 60 * 60 * 1000;    // 7 days
/** The cookie's own lifetime, in seconds as `cookies.set` wants it. */
export const COOKIE_MAX_AGE_SEC = MAX_AGE / 1000;
const PASSWORD = process.env.ADMIN_PASSWORD;
const SECRET   = process.env.SESSION_SECRET || randomBytes(32).toString('hex');

if (!PASSWORD) {
  console.warn('ADMIN_PASSWORD is not set — the dashboard will refuse every login.');
}
if (!process.env.SESSION_SECRET) {
  console.warn('SESSION_SECRET is not set — using a random one, so sessions drop on restart.');
}

const sign = (v: string, role: TeacherRole): string => createHmac('sha256', SECRET).update(
  (role === 'owner' ? 'tutor:' : 'assigned-tutor:') + v
).digest('base64url');

export function currentTutor(tutor: TutorIdentity): TutorIdentity | null {
  const teacher = getTeacher(tutor.teacherId);
  return teacher?.active && teacher.role === tutor.role ? tutor : null;
}

/** Carries the teacher's session version, so signing out can end every device. */
export function makeToken(teacherId: number, role: TeacherRole = 'owner'): string {
  const payload = `${teacherId}.${Date.now() + MAX_AGE}.${getTeacher(teacherId)?.session_version ?? 0}`;
  return `${payload}.${sign(payload, role)}`;
}

/** Signs this tutor out on every device. */
export const revokeTutorSessions = (teacherId: number): void => revokeSessions('teacher', teacherId);

export function validToken(token: string | null): TutorIdentity | null {
  if (typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const given   = Buffer.from(token.slice(dot + 1));
  // A token minted before session versions existed has no third field: version 0.
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(payload);
  if (!match || Number(match[2]) <= Date.now()) return null;
  const teacher = getTeacher(Number(match[1]));
  if (!teacher?.active || teacher.session_version !== Number(match[3] ?? 0)) return null;
  const want = Buffer.from(sign(payload, teacher.role));
  // Constant-time compare, and only after a length check — timingSafeEqual
  // throws on mismatched lengths.
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  return { teacherId: teacher.id, role: teacher.role };
}

/**
 * For PAGE routes (anything that renders HTML, e.g. /app/dashboard,
 * a tutor page): throws a redirect to /login when unauthenticated. Throwing
 * is correct here because a page load has nowhere else to send control —
 * SvelteKit's page-rendering pipeline is what turns the thrown redirect
 * into a response.
 *
 * Do NOT use this for /api/ routes: SvelteKit's default JSON serialization
 * for a thrown `error(401, 'unauthorized')` is `{ message: 'unauthorized' }`,
 * not the `{ error: 'unauthorized' }` shape every API caller expects. Use
 * apiAuthDenied below instead.
 */
export function requireAuth(event: RequestEvent): TutorIdentity {
  if (event.locals.tutor) return event.locals.tutor;
  if (event.url.pathname.startsWith('/api/')) error(401, 'unauthorized');
  // Carry where she was going: the report email links straight into a form,
  // and a lapsed session must not swallow that and land her on the dashboard.
  const next = event.url.pathname + event.url.search;
  redirect(302, `/login?next=${encodeURIComponent(next)}`);
}

/**
 * For /api/ routes: an endpoint handler returns a Response, it doesn't throw
 * one, so this returns the Express-shaped 401 directly (`{ error:
 * 'unauthorized' }`, matching server/auth.mjs's requireAuth) instead of null
 * when authenticated. Call at the top of every guarded API handler:
 *
 *   const denied = apiAuthDenied(event);
 *   if (denied) return denied;
 *
 * For PAGE routes use requireAuth above instead — it redirects to /login,
 * which this deliberately does not do.
 */
export function apiAuthDenied(event: RequestEvent): Response | null {
  if (event.locals.tutor) return null;
  return json({ error: 'unauthorized' }, { status: 401 });
}

export function requireOwner(event: RequestEvent): void {
  if (requireAuth(event).role !== 'owner') error(403, 'forbidden');
}

export function ownerDenied(event: RequestEvent): Response | null {
  return apiAuthDenied(event) ?? (event.locals.tutor?.role === 'owner' ? null : json({ error: 'forbidden' }, { status: 403 }));
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Checks a submitted password against ADMIN_PASSWORD. Both sides are hashed
 * first, so the comparison is constant-time, the length of the password does
 * not leak, and no part of a long password is ignored.
 */
export function checkPassword(given: string): boolean {
  return !!PASSWORD && timingSafeEqual(digest(given), digest(PASSWORD));
}
