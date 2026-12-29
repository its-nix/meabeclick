/** The cron routes the server's timers call: POST only, with the X-Cron-Key header, never cached. */
import type { DatabaseSync } from 'node:sqlite';
import { cronAuthorized } from '../cron.ts';
import type { Mailer } from '../mail.ts';
import { sendFamilyReminders } from './remind-family.ts';
import { sendCalendarReminders, type WhatsAppSend } from './remind-calendar.ts';
import { runOpsHealth } from './ops-health.ts';

export interface CronDeps { db: DatabaseSync; mailer: Mailer | null; whatsapp: WhatsAppSend | null; backupDir: string; lessonAgent?: boolean; cronKey: string | undefined; now: () => Date }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export function createCronHandlers(deps: CronDeps) {
  const guard = (req: Request): Response | null => {
    if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, { Allow: 'POST' });
    if (!cronAuthorized(req.headers.get('x-cron-key'), deps.cronKey)) return json(401, { error: 'unauthorized' });
    return null;
  };
  return {
    async remindFamily(req: Request): Promise<Response> {
      const refused = guard(req);
      if (refused) return refused;
      return json(200, await sendFamilyReminders(deps));
    },
    async remindCalendar(req: Request): Promise<Response> {
      const refused = guard(req);
      if (refused) return refused;
      const r = await sendCalendarReminders(deps);
      // 503 so the timer's `curl --fail` fails when nothing went out.
      return json(r.sent > 0 ? 200 : 503, r);
    },
    async opsHealth(req: Request): Promise<Response> {
      const refused = guard(req);
      if (refused) return refused;
      const { problems, alerted } = await runOpsHealth(deps);
      if (problems.length === 0) return json(200, { ok: true, problems: [] });
      // 503 when the alert could not be sent: the unit's OnFailure then fires the host's alert.
      return json(alerted ? 200 : 503, { ok: false, problems, alerted });
    },
  };
}
