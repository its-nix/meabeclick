/** The booking routes on web Request/Response: slots, submit, and the held-booking confirmation. */
import { SESSION_COOKIE, readCookie, sessionCookie } from '../auth/cookies.ts';
import { allow } from '../auth/rate-limit.ts';
import { endSession, readSession, type Session } from '../auth/sessions.ts';
import type { DriveApi } from '../drive/api.ts';
import { studentsForEmail } from '../accounts.ts';
import { postGuard, respond, seeOther } from '../http.ts';
import { planFor } from '../../shared/plans.ts';
import { tutorTimes, type Who } from './availability.ts';
import { confirmHold } from './confirm.ts';
import { BOOKING_UPLOAD, parseBookingForm } from './request.ts';
import { submitBooking, type SubmitDeps, type SubmitResult } from './submit.ts';

/** The Drive client is looked up per request: the owner may connect or lose it at any time. */
export type BookingDeps = Omit<SubmitDeps, 'drive'> & { drive: () => DriveApi | null };

export interface BookingHandlers {
  slots(req: Request): Promise<Response>;
  submit(req: Request): Promise<Response>;
  confirm(req: Request): Promise<Response>;
}

/** Three files at the limit, plus room for the fields and the multipart framing. */
export const MAX_SUBMIT_BYTES = BOOKING_UPLOAD.maxTotalBytes + 1024 * 1024;
const MINUTE = 60_000, HOUR = 3600_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const ipOf = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

const STATUS: Record<SubmitResult['kind'], number> = { booked: 200, held: 200, taken: 409, refused: 422 };

export function createBookingHandlers(deps: BookingDeps): BookingHandlers {
  const site = new URL(deps.siteUrl);
  const secure = site.protocol === 'https:';
  const submitDeps = (): SubmitDeps => ({ ...deps, drive: deps.drive() });
  const sessionOf = (req: Request): Session | null =>
    readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE), deps.now());

  return {
    async slots(req) {
      if (req.method !== 'GET') return respond(405, { Allow: 'GET' });
      if (!allow(deps.db, `book-slots:${ipOf(req)}`, 60, MINUTE, deps.now())) return json(429, { error: 'too-many' });
      const query = new URL(req.url).searchParams;
      const plan = planFor(Number(query.get('minutes')));
      if (!plan) return json(400, { error: 'minutes' });
      const s = sessionOf(req);
      // A signed-in family may say which child the lesson is for, or "new"; anyone else's say is ignored.
      let who: Who = null;
      if (s?.kind === 'family') {
        const asked = query.get('student');
        const own = studentsForEmail(deps.db, s.email).find(x => String(x.id) === asked);
        who = own ? { studentId: own.id } : asked !== 'new' && s.studentId !== null ? { studentId: s.studentId } : { email: s.email };
      }
      const r = await tutorTimes(deps, plan.minutes as 45 | 90 | 135, who, Number(query.get('tutor')) || null);
      return json(200, { tutors: r.tutors, tutor: r.tutor, slots: r.slots.map(x => ({ start: x.start, end: x.end, dateLabel: x.dateLabel, timeLabel: x.timeLabel })) });
    },

    async submit(req) {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const length = req.headers.get('content-length');
      if (length === null || !/^\d+$/.test(length)) return respond(411);
      if (Number(length) > MAX_SUBMIT_BYTES) return respond(413);
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return json(400, { errors: {} });
      }
      const parsed = parseBookingForm(form, deps.master);
      if (!parsed.ok) return json(400, { errors: parsed.errors });
      const result = await submitBooking(submitDeps(), parsed.value, parsed.files, sessionOf(req), ipOf(req));
      if (result.kind === 'refused' && result.code === 'too-many') return json(429, result);
      if (result.kind === 'booked') return json(200, { kind: 'booked', notSaved: result.notSaved });
      return json(STATUS[result.kind], result);
    },

    async confirm(req) {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      if (!allow(deps.db, `book-confirm:${ipOf(req)}`, 60, HOUR, deps.now())) return respond(429);
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return respond(400);
      }
      const t = String(form.get('t') ?? ''), student = String(form.get('student') ?? '');
      const choice = student === 'new' ? 'new' : /^[1-9]\d{0,9}$/.test(student) ? Number(student) : null;
      if (choice === null) return respond(400);
      const r = await confirmHold(submitDeps(), t, choice, deps.now());
      const back = (error: string) => seeOther(site, `/book/confirm?t=${encodeURIComponent(t)}&error=${error}`);
      if (r.kind === 'expired') return back('expired');
      if (r.kind === 'taken') return back('taken');
      if (r.kind === 'bad-student') return respond(403);
      const old = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
      if (old) endSession(deps.db, old);
      return seeOther(site, '/book/done', [sessionCookie(r.sessionToken, { persistent: false, maxAgeSec: 0, secure })]);
    },
  };
}
