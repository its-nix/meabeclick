// The sign-in HTTP layer: web-standard Request in, Response out. Routes under frontend/app only delegate here.
import type { DatabaseSync } from 'node:sqlite';
import type { JWTVerifyGetKey } from 'jose';
import { activeTutorByEmail, normalizeEmail, studentsForEmail } from '../accounts.ts';
import type { Mailer } from '../mail.ts';
import { signInEmail } from '../mail.ts';
import { claimGoogleFlow, startGoogleFlow, verifyGoogleIdToken, type GoogleConfig, type GoogleIntent, type GoogleProfile } from './google.ts';
import { issueEmailLink, redeemLink } from './links.ts';
import { allow } from './rate-limit.ts';
import { createSession, endSession, readSession, selectStudent, type NewSession } from './sessions.ts';
import { clearCookie, googleFlowCookie, GOOGLE_FLOW_COOKIE, readCookie, sessionCookie, SESSION_COOKIE } from './cookies.ts';
import { postGuard, respond, seeOther } from '../http.ts';

export interface AuthDeps {
  db: DatabaseSync;
  mailer: Mailer | null;
  google: GoogleConfig | null;
  googleKeys: JWTVerifyGetKey;
  exchangeCode: (config: GoogleConfig, code: string, verifier: string) => Promise<string>;
  now: () => Date;
  siteUrl: string;
  /**
   * A link request is answered this long after it arrives, known email or not, so the answer's timing
   * cannot tell whether an email has an account. Default LINK_ANSWER_MS.
   */
  linkAnswerMs?: number;
}

export interface AuthHandlers {
  /** GET /signin/google?as=family|tutor&next= */
  startGoogle(req: Request): Promise<Response>;
  /** GET /signin/google/callback */
  googleCallback(req: Request): Promise<Response>;
  /** POST /signin/email, form: email */
  requestEmailLink(req: Request): Promise<Response>;
  /** POST /signin/link/confirm, form: t */
  confirmLink(req: Request): Promise<Response>;
  /** POST /signin/pick/confirm, form: student */
  confirmPick(req: Request): Promise<Response>;
  /** POST /signout */
  signOut(req: Request): Promise<Response>;
}

export type SignInError =
  | 'cancelled' | 'google' | 'unavailable' | 'expired' | 'no-account' | 'email-proof' | 'tutor' | 'mail' | 'too-many' | 'invalid-email';

export const SIGN_IN_ERRORS: Record<SignInError, string> = Object.freeze({
  'cancelled': 'הכניסה בוטלה. אפשר לנסות שוב.',
  'google': 'לא הצלחנו להשלים את הכניסה עם Google. נסו שוב.',
  'unavailable': 'הכניסה עם Google לא זמינה כרגע. אפשר להיכנס עם קישור במייל.',
  'expired': 'הקישור כבר לא תקף. שלחו לעצמכם קישור חדש.',
  'no-account': 'חשבון Google הזה לא רשום אצלנו. היכנסו עם המייל שנתתם בהזמנת השיעור, או כתבו למורה בוואטסאפ.',
  'email-proof': 'דרך חשבון Google הזה איננו יכולים לוודא שהמייל שלכם. שלחו לעצמכם קישור כניסה במייל.',
  'tutor': 'חשבון Google הזה לא מורשה ללוח הבקרה. בחרו את חשבון המורה.',
  'mail': 'לא הצלחנו לשלוח את המייל כרגע. נסו שוב בעוד רגע, או כתבו למורה בוואטסאפ.',
  'too-many': 'כבר שלחנו כמה קישורים בשעה האחרונה. בדקו את תיבת המייל, גם בספאם, ונסו שוב בעוד שעה.',
  'invalid-email': 'כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com',
});

const HOUR = 3_600_000;
const EMAIL_LIMIT = 3, IP_LIMIT = 10;
const FLOW_COOKIE_SEC = 600;
/** Long enough for a usual Gmail send to finish before the answer. */
export const LINK_ANSWER_MS = 2500;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function createAuthHandlers(deps: AuthDeps): AuthHandlers {
  const site = new URL(deps.siteUrl);
  const secure = site.protocol === 'https:';

  const to = (path: string, cookies: string[] = []) => seeOther(site, path, cookies);
  /** Back to the form the person came from, with the reason. */
  const fail = (code: SignInError, cookies: string[] = [], intent: GoogleIntent = 'family') =>
    to(`/signin?${intent === 'tutor' ? 'as=tutor&' : ''}error=${code}`, cookies);

  const guard = (req: Request) => postGuard(req, site.origin);

  const form = async (req: Request): Promise<FormData> => {
    try {
      return await req.formData();
    } catch {
      return new FormData();
    }
  };
  const field = (f: FormData, name: string) => {
    const v = f.get(name);
    return typeof v === 'string' ? v : '';
  };

  /** Starts a session, ending any session this browser already had. */
  const signIn = (req: Request, s: NewSession, persistent: boolean) => {
    const old = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
    if (old) endSession(deps.db, old);
    const now = deps.now();
    const { token, expiresAt } = createSession(deps.db, s, persistent, now);
    const maxAgeSec = Math.round((expiresAt.getTime() - now.getTime()) / 1000);
    return sessionCookie(token, { persistent, maxAgeSec, secure });
  };

  const onlyStudent = (email: string): number | null => {
    const students = studentsForEmail(deps.db, email);
    return students.length === 1 ? students[0].id : null;
  };

  return {
    async startGoogle(req) {
      const url = new URL(req.url);
      const intent = url.searchParams.get('as') === 'tutor' ? 'tutor' : 'family';
      if (!deps.google) return fail('unavailable', [], intent);
      const flow = startGoogleFlow(deps.db, deps.google, intent, url.searchParams.get('next'), deps.now());
      return respond(303, { Location: flow.url }, [googleFlowCookie(flow.browserSecret, { maxAgeSec: FLOW_COOKIE_SEC, secure })]);
    },

    async googleCallback(req) {
      const clearFlow = clearCookie(GOOGLE_FLOW_COOKIE, { secure, path: '/signin/google' });
      const url = new URL(req.url);
      if (!deps.google) return fail('unavailable', [clearFlow]);
      const flow = claimGoogleFlow(
        deps.db, url.searchParams.get('state') ?? '', readCookie(req.headers.get('cookie'), GOOGLE_FLOW_COOKIE) ?? '', deps.now(),
      );
      const error = url.searchParams.get('error');
      if (error) return fail(error === 'access_denied' ? 'cancelled' : 'google', [clearFlow], flow?.intent);
      if (!flow) {
        // A phone browser can load this URL twice (Brave reloads it when it switches between mobile and desktop
        // mode). The first load signed this browser in and used up the flow, so the second one finds no flow.
        // A browser that is signed in already has nothing to redo: send it on, and start no new session.
        const session = readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE) ?? undefined, deps.now());
        if (session?.kind === 'tutor') return to('/tutor', [clearFlow]);
        if (session?.kind === 'family') return to(session.studentId === null ? '/signin/pick' : '/student', [clearFlow]);
        return fail('expired', [clearFlow]);
      }
      let profile: GoogleProfile;
      try {
        const code = url.searchParams.get('code');
        if (!code) throw new Error('google');
        const idToken = await deps.exchangeCode(deps.google, code, flow.verifier);
        profile = await verifyGoogleIdToken(idToken, { clientId: deps.google.clientId, nonce: flow.nonce, keys: deps.googleKeys });
      } catch {
        return fail('google', [clearFlow], flow.intent);
      }
      if (flow.intent === 'tutor') {
        const tutor = profile.emailProven ? activeTutorByEmail(deps.db, profile.email) : null;
        if (!tutor) return fail('tutor', [clearFlow], 'tutor');
        return to(flow.nextPath, [clearFlow, signIn(req, { kind: 'tutor', tutorId: tutor.id }, true)]);
      }
      if (!profile.emailProven) return fail('email-proof', [clearFlow]);
      if (studentsForEmail(deps.db, profile.email).length === 0) return fail('no-account', [clearFlow]);
      const studentId = onlyStudent(profile.email);
      const cookie = signIn(req, { kind: 'family', email: profile.email, studentId }, true);
      return to(studentId === null ? '/signin/pick' : flow.nextPath, [clearFlow, cookie]);
    },

    async requestEmailLink(req) {
      const refused = guard(req);
      if (refused) return refused;
      const email = normalizeEmail(field(await form(req), 'email'));
      if (!email) return fail('invalid-email');
      const now = deps.now();
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
      const allowed = allow(deps.db, `ip:${ip}`, IP_LIMIT, HOUR, now) && allow(deps.db, `email:${email}`, EMAIL_LIMIT, HOUR, now);
      if (!allowed) return fail('too-many');
      // Known or not, the answer comes at the same moment. Only a send that has already failed by then
      // is reported (the plan's honest-outage ruling); a later failure is logged.
      const answerAt = sleep(deps.linkAnswerMs ?? LINK_ANSWER_MS).then(() => 'answer' as const);
      const token = issueEmailLink(deps.db, email, now);
      let outcome: 'answer' | 'sent' | 'failed' = 'answer';
      if (token && !deps.mailer) outcome = 'failed';
      else if (token && deps.mailer) {
        const link = new URL('/signin/link', site);
        link.searchParams.set('t', token);
        const sending = deps.mailer.send(signInEmail(email, link.toString())).then(() => 'sent' as const, () => 'failed' as const);
        outcome = await Promise.race([sending, answerAt]);
        if (outcome === 'answer') {
          void sending.then(result => {
            if (result === 'failed') console.error('sign-in email: the send failed after the page had answered');
          });
        }
      }
      await answerAt;
      return outcome === 'failed' ? fail('mail') : to('/signin?sent=1');
    },

    async confirmLink(req) {
      const refused = guard(req);
      if (refused) return refused;
      const link = redeemLink(deps.db, field(await form(req), 't'), deps.now());
      if (!link) return fail('expired');
      const studentId = link.studentId ?? onlyStudent(link.email);
      const cookie = signIn(req, { kind: 'family', email: link.email, studentId }, false);
      return to(studentId === null ? '/signin/pick' : '/student', [cookie]);
    },

    async confirmPick(req) {
      const refused = guard(req);
      if (refused) return refused;
      const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
      const student = Number(field(await form(req), 'student'));
      if (!token || !Number.isInteger(student) || !selectStudent(deps.db, token, student, deps.now())) return respond(403);
      return to('/student');
    },

    async signOut(req) {
      const refused = guard(req);
      if (refused) return refused;
      const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
      if (token) endSession(deps.db, token);
      return to('/signin', [clearCookie(SESSION_COOKIE, { secure })]);
    },
  };
}
