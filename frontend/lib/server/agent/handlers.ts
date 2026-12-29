/** The routes the lesson agent's worker calls from the same server, with the X-Agent-Key header. Never cached. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { storeLessonsBackup } from '../backup.ts';
import { cronAuthorized } from '../cron.ts';
import type { DriveApi } from '../drive/api.ts';
import { readStoredFile } from '../drive/files.ts';
import { endAgentEvent, eventHasFile, nextAgentEvent } from './events.ts';

export interface AgentDeps { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; key: string | undefined; now: () => Date }

const MAX_BACKUP_BYTES = 512 * 1024 * 1024;
const answer = (status: number, body: BodyInit | null = null, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export function createAgentHandlers(deps: AgentDeps) {
  const refused = (req: Request) => (cronAuthorized(req.headers.get('x-agent-key'), deps.key) ? null : answer(401));
  return {
    async next(req: Request): Promise<Response> {
      const no = refused(req);
      if (no) return no;
      const event = nextAgentEvent(deps.db, deps.master, deps.now());
      return event ? answer(200, JSON.stringify(event), { 'Content-Type': 'application/json; charset=utf-8' }) : answer(204);
    },

    async ended(req: Request): Promise<Response> {
      const no = refused(req);
      if (no) return no;
      const b = await req.json().catch(() => null) as { eventId?: unknown; status?: unknown; reason?: unknown } | null;
      if (typeof b?.eventId !== 'string' || (b.status !== 'done' && b.status !== 'failed')) return answer(400);
      return answer(endAgentEvent(deps.db, b.eventId, b.status, typeof b.reason === 'string' ? b.reason : null, deps.now()) ? 204 : 404);
    },

    /** One file, only while the event that listed it runs. */
    async file(req: Request, rawId: string): Promise<Response> {
      const no = refused(req);
      if (no) return no;
      const id = /^[1-9]\d{0,9}$/.test(rawId) ? Number(rawId) : 0;
      const event = new URL(req.url).searchParams.get('event') ?? '';
      if (!id || !eventHasFile(deps.db, deps.master, event, id, deps.now())) return answer(404);
      const api = deps.drive();
      if (!api) return answer(503);
      try {
        const { bytes } = await readStoredFile(deps.db, api, id, deps.now());
        return answer(200, new Uint8Array(bytes), { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) });
      } catch {
        return answer(409);
      }
    },

    async backup(req: Request): Promise<Response> {
      const no = refused(req);
      if (no) return no;
      if (Number(req.headers.get('content-length') ?? 0) > MAX_BACKUP_BYTES) return answer(413);
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (bytes.byteLength === 0) return answer(400);
      const api = deps.drive();
      if (!api) return answer(503);
      await storeLessonsBackup(deps.db, api, bytes, deps.now());
      return answer(204);
    },
  };
}
