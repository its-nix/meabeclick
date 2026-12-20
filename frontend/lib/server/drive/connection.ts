import type { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { normalizeEmail } from '../accounts.ts';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export interface DriveConfig { clientId: string; clientSecret: string; redirectUri: string; tokenKey: Buffer }

/**
 * The Drive client: DRIVE_GOOGLE_* when both are set, else LEARNING_GOOGLE_* (production's Drive-enabled client).
 * The token key is DRIVE_TOKEN_KEY, else LEARNING_GOOGLE_TOKEN_KEY, as 64 hex characters.
 * Null without a client pair, a valid key and SITE_URL.
 */
export function driveConfig(env: Record<string, string | undefined> = process.env): DriveConfig | null {
  const pick = (id?: string, secret?: string) => (id?.trim() && secret?.trim() ? { clientId: id.trim(), clientSecret: secret.trim() } : null);
  const client = pick(env.DRIVE_GOOGLE_CLIENT_ID, env.DRIVE_GOOGLE_CLIENT_SECRET)
    ?? pick(env.LEARNING_GOOGLE_CLIENT_ID, env.LEARNING_GOOGLE_CLIENT_SECRET);
  const keyHex = (env.DRIVE_TOKEN_KEY?.trim() || env.LEARNING_GOOGLE_TOKEN_KEY?.trim() || '');
  const site = env.SITE_URL?.trim().replace(/\/+$/, '');
  if (!client || !site || !/^[0-9a-fA-F]{64}$/.test(keyHex)) return null;
  return { ...client, redirectUri: `${site}/tutor/drive/callback`, tokenKey: Buffer.from(keyHex, 'hex') };
}

/** AES-256-GCM: "v1.<iv>.<tag>.<data>", base64url parts, a fresh 12-byte IV each time. */
export function seal(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

/** Throws on a wrong key, a wrong aad, a bad format or any tampering. */
export function unseal(sealed: string, key: Buffer, aad: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('bad sealed token');
  const [, iv, tag, data] = parts.map(p => Buffer.from(p, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16) throw new Error('bad sealed token');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

const aadFor = (config: DriveConfig) => `meabeclick.drive.v1:${config.clientId}`;

export interface DriveConnection { googleEmail: string; refreshToken: string; status: 'ok' | 'broken'; reason: string | null; connectedBy: number; connectedAt: string }

/** Replaces the one connection row, status ok. */
export function saveConnection(db: DatabaseSync, config: DriveConfig, c: { googleEmail: string; refreshToken: string; tutorId: number }, now: Date): void {
  const at = now.toISOString();
  db.prepare(`INSERT INTO drive_connection (id, google_email, client_id, sealed_token, connected_by, connected_at, status, status_reason, checked_at)
    VALUES (1, ?, ?, ?, ?, ?, 'ok', NULL, ?)
    ON CONFLICT (id) DO UPDATE SET google_email = excluded.google_email, client_id = excluded.client_id, sealed_token = excluded.sealed_token,
      connected_by = excluded.connected_by, connected_at = excluded.connected_at, status = 'ok', status_reason = NULL,
      checked_at = excluded.checked_at`)
    .run(normalizeEmail(c.googleEmail) ?? c.googleEmail.trim().toLowerCase(), config.clientId, seal(c.refreshToken, config.tokenKey, aadFor(config)), c.tutorId, at, at);
}

type Row = { google_email: string; sealed_token: string; connected_by: number; connected_at: string; status: 'ok' | 'broken'; status_reason: string | null };

/**
 * The connection with its token opened. A token that no longer opens (the key or the client changed) is
 * reported and read as no connection, so the owner can connect again instead of meeting a crash.
 */
export function readConnection(db: DatabaseSync, config: DriveConfig): DriveConnection | null {
  const r = db.prepare('SELECT google_email, sealed_token, connected_by, connected_at, status, status_reason FROM drive_connection WHERE id = 1').get() as Row | undefined;
  if (!r) return null;
  let refreshToken: string;
  try {
    refreshToken = unseal(r.sealed_token, config.tokenKey, aadFor(config));
  } catch {
    console.error('drive: the stored token does not open with this key and client');
    return null;
  }
  return { googleEmail: r.google_email, refreshToken, status: r.status, reason: r.status_reason, connectedBy: Number(r.connected_by), connectedAt: r.connected_at };
}

export function markConnection(db: DatabaseSync, status: 'ok' | 'broken', reason: string | null, now: Date): void {
  db.prepare('UPDATE drive_connection SET status = ?, status_reason = ?, checked_at = ? WHERE id = 1').run(status, reason, now.toISOString());
}

export type DriveState = 'unavailable' | 'not-connected' | 'ok' | 'broken';

export function connectionStatus(db: DatabaseSync, config: DriveConfig | null): { state: DriveState; googleEmail: string | null; rootReady: boolean } {
  const rootReady = !!db.prepare("SELECT 1 FROM drive_folders WHERE key = 'root'").get();
  if (!config) return { state: 'unavailable', googleEmail: null, rootReady };
  const r = db.prepare('SELECT google_email, sealed_token, status FROM drive_connection WHERE id = 1').get() as { google_email: string; sealed_token: string; status: 'ok' | 'broken' } | undefined;
  if (!r) return { state: 'not-connected', googleEmail: null, rootReady };
  // The seal is bound to the key and the client: a rotated key or another client means the token no longer opens.
  try {
    unseal(r.sealed_token, config.tokenKey, aadFor(config));
  } catch {
    return { state: 'broken', googleEmail: r.google_email, rootReady };
  }
  return { state: r.status, googleEmail: r.google_email, rootReady };
}
