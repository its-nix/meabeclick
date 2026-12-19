import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { markConnection, readConnection, type DriveConfig } from './connection.ts';

export type DriveErrorCode = 'authorization' | 'quota' | 'permissions' | 'not-found' | 'api-setup' | 'network' | 'unexpected';

export class DriveError extends Error {
  code: DriveErrorCode;
  status: number | null;
  constructor(code: DriveErrorCode, status: number | null = null) {
    super(`drive: ${code}${status ? ` (${status})` : ''}`);
    this.code = code;
    this.status = status;
  }
}

/** Drive's guidance: multipart up to 5 MB, a resumable session above. */
export const MULTIPART_LIMIT = 5 * 1024 * 1024;

export interface DriveApi {
  createFolder(name: string, parentId: string | null, appProperties: Record<string, string>): Promise<{ id: string }>;
  upload(f: { name: string; parentId: string; mimeType: string; bytes: Uint8Array; appProperties: Record<string, string> }): Promise<{ id: string; size: number }>;
  download(id: string): Promise<Uint8Array>;
  move(id: string, fromParentId: string, toParentId: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  trash(id: string): Promise<void>;
  shareAsViewer(id: string, email: string): Promise<{ permissionId: string }>;
}

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const HOSTS = new Set(['www.googleapis.com', 'oauth2.googleapis.com']);
const TIMEOUT_MS = 30_000;

function assertGoogle(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new DriveError('unexpected');
  }
  if (u.protocol !== 'https:' || !HOSTS.has(u.hostname) || u.port) throw new DriveError('unexpected');
}

/** Every reason string Google puts in an error body, wherever it puts it. */
function reasonsOf(body: unknown): string[] {
  const e = (body as { error?: unknown } | null)?.error;
  if (!e || typeof e !== 'object') return [];
  const out: string[] = [];
  const err = e as { status?: unknown; errors?: unknown; details?: unknown };
  if (typeof err.status === 'string') out.push(err.status);
  for (const list of [err.errors, err.details]) {
    if (Array.isArray(list)) for (const x of list) if (x && typeof (x as { reason?: unknown }).reason === 'string') out.push((x as { reason: string }).reason);
  }
  return out;
}

async function errorFor(res: Response): Promise<DriveError> {
  const s = res.status;
  if (s === 401) return new DriveError('authorization', s);
  if (s === 404) return new DriveError('not-found', s);
  if (s === 429) return new DriveError('quota', s);
  if (s === 403) {
    const reasons = reasonsOf(await res.json().catch(() => null));
    if (reasons.some(r => r === 'userRateLimitExceeded' || r === 'rateLimitExceeded')) return new DriveError('quota', s);
    if (reasons.some(r => r === 'accessNotConfigured' || r === 'SERVICE_DISABLED')) return new DriveError('api-setup', s);
    return new DriveError('permissions', s);
  }
  return new DriveError('unexpected', s);
}

async function send(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  assertGoogle(url);
  try {
    return await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof DriveError) throw e;
    throw new DriveError('network');
  }
}

function multipart(metadata: object, bytes: Uint8Array, mimeType: string): { contentType: string; body: Buffer } {
  const boundary = `mea${randomBytes(16).toString('hex')}`;
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      Buffer.from(`\r\n--${boundary}--`),
    ]),
  };
}

export function createDriveApi(opts: { accessToken: () => Promise<string>; fetchImpl?: typeof fetch }): DriveApi {
  const fetchImpl = opts.fetchImpl ?? fetch;

  async function call(url: string, init: RequestInit = {}, okStatuses: number[] = []): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${await opts.accessToken()}`);
    const res = await send(fetchImpl, url, { ...init, headers });
    if (!res.ok && !okStatuses.includes(res.status)) throw await errorFor(res);
    return res;
  }
  async function json(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const body = await (await call(url, init)).json().catch(() => null);
    if (!body || typeof body !== 'object') throw new DriveError('unexpected');
    return body as Record<string, unknown>;
  }
  const jsonInit = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const idOf = (b: Record<string, unknown>) => {
    if (typeof b.id !== 'string' || !b.id) throw new DriveError('unexpected');
    return b.id;
  };
  const enc = encodeURIComponent;

  return {
    async createFolder(name, parentId, appProperties) {
      const meta: Record<string, unknown> = { name, mimeType: 'application/vnd.google-apps.folder', appProperties };
      if (parentId) meta.parents = [parentId];
      return { id: idOf(await json(`${API}?fields=id&supportsAllDrives=false`, jsonInit('POST', meta))) };
    },

    async upload(f) {
      const meta = { name: f.name, mimeType: f.mimeType, parents: [f.parentId], appProperties: f.appProperties };
      // fetch's types want an ArrayBuffer-backed body. These bytes are never on a SharedArrayBuffer, so the casts are type-only.
      let out: Record<string, unknown>;
      if (f.bytes.byteLength <= MULTIPART_LIMIT) {
        const m = multipart(meta, f.bytes, f.mimeType);
        out = await json(`${UPLOAD}?uploadType=multipart&fields=id,size`, { method: 'POST', headers: { 'content-type': m.contentType }, body: m.body as Uint8Array<ArrayBuffer> });
      } else {
        const started = await call(`${UPLOAD}?uploadType=resumable&fields=id,size`, {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': f.mimeType, 'x-upload-content-length': String(f.bytes.byteLength) },
          body: JSON.stringify(meta),
        });
        const location = started.headers.get('location');
        if (!location) throw new DriveError('unexpected');
        assertGoogle(location);
        out = await json(location, { method: 'PUT', headers: { 'content-type': f.mimeType }, body: f.bytes as Uint8Array<ArrayBuffer> });
      }
      const size = Number(out.size);
      if (size !== f.bytes.byteLength) throw new DriveError('unexpected');
      return { id: idOf(out), size };
    },

    async download(id) {
      return new Uint8Array(await (await call(`${API}/${enc(id)}?alt=media`)).arrayBuffer());
    },

    async move(id, fromParentId, toParentId) {
      await call(`${API}/${enc(id)}?addParents=${enc(toParentId)}&removeParents=${enc(fromParentId)}&fields=id`, jsonInit('PATCH', {}));
    },

    async rename(id, name) {
      await call(`${API}/${enc(id)}?fields=id`, jsonInit('PATCH', { name }));
    },

    async trash(id) {
      await call(`${API}/${enc(id)}?fields=id`, jsonInit('PATCH', { trashed: true }), [404]);
    },

    async shareAsViewer(id, email) {
      const out = await json(`${API}/${enc(id)}/permissions?sendNotificationEmail=false&fields=id`, jsonInit('POST', { type: 'user', role: 'reader', emailAddress: email }));
      return { permissionId: idOf(out) };
    },
  };
}

const TOKEN_CACHE_MS = 45 * 60_000;
/** Per database, so one process's connections never share a token. Keyed by the refresh token's hash. */
const tokenCache = new WeakMap<DatabaseSync, Map<string, { token: string; until: number }>>();

/**
 * An access token for the owner's Drive, refreshed from the sealed refresh token and kept for 45 minutes.
 * invalid_grant (revoked access, a changed password) marks the connection broken: no retry until he reconnects.
 */
export function ownerAccessToken(deps: { db: DatabaseSync; config: DriveConfig; fetchImpl?: typeof fetch; now: () => Date }): () => Promise<string> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  return async () => {
    const conn = readConnection(deps.db, deps.config);
    if (!conn) throw new DriveError('authorization');
    const key = createHash('sha256').update(conn.refreshToken).digest('base64url');
    let cache = tokenCache.get(deps.db);
    if (!cache) tokenCache.set(deps.db, (cache = new Map()));
    const now = deps.now();
    const hit = cache.get(key);
    if (hit && hit.until >= now.getTime() && conn.status === 'ok') return hit.token;

    const res = await send(fetchImpl, TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: deps.config.clientId, client_secret: deps.config.clientSecret, refresh_token: conn.refreshToken, grant_type: 'refresh_token' }),
    });
    const body = await res.json().catch(() => null) as { access_token?: unknown; error?: unknown } | null;
    if (!res.ok) {
      if (body?.error === 'invalid_grant') {
        cache.delete(key);
        markConnection(deps.db, 'broken', 'invalid_grant', now);
        throw new DriveError('authorization', res.status);
      }
      throw new DriveError(res.status === 401 ? 'authorization' : 'unexpected', res.status);
    }
    if (typeof body?.access_token !== 'string' || !body.access_token) throw new DriveError('unexpected');
    if (conn.status === 'broken') markConnection(deps.db, 'ok', null, now);
    cache.set(key, { token: body.access_token, until: now.getTime() + TOKEN_CACHE_MS });
    return body.access_token;
  };
}

/** The owner's Drive, or null unless the connection exists and is ok. */
export function connectedDriveApi(deps: { db: DatabaseSync; config: DriveConfig | null; fetchImpl?: typeof fetch; now: () => Date }): DriveApi | null {
  if (!deps.config) return null;
  const conn = readConnection(deps.db, deps.config);
  if (!conn || conn.status !== 'ok') return null;
  return createDriveApi({ accessToken: ownerAccessToken({ ...deps, config: deps.config }), fetchImpl: deps.fetchImpl });
}
