/**
 * A signed receipt for one held file. The booking carries it back; nothing
 * about the file is trusted until the signature and the expiry check out.
 * Keyed from SESSION_SECRET with a purpose prefix, as tutor-setup.ts does, so
 * a token from one feature can never verify as another's.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BOOKING_FILES } from '../../../../frontend/lib/shared/booking-files.ts';

const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
const PREFIX = 'v1';
/** What a Drive file id looks like; checked on every id that comes out of a token or out of storage. */
export const FILE_ID = /^[\w-]{10,200}$/;

export interface FileClaims {
  /** Drive file id in the holding folder. */
  id: string;
  size: number;
  name: string;
  /** Expiry, ms since epoch. */
  expires: number;
}

const mac = (payload: string) => createHmac('sha256', SECRET).update(`booking-file:${payload}`).digest('base64url');

export function signFileToken(file: Omit<FileClaims, 'expires'>, now = Date.now()): { token: string; expires: number } {
  const expires = now + BOOKING_FILES.tokenTtlMs;
  const payload = Buffer.from(JSON.stringify({ f: file.id, s: file.size, n: file.name, e: expires })).toString('base64url');
  return { token: `${PREFIX}.${payload}.${mac(payload)}`, expires };
}

export type TokenCheck = { ok: true; claims: FileClaims } | { ok: false; reason: 'forged' | 'expired' };

export function verifyFileToken(token: unknown, now = Date.now()): TokenCheck {
  if (typeof token !== 'string' || token.length > 2048) return { ok: false, reason: 'forged' };
  const [prefix, payload, signature, extra] = token.split('.');
  if (prefix !== PREFIX || !payload || !signature || extra !== undefined) return { ok: false, reason: 'forged' };
  const expected = Buffer.from(mac(payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'forged' };
  try {
    const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof value.f !== 'string' || !FILE_ID.test(value.f) || typeof value.n !== 'string'
      || !Number.isSafeInteger(value.s) || !Number.isSafeInteger(value.e)) return { ok: false, reason: 'forged' };
    if ((value.e as number) <= now) return { ok: false, reason: 'expired' };
    return { ok: true, claims: { id: value.f, size: value.s as number, name: value.n, expires: value.e as number } };
  } catch {
    return { ok: false, reason: 'forged' };
  }
}
