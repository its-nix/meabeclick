import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import { normalizeEmail } from '../accounts.ts';
import { hashToken, newToken, TOKEN_PATTERN } from './tokens.ts';

export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string }
export type GoogleIntent = 'family' | 'tutor';
export interface GoogleFlow { intent: GoogleIntent; nonce: string; verifier: string; nextPath: string }
export interface GoogleProfile { subject: string; email: string; emailProven: boolean }

export const FAMILY_HOME = '/student', TUTOR_HOME = '/tutor';
const FLOW_MINUTES = 10;
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * The Google client for sign-in: GOOGLE_LOGIN_* when both are set, else GOOGLE_WEB_* (production's client today).
 * Null without a client pair and SITE_URL. Returns to /signin/google/callback, a new path, so the old
 * /auth/google/callback keeps working until the cutover.
 */
export function googleConfig(env: Record<string, string | undefined> = process.env): GoogleConfig | null {
  const pick = (id?: string, secret?: string) => (id?.trim() && secret?.trim() ? { clientId: id.trim(), clientSecret: secret.trim() } : null);
  const client = pick(env.GOOGLE_LOGIN_CLIENT_ID, env.GOOGLE_LOGIN_CLIENT_SECRET) ?? pick(env.GOOGLE_WEB_CLIENT_ID, env.GOOGLE_WEB_CLIENT_SECRET);
  const site = env.SITE_URL?.trim().replace(/\/+$/, '');
  if (!client || !site) return null;
  return { ...client, redirectUri: `${site}/signin/google/callback` };
}

const homeOf = (intent: GoogleIntent) => (intent === 'tutor' ? TUTOR_HOME : FAMILY_HOME);

/** A local path under the intent's home (/student or /tutor), or that home. */
export function safeNext(raw: unknown, intent: GoogleIntent): string {
  const home = homeOf(intent);
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return home;
  let url: URL;
  try {
    url = new URL(raw, 'http://local.invalid');
  } catch {
    return home;
  }
  if (url.origin !== 'http://local.invalid') return home;
  if (url.pathname !== home && !url.pathname.startsWith(`${home}/`)) return home;
  return url.pathname + url.search;
}

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** Starts a sign-in with Google. The browser secret goes in a cookie, so only this browser can finish it. */
export function startGoogleFlow(db: DatabaseSync, config: GoogleConfig, intent: GoogleIntent, next: unknown, now: Date): { url: string; browserSecret: string } {
  const at = now.toISOString();
  db.prepare('DELETE FROM google_flows WHERE expires_at <= ?').run(at);
  const state = newToken(), browserSecret = newToken(), nonce = newToken(), verifier = newToken();
  db.prepare('INSERT INTO google_flows (state_hash, browser_hash, nonce, verifier, intent, next_path, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    hashToken(state), hashToken(browserSecret), nonce, verifier, intent, safeNext(next, intent),
    new Date(now.getTime() + FLOW_MINUTES * 60_000).toISOString(),
  );
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return { url: `${AUTH_URL}?${params}`, browserSecret };
}

/** The flow for this state, once, and only for the browser that started it before it expired. */
export function claimGoogleFlow(db: DatabaseSync, state: string, browserSecret: string, now: Date): GoogleFlow | null {
  if (typeof state !== 'string' || !TOKEN_PATTERN.test(state) || typeof browserSecret !== 'string' || !TOKEN_PATTERN.test(browserSecret)) return null;
  const at = now.toISOString();
  const claimed = db.prepare(
    'UPDATE google_flows SET claimed_at = ? WHERE state_hash = ? AND browser_hash = ? AND claimed_at IS NULL AND expires_at > ?',
  ).run(at, hashToken(state), hashToken(browserSecret), at);
  if (Number(claimed.changes) !== 1) return null;
  const r = db.prepare('SELECT intent, nonce, verifier, next_path FROM google_flows WHERE state_hash = ?').get(hashToken(state)) as
    { intent: GoogleIntent; nonce: string; verifier: string; next_path: string };
  return { intent: r.intent, nonce: r.nonce, verifier: r.verifier, nextPath: r.next_path };
}

/** Trades the code for Google's ID token. Any failure is Error('google'). */
export async function exchangeGoogleCode(config: GoogleConfig, code: string, verifier: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, code_verifier: verifier, client_id: config.clientId, client_secret: config.clientSecret,
        redirect_uri: config.redirectUri, grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('google');
  }
  if (!res.ok) throw new Error('google');
  const body = await res.json().catch(() => null) as { id_token?: unknown } | null;
  if (!body || typeof body.id_token !== 'string' || !body.id_token) throw new Error('google');
  return body.id_token;
}

/**
 * Checks Google's ID token. emailProven is true only for Gmail addresses and Google Workspace accounts (an hd claim):
 * any other Google account can be made with an address its owner does not control.
 */
export async function verifyGoogleIdToken(idToken: string, opts: { clientId: string; nonce: string; keys: JWTVerifyGetKey }): Promise<GoogleProfile> {
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, opts.keys, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: opts.clientId,
      algorithms: ['RS256'],
    }));
  } catch {
    throw new Error('google');
  }
  if (payload.nonce !== opts.nonce) throw new Error('google');
  if (payload.azp !== undefined && payload.azp !== opts.clientId) throw new Error('google');
  if (payload.email_verified !== true) throw new Error('google');
  const email = typeof payload.email === 'string' ? normalizeEmail(payload.email) : null;
  if (!email || typeof payload.sub !== 'string' || !payload.sub) throw new Error('google');
  const gmail = /@(gmail|googlemail)\.com$/.test(email);
  const workspace = typeof payload.hd === 'string' && payload.hd.length > 0;
  return { subject: payload.sub, email, emailProven: gmail || workspace };
}
