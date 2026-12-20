import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { hashToken, newToken, TOKEN_PATTERN } from '../auth/tokens.ts';
import { DRIVE_SCOPE, saveConnection, type DriveConfig } from './connection.ts';

export type DriveConnectErrorCode = 'google' | 'scope' | 'account';

export class DriveConnectError extends Error {
  code: DriveConnectErrorCode;
  constructor(code: DriveConnectErrorCode) {
    super(`drive connect: ${code}`);
    this.code = code;
  }
}

const FLOW_MINUTES = 10;
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** Starts the owner's Drive consent. The browser secret goes in a cookie, so only this browser can finish it. */
export function startDriveFlow(db: DatabaseSync, config: DriveConfig, tutorId: number, now: Date): { url: string; browserSecret: string } {
  db.prepare('DELETE FROM drive_flows WHERE expires_at <= ?').run(now.toISOString());
  const state = newToken(), browserSecret = newToken(), verifier = newToken();
  db.prepare('INSERT INTO drive_flows (state_hash, browser_hash, verifier, tutor_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hashToken(state), hashToken(browserSecret), verifier, tutorId, new Date(now.getTime() + FLOW_MINUTES * 60_000).toISOString(),
  );
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    // Consent every time, so Google returns a refresh token every time.
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
  });
  return { url: `${AUTH_URL}?${params}`, browserSecret };
}

/** The flow's verifier, once, for the browser and tutor that started it, before it expired. */
export function claimDriveFlow(db: DatabaseSync, state: string, browserSecret: string, tutorId: number, now: Date): { verifier: string } | null {
  if (typeof state !== 'string' || !TOKEN_PATTERN.test(state) || typeof browserSecret !== 'string' || !TOKEN_PATTERN.test(browserSecret)) return null;
  const at = now.toISOString();
  const claimed = db.prepare(
    'UPDATE drive_flows SET claimed_at = ? WHERE state_hash = ? AND browser_hash = ? AND tutor_id = ? AND claimed_at IS NULL AND expires_at > ?',
  ).run(at, hashToken(state), hashToken(browserSecret), tutorId, at);
  if (Number(claimed.changes) !== 1) return null;
  const r = db.prepare('SELECT verifier FROM drive_flows WHERE state_hash = ?').get(hashToken(state)) as { verifier: string };
  return { verifier: r.verifier };
}

async function getJson(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new DriveConnectError('google');
  }
  if (!res.ok) throw new DriveConnectError('google');
  const body = await res.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new DriveConnectError('google');
  return body as Record<string, unknown>;
}

/**
 * Trades the code for tokens, checks the grant, reads the account's email and saves the connection.
 * Once folders exist, another Google account or client is refused: the app's folders are invisible to it.
 */
export async function finishDriveConnection(
  deps: { db: DatabaseSync; config: DriveConfig; fetchImpl?: typeof fetch },
  args: { code: string; verifier: string; tutorId: number },
  now: Date,
): Promise<{ googleEmail: string }> {
  const { db, config } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const token = await getJson(fetchImpl, TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: args.code, code_verifier: args.verifier, client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: config.redirectUri, grant_type: 'authorization_code',
    }),
  });
  if (typeof token.access_token !== 'string' || !token.access_token) throw new DriveConnectError('google');
  const scopes = typeof token.scope === 'string' ? token.scope.split(/\s+/) : [];
  if (typeof token.refresh_token !== 'string' || !token.refresh_token || !scopes.includes(DRIVE_SCOPE)) throw new DriveConnectError('scope');

  const about = await getJson(fetchImpl, ABOUT_URL, { headers: { authorization: `Bearer ${token.access_token}` } });
  const user = about.user as { emailAddress?: unknown } | undefined;
  const email = typeof user?.emailAddress === 'string' ? user.emailAddress.trim().toLowerCase() : '';
  if (!email) throw new DriveConnectError('google');

  const existing = db.prepare('SELECT google_email, client_id FROM drive_connection WHERE id = 1').get() as { google_email: string; client_id: string } | undefined;
  const hasFolders = !!db.prepare('SELECT 1 FROM drive_folders LIMIT 1').get();
  // Under drive.file, the folders are visible only to the account and the client that made them.
  if (existing && hasFolders && (existing.google_email.toLowerCase() !== email || existing.client_id !== config.clientId)) throw new DriveConnectError('account');

  saveConnection(db, config, { googleEmail: email, refreshToken: token.refresh_token, tutorId: args.tutorId }, now);
  return { googleEmail: email };
}
