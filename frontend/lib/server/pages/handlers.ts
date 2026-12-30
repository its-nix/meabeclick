/**
 * The people-facing pages' POST routes on web Request/Response: a family claims a payment or adds an email; a
 * tutor settles a charge, overrides a color, adds an email, saves calendar settings, retries a calendar write or
 * cancels a lesson.
 * Plain forms answer 303; only the tree's color buttons post JSON. Every handler is behind postGuard.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { AccountError, activeTutorById, addStudentEmail, type Tutor } from '../accounts.ts';
import { readCookie, SESSION_COOKIE } from '../auth/cookies.ts';
import { readSession, type Session } from '../auth/sessions.ts';
import { parseCalendarForm, retryCalendarEvent } from '../booking/calendar-admin.ts';
import { cancelBooking } from '../booking/cancel.ts';
import { setTutorCalendar } from '../booking/tutor-calendar.ts';
import { postGuard, respond, seeOther } from '../http.ts';
import { isPayMethod, type PayMethod } from '../../shared/pay-methods.ts';
import { claimCharge, settleCharge } from '../payments.ts';
import { canSeeStudent, overrideNode } from '../views/students.ts';

export interface PageDeps {
  db: DatabaseSync; master: MasterTree; now: () => Date; siteUrl: string;
  calendar: { insert: (calendarId: string, event: object) => Promise<string> } | null;
  /** Removes a cancelled lesson's calendar event; throws when it could not. null when there is no calendar. */
  calendarCancel: ((calendarId: string, eventId: string) => Promise<unknown>) | null;
}

/** A form is a few fields; the calendar form's ten iCal addresses fit well inside this. */
const FORM_MAX = 64 * 1024;
/** One {node, color} pair. */
const JSON_MAX = 4 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const idOf = (raw: unknown): number | null => (typeof raw === 'string' && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);
/** Where a cancel goes back to: a /tutor page of this site, with no query, else the dashboard. */
const tutorBack = (raw: string): string => (/^\/tutor(\/[A-Za-z0-9_-]+)*$/.test(raw) ? raw : '/tutor');
const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};

/** null when the form names no method (a tab from before the choice); undefined for one the site does not know. */
const methodOf = (form: FormData): PayMethod | null | undefined => {
  const v = field(form, 'method');
  return v === '' ? null : isPayMethod(v) ? v : undefined;
};

class TooLarge extends Error {}

/** The body as bytes, refused past max whatever Content-Length says. */
async function cappedBody(req: Request, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = req.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > max) throw new TooLarge();
  if (!req.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The form fields, or the Response that refuses them. */
async function formOf(req: Request): Promise<FormData | Response> {
  try {
    const body = await cappedBody(req, FORM_MAX);
    return await new Request(req.url, { method: 'POST', body, headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData();
  } catch (e) {
    return respond(e instanceof TooLarge ? 413 : 400);
  }
}

export function createPageHandlers(deps: PageDeps) {
  const site = new URL(deps.siteUrl);
  const sessionOf = (req: Request): Session | null => readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE), deps.now());
  const tutorOf = (req: Request): Tutor | null => {
    const s = sessionOf(req);
    return s?.kind === 'tutor' ? s.tutor : null;
  };
  const familyOf = (req: Request) => {
    const s = sessionOf(req);
    return s?.kind === 'family' && s.studentId !== null ? { ...s, studentId: s.studentId } : null;
  };

  return {
    async claim(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      // A child's session never reaches the charges: refused before any is read (claimCharge checks again).
      const family = familyOf(req);
      if (!family || !family.isPayer) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      const id = idOf(field(form, 'charge'));
      if (id === null) return respond(404);
      const method = methodOf(form);
      if (method === undefined) return respond(400);
      const result = claimCharge(deps.db, { studentId: family.studentId, email: family.email }, id, deps.now(), method);
      if (result === 'claimed') return seeOther(site, '/student/payments?claimed=1');
      if (result === 'not-payer') return respond(403);
      // A second tap, or an old tab: the charge is already marked or paid, which is what the family wanted.
      const now = deps.db.prepare('SELECT c.status FROM charges c WHERE c.id = ? AND c.student_id = ?').get(id, family.studentId) as { status: string } | undefined;
      if (now?.status === 'claimed' || now?.status === 'paid') return seeOther(site, '/student/payments?claimed=1');
      return seeOther(site, '/student/payments?error=claim');
    },

    async addFamilyEmail(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const family = familyOf(req);
      if (!family || !family.isPayer) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      try {
        addStudentEmail(deps.db, family.studentId, field(form, 'email'), deps.now().toISOString());
      } catch (e) {
        if (e instanceof AccountError && (e.code === 'invalid-email' || e.code === 'duplicate-email' || e.code === 'too-many-emails')) {
          return seeOther(site, `/student/emails?error=${e.code}`);
        }
        throw e;
      }
      return seeOther(site, '/student/emails?added=1');
    },

    async settle(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      const id = idOf(field(form, 'charge'));
      if (id === null) return respond(404);
      const outcome = field(form, 'outcome');
      if (outcome !== 'paid' && outcome !== 'not-received' && outcome !== 'reopen') return respond(400);
      const method = methodOf(form);
      if (method === undefined) return respond(400);
      const result = settleCharge(deps.db, tutor, id, outcome, deps.now(), method);
      if (result === 'forbidden') return respond(403);
      // After "paid", the page offers an undo for that charge.
      if (result === 'paid') return seeOther(site, `/tutor/payments?done=paid&charge=${id}`);
      if (result === 'not-received' || result === 'reopened') return seeOther(site, `/tutor/payments?done=${result}`);
      return seeOther(site, '/tutor/payments?error=handled');
    },

    async override(req: Request, studentId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return json(403, { kind: 'forbidden' });
      const id = idOf(studentId);
      if (id === null) return json(404, { kind: 'not-found' });
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(await cappedBody(req, JSON_MAX)));
      } catch (e) {
        return e instanceof TooLarge ? json(413, { kind: 'too-large' }) : json(400, { kind: 'invalid' });
      }
      const b = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
      const result = overrideNode(deps.db, deps.master, tutor, { studentId: id, node: b.node, color: b.color }, deps.now());
      const status = { saved: 200, invalid: 400, forbidden: 403, 'not-found': 404 }[result];
      return json(status, { kind: result });
    },

    async addTutorEmail(req: Request, studentId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return respond(403);
      const id = idOf(studentId);
      if (id === null) return respond(404);
      if (!canSeeStudent(deps.db, tutor, id)) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      try {
        addStudentEmail(deps.db, id, field(form, 'email'), deps.now().toISOString());
      } catch (e) {
        if (e instanceof AccountError && (e.code === 'invalid-email' || e.code === 'duplicate-email' || e.code === 'too-many-emails')) {
          return seeOther(site, `/tutor/students/${id}?error=${e.code}`);
        }
        throw e;
      }
      return seeOther(site, `/tutor/students/${id}?added=1`);
    },

    async saveCalendar(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      // Each tutor changes only their own settings, the owner too.
      const named = field(form, 'tutor');
      if (named !== '' && idOf(named) !== tutor.id) return respond(403);
      const parsed = parseCalendarForm(form);
      if (!parsed.ok) return seeOther(site, `/tutor/calendar?error=${parsed.field}`);
      setTutorCalendar(deps.db, tutor.id, parsed.patch);
      return seeOther(site, '/tutor/calendar?saved=1');
    },

    async retryCalendar(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return respond(403);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      const id = idOf(field(form, 'booking'));
      if (id === null) return respond(404);
      const result = await retryCalendarEvent(deps, tutor, id);
      if (result === 'forbidden') return respond(403);
      if (result === 'not-found') return respond(404);
      return seeOther(site, `/tutor?calendar=${result}`);
    },

    async cancelLesson(req: Request, bookingId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const tutor = tutorOf(req);
      if (!tutor) return respond(403);
      const id = idOf(bookingId);
      if (id === null) return respond(404);
      const form = await formOf(req);
      if (form instanceof Response) return form;
      const back = tutorBack(field(form, 'back'));
      const { result, kept, calendarFailed } = await cancelBooking({ db: deps.db, now: deps.now, calendarCancel: deps.calendarCancel ?? null }, tutor, id);
      if (result !== 'cancelled') return seeOther(site, `${back}?error=${result}`);
      return seeOther(site, `${back}?cancelled=${kept ?? '1'}${calendarFailed ? '&calendar=failed' : ''}`);
    },
  };
}

export type PageHandlers = ReturnType<typeof createPageHandlers>;
