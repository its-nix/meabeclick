import { currentTutor, type TutorIdentity } from '$server/auth.ts';
import { json, type Cookies } from '@sveltejs/kit';
import { flagCalendarFailure, handle, inTransaction } from '$server/db.ts';
import { reserveBooking, enrollmentsForStudent, findAccountByEmail, findStudentInAccountByName, type AccountRow, type TeacherRow } from '$server/entities.ts';
import { heldCandidates, availabilityCandidates, bookingCandidates, type Candidates } from '$server/tutor-candidates.ts';
import { type Assignment } from '$server/tutor-assign.ts';
import { holdBooking, pendingById, claimPending, confirmLink, confirmedOutcome, saveConfirmationOutcome, type ConfirmationOutcome } from '$server/pending-bookings.ts';
import { recordEvent, sanitizeReferrer, VISITOR_ID_RE } from '$server/marketing.ts';
import { HEARD_DETAIL_MAX, HEARD_FROM_VALUES } from '$lib/marketing-labels.ts';
import { addPayment, lessonDateInIsrael } from '$server/payments.ts';
import { EnrollError, enrollFromBooking, type EnrollResult } from '$server/enroll.ts';
import { sendBookingEmail, sendFamilyBookingEmail, sendConfirmBookingEmail, esc, shell, type EnrolledForEmail } from '$server/email.ts';
import { issueAccountCredential } from '$server/access-credentials.ts';
import { enqueueNativeLessonForBooking } from '$server/native-learning/jobs.ts';
import { addLessonRequest } from '$server/requests.ts';
import { readJson } from '$server/http.ts';
import { planFor, kindFor, agorot } from '$lib/plans.ts';
import { setFamilySession, verifyPendingToken } from '$server/family-auth.ts';
import { withBookingSideEffects } from '../../booking/booking-side-effects.server.ts';
import type { RequestHandler } from './$types';
import { SUBJECT } from '$lib/subjects.ts';
import { isLessonMode, lessonPlace, type LessonMode } from '$lib/lesson-mode.ts';
import { bookingEvent } from '$server/booking-event.ts';
import { serviceAccount, createLessonEvent } from '$server/lesson-calendar.ts';
import { isValidEmailAddress, normalizeEmail } from '$server/email-address.ts';
import { getLearnerIntake, parseIntakeForm, saveLearnerIntake, snapshotIntakeForBooking } from '$server/booking-intake.ts';
import { seriesWindowFits, weeklyOccurrences, seriesCalendar, assignSeries } from '$server/booking-schedule.ts';
import { sendBookingMessages, seriesBookedEmail } from '$server/booking-messages.ts';
import { familyAcquisitionSource, recordFamilyAcquisitionSource } from '$server/acquisition-source.ts';

interface BookBody {
  name?: string;
  weeks?: number;
  intake?: unknown;
  subject?: string;
  /** The parent's optional note toward this lesson — a request, never a
   *  diagnosis. `topic` is the pre-rename field name, accepted only so a
   *  booking page a parent already has open does not lose what they typed;
   *  see resolveRequest() below. */
  request?: string;
  /** @deprecated use `request` — kept as a fallback, see resolveRequest(). */
  topic?: string;
  phone?: string;
  email?: string;
  level?: string;
  start?: string;
  end?: string;
  durationMin?: number;
  code?: string;
  /** The person booking is the person learning — no parent in the loop. */
  isSelf?: boolean;
  /** First-touch UTM + visitor id, sent by src/lib/marketing.ts's
   *  attribution() — see sanitizeAttribution() below for how this
   *  unvalidated shape becomes the booking's `source_utm` column and the
   *  server-written `lesson_scheduled` event's UTM columns. */
  attribution?: {
    utm?: { source?: string; medium?: string; campaign?: string; content?: string };
    visitorId?: string;
    /** External origin of the landing visit, when the client captured one. */
    referrer?: string;
  };
  /** The optional "איך שמעתם עלינו?" self-report — see HEARD_FROM_VALUES. */
  heardFrom?: string;
  /** Optional free text after "אחר". Kept only when heardFrom is `other`. */
  heardDetail?: string;
  /** Online or in person ($lib/lesson-mode.ts). Anything else is refused;
   *  absent is accepted as "never said" — see POST. */
  mode?: LessonMode;
}

/**
 * A body carrying every field a booking cannot do without.
 *
 * Checked in POST rather than in book(), because the check now has to run
 * BEFORE enrolment: enrolling a family and then rejecting their request for
 * a missing field would leave an account behind for a booking that never
 * happened. Expressed as a type predicate so book() can read the fields as
 * the strings they are without re-asking the same question.
 */
type ConfirmedBookBody = BookBody & {
  name: string; subject: string; phone: string;
  level: string; start: string; end: string; durationMin: number;
};

/* durationMin is checked through planFor, not for mere presence: it is what
   prices the lesson, and an unpriceable duration used to reserve the hour,
   answer 200 and then only console.error — a free lesson nothing on any
   screen would ever surface. Refusing here puts the rejection BEFORE the
   hour is claimed. */
const isComplete = (b: BookBody): b is ConfirmedBookBody =>
  !!(b.name && b.subject && b.phone && b.level && b.start && b.end)
  && planFor(b.durationMin) !== null;

// lesson_requests.text is unbounded TEXT and the booking textarea has no
// server-enforced limit of its own — see the matching maxlength on both
// textareas in +page.svelte. Keep this number in sync with those.
const MAX_REQUEST_LEN = 500;

// Same cap marketing.ts's recordEvent applies to every string it stores —
// keeping the two in sync means a UTM value that fits here always fits the
// marketing_events row the lesson_scheduled event (below) copies it into.
const ATTRIBUTION_MAX_LEN = 100;

function attributionString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return s ? s.slice(0, ATTRIBUTION_MAX_LEN) : undefined;
}

interface Attribution {
  utm: { source?: string; medium?: string; campaign?: string; content?: string };
  visitorId?: string;
  referrer?: string;
}

/**
 * Validates the client-claimed `attribution`: every UTM sub-field must be a
 * string (capped at 100 chars) or absent, and the visitor id must ALSO look
 * like what `initMarketing` mints — `marketing.ts`'s `VISITOR_ID_RE`, the
 * same check `/api/events` applies (task 4) — or absent; anything else (a
 * number, an object, an over-length string, a malformed visitor id) is
 * simply dropped rather than failing the whole request. Attribution is
 * measurement, never a required field: a malformed value here must never be
 * the reason a family cannot book a lesson. Returns null when nothing
 * usable survives, so callers can treat "no attribution" and "attribution
 * failed to parse" identically.
 */
function sanitizeAttribution(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const utm: Attribution['utm'] = {};
  if (r.utm && typeof r.utm === 'object') {
    const u = r.utm as Record<string, unknown>;
    const source = attributionString(u.source);
    const medium = attributionString(u.medium);
    const campaign = attributionString(u.campaign);
    const content = attributionString(u.content);
    if (source) utm.source = source;
    if (medium) utm.medium = medium;
    if (campaign) utm.campaign = campaign;
    if (content) utm.content = content;
  }

  const rawVisitorId = attributionString(r.visitorId);
  const visitorId = rawVisitorId && VISITOR_ID_RE.test(rawVisitorId) ? rawVisitorId : undefined;
  const referrer = sanitizeReferrer(r.referrer) ?? undefined;
  if (!Object.keys(utm).length && !visitorId && !referrer) return null;
  return { utm, visitorId, ...(referrer ? { referrer } : {}) };
}

/** One of the five self-report choices, or null for anything else — a
 *  stale client or a tampered request becomes "no answer", never a
 *  rejected booking over what is explicitly an optional question. */
function sanitizeHeardFrom(raw: unknown): string | null {
  return typeof raw === 'string' && HEARD_FROM_VALUES.has(raw) ? raw : null;
}

/** The optional sentence after "אחר". Kept only together with that choice,
 *  trimmed, and cut at HEARD_DETAIL_MAX. Anything else — a detail sent with
 *  a different choice, a non-string, whitespace — becomes null, and never
 *  rejects the booking. */
function sanitizeHeardDetail(raw: unknown, heardFrom: string | null): string | null {
  if (heardFrom !== 'other' || typeof raw !== 'string') return null;
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, HEARD_DETAIL_MAX);
  return s || null;
}

/** `request` is the current field name; `topic` is a deprecated one-line
 *  fallback for a client that hasn't picked up the rename yet — see the
 *  comment on BookBody.topic.
 *
 *  Wrapped in String() before trimming: BookBody is only a compile-time
 *  shape over an unvalidated JSON body, and isComplete() never inspects
 *  `request`/`topic` — it's optional, so nothing else checks its runtime
 *  type either. A non-string value (e.g. `{"request": 5}`) used to reach
 *  `.trim()` directly and throw mid-booking, after the family was already
 *  enrolled and the hour claimed. String() wraps the RESULT of the `??`
 *  chain, not each operand — so an explicit `request: ''` (nullish-safe,
 *  since `''` isn't nullish) still short-circuits the fallback to a stale
 *  `topic` instead of being coerced away first. See enroll.ts's
 *  `String(x || '').trim()` for the same coercion pattern used elsewhere
 *  in this codebase. */
const resolveRequest = (b: BookBody): string =>
  String(b.request ?? b.topic ?? '').trim().slice(0, MAX_REQUEST_LEN);

type Occurrence = { id: number | null; start: string; end: string };
type Reservation = {
  enrolled: EnrollResult | null;
  tutor: TeacherRow;
  occurrences: Occurrence[];
};

function prepareDelivery(body: ConfirmedBookBody, { enrolled, tutor, occurrences }: Reservation, sessionAccountId: number | null) {
  const { name, subject, phone, email, level, durationMin } = body;
  const request = resolveRequest(body);
  const place = lessonPlace(body.mode ?? null, tutor.meet_url ?? null);
  const booking = { name, subject, request, phone, email, level, start: body.start, durationMin, place, tutorName: tutor.name };
  const forEmail: EnrolledForEmail | null = enrolled ? {
    created: enrolled.created,
    accountCreated: enrolled.accountCreated,
    student: { code: enrolled.student.code, name: enrolled.student.name },
    portalLink: issueAccountCredential(enrolled.account.id, { type: 'system' }).link,
    teacherName: enrolled.teacherName,
  } : null;
  const mayHandOver = enrolled && (enrolled.accountCreated || enrolled.account.id === sessionAccountId);
  const series = occurrences.length > 1;
  const response = {
    place: enrolled ? place : null,
    portal: forEmail && mayHandOver ? {
      link: forEmail.portalLink, code: forEmail.student.code,
      studentName: forEmail.student.name, isNewFamily: forEmail.accountCreated,
    } : null,
    linkEmailed: !!forEmail && !mayHandOver,
    ...(!enrolled ? { pending: true } : {}),
    ...(series ? { seriesId: occurrences[0].id, occurrences: occurrences.map(o => ({ start: o.start })) } : {}),
  };
  const fallback = { ...response, ok: false, fallback: true, emailed: false, familyEmailed: false };

  async function deliver() {
    let inCalendar = true;
    let eventId: string | undefined;
    const sa = serviceAccount();
    if (!sa) inCalendar = false;
    else for (const occurrence of occurrences) {
      try {
        if (!tutor.calendar_id) throw new Error(`no lesson calendar for ${tutor.name}`);
        const { start, end, id } = occurrence;
        const event = bookingEvent({ ...booking, start, end }, place);
        const created = await createLessonEvent(sa, tutor.calendar_id, event);
        eventId ??= created;
        if (id !== null) {
          handle().prepare('UPDATE bookings_v2 SET calendar_event_id = ?, event_calendar_id = ? WHERE id = ?').run(created, tutor.calendar_id, id);
        }
      } catch (err) {
        inCalendar = false;
        flagBookingFailure({ name, start: occurrence.start }, (err as Error).message, tutor.id);
      }
    }

    const familyMessage = series && forEmail ? seriesBookedEmail({
      student: forEmail.student, family: { email }, tutor, subject, durationMin, place, occurrences,
    }) : null;
    const [emailed, familyEmailed] = await Promise.all([
      sendBookingEmail({ ...booking, occurrences: occurrences.map(({ start }) => ({ start })) }, inCalendar, forEmail).catch(err => {
        flagBookingFailure({ name, start: body.start }, `tutor booking email not sent: ${(err as Error).message}`, tutor.id);
        return false;
      }),
      familyMessage && forEmail
        ? sendBookingMessages([{
            ...familyMessage,
            text: `${familyMessage.text}\n\nהדף האישי: ${forEmail.portalLink}`,
            html: familyMessage.html + shell(`<p><a href="${esc(forEmail.portalLink)}">פתיחת הדף האישי</a></p>`),
          }]).then(result => result.sent === 1)
        : forEmail ? sendFamilyBookingEmail(booking, forEmail).catch(err => {
            console.error('[book] family email failed:', (err as Error).message);
            return false;
          }) : false,
    ]);
    return {
      ...response, emailed, familyEmailed,
      ...(inCalendar ? { ok: true, eventId } : { ok: false, fallback: true }),
    };
  }
  return { fallback, deliver };
}

function flagBookingFailure(booking: { name: string; start: string }, message: string, teacherId: number) {
  console.error('[book]', message);
  try {
    flagCalendarFailure(booking, message, teacherId);
  } catch (err) {
    console.error('[book] flagCalendarFailure failed:', err);
  }
}

export const POST: RequestHandler = async ({ request, cookies, locals }) => {
  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;

  /* The family confirming, from their inbox, a booking held for them —
     see holdForConfirmation below. */
  const confirm = (parsed as { confirm?: unknown } | null)?.confirm;
  if (typeof confirm === 'string') return confirmHeld(confirm, cookies);

  /* The form no longer asks for a subject — every lesson is maths — so a
     booking that names none is a maths booking. One that names another
     is still recorded as it says. */
  const body = { ...(parsed as BookBody) };
  body.subject = String(body.subject ?? '').trim() || SUBJECT;

  /* Moved up from book(): an incomplete request has to be refused BEFORE
     enrolment, or a request nobody can honour would still leave an account
     and a student behind. */
  if (!isComplete(body)) {
    return json({ error: 'חסרים פרטים' }, { status: 400 });
  }

  /* Reject at the public boundary, before an account lookup, calendar read,
     enrollment, or mail composition. Runtime JSON is not BookBody: arrays
     and nested recipient structures can otherwise stringify into a mailbox,
     while very long values reach Nodemailer's address parser. */
  if (!isValidEmailAddress(body.email)) {
    return json({ error: 'צריך כתובת מייל כדי לשלוח את הקישור לדף האישי' }, { status: 400 });
  }
  body.email = normalizeEmail(body.email);

  /* Real times, the start before the end, checked before anything reads
     them: an unparseable time used to reach a server error inside the
     tutor choice, and an end before the start booked a nonsense lesson. */
  if (Date.parse(body.end) - Date.parse(body.start) !== body.durationMin * 60_000) {
    return json({ error: 'המועד שנבחר לא תקין' }, { status: 400 });
  }

  /* Online or in person, and nothing else: a lesson at the student's home
     is not on offer, so a request for one is refused before anyone is
     enrolled or any hour claimed. A request that does not say at all is
     still booked, as "never said" (the tutor's copy shows it): a page
     opened before this field existed, and a confirmation held before it,
     must not cost a family their lesson. */
  if (body.mode !== undefined && !isLessonMode(body.mode)) {
    return json({ error: 'בחרו אם השיעור אונליין או פנים מול פנים' }, { status: 400 });
  }

  if (body.weeks !== undefined && (!Number.isInteger(body.weeks) || body.weeks < 1 || body.weeks > 12)) {
    return json({ error: 'בחרו בין שיעור אחד ל-12 שיעורים שבועיים' }, { status: 400 });
  }
  if (!seriesWindowFits(Date.parse(body.start), body.durationMin, body.weeks ?? 1)) {
    return json({ error: 'המועד שנבחר לא תקין' }, { status: 400 });
  }


  // Sanitized once, up front, and reused both for the booking row's own
  // source_utm/heard_from columns (reserveBooking, below) and for the
  // server-written lesson_scheduled event (near the bottom of this
  // handler) — so the two can never disagree about what this booking's
  // attribution was.
  const attribution = sanitizeAttribution(body.attribution);
  // Omission carries the family's saved answer. A valid explicit answer is
  // a correction; a signed-out known family must confirm before it is saved.
  const heardFrom = sanitizeHeardFrom(body.heardFrom);
  const heardFromDetail = sanitizeHeardDetail(body.heardDetail, heardFrom);

  /* A family we already know by the email typed in, and a visitor who is
     not signed in as them and is not the tutor booking for them. Anyone who
     knows a parent's email could otherwise put a child, a lesson and a
     charge on that family's page (pre-launch review, 2026-09-28). The hour
     is held and the address on file is asked; nothing is enrolled until
     they answer. docs/superpowers/specs/2026-09-28-confirm-known-email-booking-design.md */
  const signedInAs = locals.family?.kind === 'account' ? locals.family.id : null;
  const known = findAccountByEmail(body.email);
  if (known && known.id !== signedInAs && !locals.tutor) {
    return holdForConfirmation(body, known, { attribution, heardFrom, heardFromDetail });
  }

  return completeBooking(body, {
    cookies, sessionAccountId: signedInAs, tutor: locals.tutor, byTutor: !!locals.tutor, attribution, heardFrom, heardFromDetail,
  });
};

/** 409 when no candidate is free. A returning family whose own tutor is
 *  busy, while another tutor is free, is told so and handed their tutor's
 *  id, so the page can reload that tutor's hours — never offered the other
 *  tutor (spec D3). The id reveals nothing the tutors' public page doesn't. */
const slotTaken = { status: 409, body: { error: 'השעה הזו כבר תפוסה' } };
function noTutorFree(c: Candidates, a: Assignment): ConfirmationOutcome {
  return a.tutorBusy ? {
    status: 409,
    body: { code: 'TUTOR_BUSY', error: 'השעה הזאת לא פנויה אצל המורה שלכם', tutorId: c.familyTutorId },
  } : slotTaken;
}

interface CompleteCtx {
  cookies: Cookies;
  /** The family account this request is signed in as, if any. */
  sessionAccountId: number | null;
  /** The tutor booking for a family: not a step in anyone's funnel. */
  byTutor: boolean;
  tutor?: TutorIdentity | null;
  intake?: ValidIntake;
  attribution: Attribution | null;
  heardFrom: string | null;
  heardFromDetail: string | null;
  hold?: { id: number; teacherId: number | null };
}

function bookingTarget(body: ConfirmedBookBody) {
  const account = findAccountByEmail(body.email);
  const student = account && findStudentInAccountByName(account.id, body.name);
  return { account, student };
}

/** Who may teach this booking: a held booking's tutor, or the spec's rules 1–3. */
function candidatesFor(body: ConfirmedBookBody, ctx: Pick<CompleteCtx, 'tutor' | 'hold'> = {}, target = bookingTarget(body)): Candidates {
  const scoped = ctx.tutor;
  if (scoped && !currentTutor(scoped)) throw new BookingRejected({ status: 401, body: { error: 'unauthorized' } });
  if (scoped?.role === 'tutor') {
    const { student } = target;
    const enrollment = student && enrollmentsForStudent(student.id).find(e => e.subject === body.subject);
    if (enrollment?.teacher_id !== scoped.teacherId) {
      throw new BookingRejected({ status: 404, body: { error: 'student not found' } });
    }
    return { tutors: availabilityCandidates({ tutorId: scoped.teacherId }), returning: false, familyTutorId: null };
  }
  return ctx.hold?.teacherId != null ? heldCandidates(ctx.hold.teacherId) : bookingCandidates(body);
}

/** Holds the hour for a known family and asks the address on file. Nothing
 *  is awaited between the check and the hold, as with reserveBooking. */
async function holdForConfirmation(
  body: ConfirmedBookBody, account: AccountRow,
  extra: { attribution: Attribution | null; heardFrom: string | null; heardFromDetail: string | null },
): Promise<Response> {
  /* The choice completeBooking would make, so the hold is with the tutor
     the booking will be. Calendars first; from the choice to holdBooking
     nothing is awaited, as with reserveBooking. */
  const candidates = bookingCandidates(body);
  const slots = weeklyOccurrences(body.start, body.durationMin, body.weeks ?? 1);
  const calendar = await seriesCalendar(candidates, slots);
  const result = inTransaction(() => {
    const student = findStudentInAccountByName(account.id, body.name);
    const intake = parseBookingIntake(body, student?.id ?? null);
    if (!intake.ok) return { error: intakeError(intake.errors) };
    const payload = {
      ...body, attribution: extra.attribution,
      heardFrom: extra.heardFrom, heardDetail: extra.heardFromDetail,
    };
    const existing = handle().prepare(`
      SELECT id FROM pending_bookings WHERE account_id = ? AND body = ? AND status = 'pending'
        AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `).get(account.id, JSON.stringify(payload)) as { id: number } | undefined;
    if (existing) return { id: existing.id };
    const current = candidatesFor(body);
    const assigned = assignSeries(current, slots, calendar, student?.id ?? null);
    if (!assigned.tutor) return { error: slots.length > 1 ? seriesConflict(assigned.conflictDate) : slotTaken };
    const id = holdBooking({ accountId: account.id, teacherId: assigned.tutor.id, body: payload });
    handle().prepare('UPDATE pending_bookings SET validated_intake = ? WHERE id = ?').run(JSON.stringify(intake), id);
    const insert = handle().prepare('INSERT INTO booking_hold_slots (hold_id, student_id, start, "end") VALUES (?, ?, ?, ?)');
    for (const slot of slots) insert.run(id, student?.id ?? null, slot.start, slot.end);
    return { id };
  });
  if (result.error) return json(result.error.body, { status: result.error.status });
  const held = pendingById(result.id);
  const emailed = held && account.email
    ? await sendConfirmBookingEmail({
        to: account.email, studentName: body.name, subject: body.subject,
        lessonStart: body.start, link: confirmLink(held),
      }).catch(err => {
        console.error('[book] confirmation email failed:', (err as Error).message);
        return false;
      })
    : false;
  return json({ ok: true, awaitingConfirmation: true, emailed });
}

// Requests for the same token share the first delivery attempt. The durable
// receipt also covers a restart after the reservation has committed.
const confirming = new Map<number, Promise<ConfirmationOutcome>>();

async function confirmHeld(token: string, cookies: Cookies): Promise<Response> {
  const id = verifyPendingToken(token);
  if (id === null) return json(expiredHold.body, { status: expiredHold.status });

  let pending = confirming.get(id);
  if (!pending) {
    const saved = confirmedOutcome(id);
    if (saved) {
      if (saved.outcome.status === 200) signInConfirmed(cookies, saved.accountId);
      return json(saved.outcome.body, { status: saved.outcome.status });
    }
    const held = pendingById(id);
    if (!held) return json(expiredHold.body, { status: expiredHold.status });
    const { attribution, heardFrom, heardDetail, ...booking } = held.body as unknown as ConfirmedBookBody & {
      attribution?: Attribution | null; heardFrom?: string | null; heardDetail?: string | null;
    };
    pending = completeBooking(booking as ConfirmedBookBody, {
      cookies, sessionAccountId: held.accountId, byTutor: false,
      attribution: attribution ?? null,
      heardFrom: heardFrom ?? null,
      heardFromDetail: sanitizeHeardDetail(heardDetail, heardFrom ?? null),
      hold: { id, teacherId: held.teacherId }, intake: held.intake ?? undefined,
    }).then(async response => ({ status: response.status, body: await response.json() }))
      .finally(() => confirming.delete(id));
    confirming.set(id, pending);
  }

  const outcome = await pending;
  const saved = confirmedOutcome(id);
  if (outcome.status === 200 && saved) signInConfirmed(cookies, saved.accountId);
  return json(outcome.body, { status: outcome.status });
}

function signInConfirmed(cookies: Cookies, accountId: number) {
  setFamilySession(cookies, { kind: 'account', id: accountId }, { persistent: false });
}

const expiredHold = { status: 410, body: { error: 'הקישור לאישור לא תקף — ייתכן שפג תוקפו או שהשיעור כבר אושר' } };

function parseBookingIntake(body: ConfirmedBookBody, studentId: number | null) {
  const existing = studentId === null ? null : getLearnerIntake(studentId);
  return parseIntakeForm(body.intake === undefined ? body : body.intake, { grade: body.level, existing });
}

type ValidIntake = Extract<ReturnType<typeof parseBookingIntake>, { ok: true }>;

function intakeError(errors: Record<string, string | undefined>) {
  return { status: 400, body: { error: 'בדקו את הפרטים בשאלון ההכנה לשיעור', intakeErrors: errors } };
}

function seriesConflict(date: string): ConfirmationOutcome {
  const label = date.split('-').reverse().join('.');
  return { status: 409, body: { error: `השיעור בתאריך ${label} אינו פנוי. בחרו מועד אחר לסדרה.` } };
}

class BookingRejected extends Error {
  constructor(readonly outcome: ConfirmationOutcome) {
    super('Booking rejected');
  }
}

async function completeBooking(body: ConfirmedBookBody, ctx: CompleteCtx): Promise<Response> {
  const { hold, cookies, attribution, heardFrom, heardFromDetail } = ctx;
  const weeks = body.weeks ?? 1;
  const slots = weeklyOccurrences(body.start, body.durationMin, weeks);
  const initialTarget = bookingTarget(body);
  let candidates: Candidates;
  try { candidates = candidatesFor(body, ctx, initialTarget); } catch (err) {
    if (err instanceof BookingRejected) return json(err.outcome.body, { status: err.outcome.status });
    throw err;
  }
  const calendar = await seriesCalendar(candidates, slots);
  const account = findAccountByEmail(body.email);
  if (!hold && account && account.id !== ctx.sessionAccountId && !ctx.byTutor) {
    return holdForConfirmation(body, account, ctx);
  }
  if (hold && account?.id !== ctx.sessionAccountId) return json(expiredHold.body, { status: expiredHold.status });

  const portalWrites: (() => void)[] = [];
  let prepared: ReturnType<typeof prepareDelivery>;
  let reservation: Reservation;
  try {
    ({ prepared, reservation } = inTransaction(() => {
      // Calendar I/O can outlive the assignment. Resolve the current subject
      // and teacher again inside the reservation transaction, before any write.
      const target = bookingTarget(body);
      if (target.account?.id !== account?.id || (ctx.tutor && target.student?.id !== initialTarget.student?.id)) {
        throw new BookingRejected({ status: 404, body: { error: 'student not found' } });
      }
      const currentCandidates = candidatesFor(body, ctx, target);
      if (hold && !claimPending(hold.id)) throw new BookingRejected(expiredHold);

      // The claim, assignment, bookings and ledger writes run without an
      // await so another request cannot take the held hour between them.
      const { student } = target;
      const assigned = assignSeries(currentCandidates, slots, calendar, student?.id ?? null);
      const tutor = assigned.tutor;
      if (!tutor) {
        throw new BookingRejected(weeks > 1 ? seriesConflict(assigned.conflictDate) : noTutorFree(currentCandidates, assigned));
      }

      const intake = ctx.intake ?? parseBookingIntake(body, student?.id ?? null);
      if (!intake.ok) throw new BookingRejected(intakeError(intake.errors));
      // The chosen booking grade is also the grade fallback for older clients.
      intake.value.grade ??= body.level;

      const bookingSource = heardFrom ?? (target.account && familyAcquisitionSource(target.account.id)) ?? 'unknown';
      const common = {
        start: body.start,
        durationMin: body.durationMin,
        sourceUtm: attribution ? JSON.stringify({
          utm: attribution.utm, visitorId: attribution.visitorId ?? null,
          ...(attribution.referrer ? { referrer: attribution.referrer } : {}),
        }) : null,
        heardFrom: bookingSource,
        heardFromDetail,
        mode: body.mode ?? null,
        teacherId: tutor.id,
      };
      const enrolled = enrollFromBooking(body, tutor, write => { portalWrites.push(write); });
      const occurrences = slots.map(slot => {
        const start = weeks === 1 ? body.start : slot.start!;
        const end = weeks === 1 ? body.end : slot.end!;
        const id = reserveBooking({ ...common, start, end, studentId: enrolled.student.id, enrollmentId: enrolled.enrollment?.id });
        if (id === null) throw new BookingRejected(weeks > 1 ? seriesConflict(slot.date) : slotTaken);
        return { id, start, end };
      });
      if (weeks > 1) {
        const link = handle().prepare('UPDATE bookings_v2 SET series_id = ? WHERE id = ?');
        for (const row of occurrences) link.run(occurrences[0].id, row.id);
      }
      const booking = { enrolled, tutor, occurrences };
      writeBookingDetails(body, enrolled, occurrences, intake, bookingSource, ctx);
      const delivery = prepareDelivery(body, booking, hold ? null : ctx.sessionAccountId);
      if (hold) saveConfirmationOutcome(hold.id, { status: 200, body: { ...delivery.fallback, questionnaireBookingId: occurrences[0].id } });
      return { prepared: delivery, reservation: booking };
    }));
  } catch (err) {
    let outcome: ConfirmationOutcome;
    if (err instanceof BookingRejected) outcome = err.outcome;
    else if (err instanceof EnrollError && err.code === 'EMAIL_REQUIRED') {
      outcome = { status: 400, body: { error: err.message } };
    } else throw err;
    if (hold && outcome.status !== 410) {
      inTransaction(() => {
        if (claimPending(hold.id)) saveConfirmationOutcome(hold.id, outcome);
      });
    }
    return json(outcome.body, { status: outcome.status });
  }

  for (const write of portalWrites) {
    try {
      write();
    } catch (err) {
      flagBookingFailure({ name: body.name, start: body.start }, `portal page not written: ${(err as Error).message}`, reservation.tutor.id);
    }
  }

  const ids = reservation.occurrences.flatMap(({ id }) => id === null ? [] : [id]);
  const response = await withBookingSideEffects(ids, prepared.deliver).catch(err => {
    console.error('[book] delivery failed:', err);
    return prepared.fallback;
  });
  const responseBody = { ...response, ...(ids[0] != null && (reservation.enrolled?.accountCreated || reservation.enrolled?.account.id === ctx.sessionAccountId) ? { questionnaireBookingId: ids[0] } : {}) };
  if (hold) {
    saveConfirmationOutcome(hold.id, { status: 200, body: responseBody });
  } else if (reservation.enrolled?.accountCreated) {
    signInConfirmed(cookies, reservation.enrolled.account.id);
  }
  return json(responseBody);
}

function writeBookingDetails(
  body: ConfirmedBookBody, enrolled: EnrollResult, occurrences: Occurrence[],
  intake: Extract<ReturnType<typeof parseBookingIntake>, { ok: true }>, source: string, ctx: CompleteCtx,
) {
  const { account, student } = enrolled;
  saveLearnerIntake(student.id, intake.value, intake.clear);
  const plan = planFor(body.durationMin)!;
  const kind = kindFor(body.durationMin)!;
  const request = resolveRequest(body);
  for (const { id, start } of occurrences) {
    if (id === null) continue;
    snapshotIntakeForBooking(id, student.id);
    try {
      addPayment({
        accountId: account.id, studentId: student.id, bookingId: id,
        date: lessonDateInIsrael(start), kind, amountAgorot: agorot(plan.shekels), status: 'owed',
      });
    } catch (err) {
      // A live charge already recorded for this occurrence is sufficient.
      const liveCharge = handle().prepare("SELECT 1 FROM payments WHERE booking_id = ? AND status != 'void'").get(id);
      if (!liveCharge) throw err;
    }
    if (request) {
      try {
        addLessonRequest({ bookingId: id, studentId: student.id, source: 'parent', text: request });
      } catch (err) {
        console.error('[book] addLessonRequest failed:', err);
      }
    }
  }

  const bookingId = occurrences[0].id;
  if (bookingId === null) return;
  // Later occurrences are queued by the preparation horizon near their dates.
  const job = enqueueNativeLessonForBooking({ bookingId, studentId: student.id });
  if (!job) console.error('[book] native lesson enqueue failed; tutor preparation required');

  try {
    recordFamilyAcquisitionSource(account.id, source, ctx.heardFrom !== null);
  } catch (err) {
    console.error('[book] could not save family acquisition source:', err);
  }
  if (!ctx.byTutor) {
    try {
      recordEvent({
        event: 'lesson_scheduled', bookingId,
        visitorId: ctx.attribution?.visitorId, utm: ctx.attribution?.utm, referrer: ctx.attribution?.referrer,
      });
    } catch (err) {
      console.error('[book] recordEvent(lesson_scheduled) failed:', err);
    }
  }
}
