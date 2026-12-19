// The owner's Drive connection over HTTP: web-standard Request in, Response out. Routes under frontend/app only delegate here.
import type { DatabaseSync } from 'node:sqlite';
import { clearCookie, readCookie, SESSION_COOKIE } from '../auth/cookies.ts';
import { readSession } from '../auth/sessions.ts';
import { postGuard, respond, seeOther } from '../http.ts';
import { connectedDriveApi } from './api.ts';
import type { DriveConfig } from './connection.ts';
import { setUpRoot } from './folders.ts';
import { claimDriveFlow, DriveConnectError, finishDriveConnection, startDriveFlow } from './oauth.ts';

export const DRIVE_FLOW_COOKIE = 'mb_drive_flow';
const FLOW_PATH = '/tutor/drive';
const FLOW_COOKIE_SEC = 600;

export interface DriveDeps { db: DatabaseSync; config: DriveConfig | null; fetchImpl?: typeof fetch; now: () => Date; siteUrl: string }

export interface DriveHandlers {
  /** POST /tutor/drive/connect */
  connect(req: Request): Promise<Response>;
  /** GET /tutor/drive/callback */
  callback(req: Request): Promise<Response>;
}

export type DrivePageError = 'unavailable' | 'cancelled' | 'expired' | 'google' | 'scope' | 'account' | 'folders';

export const DRIVE_ERRORS: Record<DrivePageError, string> = Object.freeze({
  'unavailable': 'חיבור ל־Drive לא זמין כרגע, כי השרת עוד לא מוגדר לזה.',
  'cancelled': 'החיבור בוטל. אפשר לנסות שוב.',
  'expired': 'החיבור לקח יותר מדי זמן. נסו שוב.',
  'google': 'לא הצלחנו להשלים את החיבור עם Google. נסו שוב.',
  'scope': 'Google לא נתן הרשאה לשמור קבצים. נסו שוב, והשאירו את ההרשאה ל־Drive מסומנת.',
  'account': 'זה חשבון Google אחר מזה שכבר מחובר, והקבצים שמורים בחשבון הקודם. התחברו עם החשבון הקודם.',
  'folders': 'החיבור נשמר, אבל לא הצלחנו ליצור את התיקיות ב־Drive. נסו שוב.',
});

export function createDriveHandlers(deps: DriveDeps): DriveHandlers {
  const site = new URL(deps.siteUrl);
  const secure = site.protocol === 'https:';
  const fail = (code: DrivePageError, cookies: string[] = []) => seeOther(site, `${FLOW_PATH}?error=${code}`, cookies);

  /** The owner's tutor id for this request's session, or null. */
  const ownerOf = (req: Request): number | null => {
    const s = readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE), deps.now());
    return s && s.kind === 'tutor' && s.tutor.role === 'owner' ? s.tutor.id : null;
  };

  const flowCookie = (secret: string) =>
    [`${DRIVE_FLOW_COOKIE}=${secret}`, `Path=${FLOW_PATH}`, `Max-Age=${FLOW_COOKIE_SEC}`, 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])].join('; ');

  return {
    async connect(req) {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const owner = ownerOf(req);
      if (owner === null) return respond(403);
      if (!deps.config) return fail('unavailable');
      const flow = startDriveFlow(deps.db, deps.config, owner, deps.now());
      return respond(303, { Location: flow.url }, [flowCookie(flow.browserSecret)]);
    },

    async callback(req) {
      const clear = [clearCookie(DRIVE_FLOW_COOKIE, { secure, path: FLOW_PATH })];
      const url = new URL(req.url);
      const error = url.searchParams.get('error');
      if (error === 'access_denied') return fail('cancelled', clear);
      const owner = ownerOf(req);
      if (owner === null) return respond(403, {}, clear);
      if (error) return fail('google', clear);
      if (!deps.config) return fail('unavailable', clear);
      const flow = claimDriveFlow(
        deps.db, url.searchParams.get('state') ?? '', readCookie(req.headers.get('cookie'), DRIVE_FLOW_COOKIE) ?? '', owner, deps.now(),
      );
      if (!flow) return fail('expired', clear);
      const code = url.searchParams.get('code');
      if (!code) return fail('google', clear);
      try {
        await finishDriveConnection({ db: deps.db, config: deps.config, fetchImpl: deps.fetchImpl }, { code, verifier: flow.verifier, tutorId: owner }, deps.now());
      } catch (e) {
        return fail(e instanceof DriveConnectError ? e.code : 'google', clear);
      }
      try {
        const api = connectedDriveApi({ db: deps.db, config: deps.config, fetchImpl: deps.fetchImpl, now: deps.now });
        if (!api) throw new Error('no connection after saving it');
        await setUpRoot(deps.db, api, deps.now());
      } catch (e) {
        console.error(`drive: setting up the folders failed: ${(e as { code?: string }).code ?? 'error'}`);
        return fail('folders', clear);
      }
      return seeOther(site, `${FLOW_PATH}?connected=1`, clear);
    },
  };
}
