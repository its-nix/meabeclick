/** The health check the image, the deploy and the monitors call: does the database answer? Nothing else is said. */
import type { DatabaseSync } from 'node:sqlite';

export function healthz(db: () => DatabaseSync): Response {
  let ok = false;
  try {
    db().prepare('SELECT 1').get();
    ok = true;
  } catch {
    ok = false;
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
