import { currentTutor, type TutorIdentity } from '$server/auth.ts';
import { json, type Cookies } from '$server/runtime-responses.ts';
import { flagCalendarFailure, handle, inTransaction } from '$server/db.ts';
import { reserveBooking, enrollmentsForStudent, findAccountByEmail, findStudentInAccountByName, type AccountRow, type TeacherRow } from '$server/entities.ts';
import { heldCandidates, availabilityCandidates, bookingCandidates, type Candidates } from '$server/tutor-candidates.ts';
import { calendarBusyAround, calendarWindowFits, tutorsToAsk, type Assignment } from '$server/tutor-assign.ts';
import { bookableTime } from '$server/tutor-slots.ts';
import { holdBooking, pendingById, claimPending, confirmLink, confirmedOutcome, saveConfirmationOutcome, openHoldCount, MAX_OPEN_HOLDS_PER_ACCOUNT, type ConfirmationOutcome } from '$server/pending-bookings.ts';
import { allowBooking, allowBookingConfirmation } from '$server/booking-rate-limit.ts';
import { recordEvent, sanitizeReferrer, VISITOR_ID_RE } from '$server/marketing.ts';
import { addPayment, lessonDateInIsrael } from '$server/payments.ts';
import { EnrollError, enrollFromBooking, type EnrollResult } from '$server/enroll.ts';
import { sendBookingEmail, sendFamilyBookingEmail, sendConfirmBookingEmail, type EnrolledForEmail } from '$server/email.ts';
import { issueAccountCredential } from '$server/access-credentials.ts';
import { enqueueNativeLessonForBooking } from '$server/native-learning/jobs.ts';
import { addLessonRequest } from '$server/requests.ts';
import { readJson } from '$server/http.ts';
import { BOOKING_FIELD_LIMITS, checkBookingFields } from '$server/booking-fields.ts';
import { planFor, kindFor, agorot } from '$lib/plans.ts';
import { setFamilySession, verifyPendingToken } from '$server/family-auth.ts';
import { proveAccountInbox } from '$server/session-version.ts';
import { withBookingSideEffects } from '$server/booking-side-effects.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';
import { SUBJECT } from '$lib/subjects.ts';
import { isLessonMode, lessonPlace, type LessonMode } from '$lib/lesson-mode.ts';
import { bookingEvent } from '$server/booking-event.ts';
import { serviceAccount, createLessonEvent } from '$server/lesson-calendar.ts';
import { isValidEmailAddress, normalizeEmail } from '$server/email-address.ts';
import { getLearnerIntake, parseIntakeForm, saveLearnerIntake, snapshotIntakeForBooking } from '$server/booking-intake.ts';
import { rememberIntake } from '$server/student-memory/writers.ts';
import { openBookingQuiz } from '$server/quiz/booking.ts';
import {
  claimVerifiedFiles, fileTokensFrom, FILE_URL, heldFilesOf, settleClaimedFiles, verifyFileTokens, withoutFileTokens,
  type ClaimResult, type HeldFiles,
} from '$server/booking-files/store.ts';
import { skippedFilesNotice } from '$lib/booking-files.ts';
import { assignBooking } from '$server/booking-schedule.ts';
import {
  familyAcquisitionSource, recordFamilyAcquisitionSource, sanitizeHeardDetail, sanitizeHeardFrom,
} from '$server/acquisition-source.ts';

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

/* The body is anonymous JSON, so a field is a string of a sane length or it is
   missing: a number where the phone belongs used to get as far as the
   confirmation email, after the family was already enrolled. The email has
   its own check (isValidEmailAddress). */
const { name: MAX_NAME_LEN, subject: MAX_SUBJECT_LEN, phone: MAX_PHONE_LEN, level: MAX_LEVEL_LEN } = BOOKING_FIELD_LIMITS;
const MAX_TIME_LEN = 40;
/* The student code becomes a file name and a link: bound it before anything is
   enrolled. makeCode() cleans what is left. */
const MAX_CODE_LEN = 40;
const MAX_HELD_BODY_CHARS = 50_000;
const isOptionalCode = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && value.length <= MAX_CODE_LEN);
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;

/* durationMin is checked through planFor, not for mere presence: it is what
   prices the lesson, and an unpriceable duration used to reserve the hour,
   answer 200 and then only console.error — a free lesson nothing on any
   screen would ever surface. Refusing here puts the rejection BEFORE the
   hour is claimed. */
const isComplete = (b: BookBody): b is ConfirmedBookBody =>
  isText(b.name, MAX_NAME_LEN) && isText(b.subject, MAX_SUBJECT_LEN) && isText(b.phone, MAX_PHONE_LEN)
  && isText(b.level, MAX_LEVEL_LEN) && isText(b.start, MAX_TIME_LEN) && isText(b.end, MAX_TIME_LEN)
  && isOptionalCode(b.code) && planFor(b.durationMin) !== null;

// lesson_requests.text is unbounded TEXT and the booking textarea has no
// server-enforced limit of its own — see the matching maxLength on the
// request textarea in frontend/app/booking/booking-flow.tsx. Keep the two in sync.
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

/** `request` is the current field name; `topic` is a deprecated one-line
 *  fallback for a client that hasn't picked up the rename yet — see the
 *  comment on BookBody.topic.
 *
 *  BookBody is only a compile-time shape over an unvalidated JSON body, and
 *  isComplete() never inspects `request`/`topic`. A number or boolean (e.g.
 *  `{"request": 5}`) is stored as its text, instead of reaching `.trim()` and
 *  throwing mid-booking, after the family was already enrolled and the hour
 *  claimed. An array or object is never turned into text: it counts as no note
 *  at all. The check is on the result of the `??` chain, so an explicit
 *  `request: ''` still short-circuits the fallback to a stale `topic`. */
const resolveRequest = (b: BookBody): string => {
  const raw: unknown = b.request ?? b.topic;
  const text = typeof raw === 'string' ? raw : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : '';
  return text.trim().slice(0, MAX_REQUEST_LEN);
};

type Occurrence = { id: number | null; start: string; end: string };
type Reservation = {
  enrolled: EnrollResult | null;
  tutor: TeacherRow;
  occurrence: Occurrence;
};

function questionnaireHandoff({ enrolled, occurrence }: Reservation, sessionAccountId: number | null) {
  return occurrence.id !== null && (enrolled?.accountCreated || enrolled?.account.id === sessionAccountId)
    ? { questionnaireBookingId: occurrence.id } : {};
}

function prepareDelivery(
  body: ConfirmedBookBody, { enrolled, tutor, occurrence }: Reservation, sessionAccountId: number | null,
  files: ClaimResult['claimed'] = [],
) {
  const { name, subject, phone, email, level, durationMin } = body;
  const request = resolveRequest(body);
  const place = lessonPlace(body.mode ?? null, tutor.meet_url ?? null);
  const booking = {
    name, subject, request, phone, email, level, start: body.start, durationMin, place, tutorName: tutor.name,
    files: files.map(file => ({ name: file.name, url: FILE_URL(file.id) })),
  };
  const forEmail: EnrolledForEmail | null = enrolled ? {
    created: enrolled.created,
    accountCreated: enrolled.accountCreated,
    student: { code: enrolled.student.code, name: enrolled.student.name },
    portalLink: issueAccountCredential(enrolled.account.id, { type: 'system' }, { provesInbox: true }).link,
    teacherName: enrolled.teacherName,
  } : null;
  const mayHandOver = enrolled && (enrolled.accountCreated || enrolled.account.id === sessionAccountId);
  /* The link in the response goes to whoever sent the request, and the copy to
     the staff mailbox to someone else again; neither has shown they own the
     address. Each is a link of its own that does not count as proof of the
     inbox. The family's emailed one does, and stays valid beside them. */
  const unproven = { provesInbox: false, keepOthers: true };
  const handoffLink = enrolled && mayHandOver
    ? issueAccountCredential(enrolled.account.id, { type: 'system' }, unproven).link
    : null;
  const staffLink = enrolled ? issueAccountCredential(enrolled.account.id, { type: 'system' }, unproven).link : null;
  const response = {
    place: enrolled ? place : null,
    portal: forEmail && handoffLink ? {
      link: handoffLink, code: forEmail.student.code,
      studentName: forEmail.student.name, isNewFamily: forEmail.accountCreated,
    } : null,
    linkEmailed: !!forEmail && !mayHandOver,
    ...(!enrolled ? { pending: true } : {}),
  };
  const fallback = { ...response, ok: false, fallback: true, emailed: false, familyEmailed: false };

  async function deliver() {
    let inCalendar = true;
    let eventId: string | undefined;
    const sa = serviceAccount();
    if (!sa) inCalendar = false;
    else {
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

    const [emailed, familyEmailed] = await Promise.all([
      sendBookingEmail(booking, inCalendar, forEmail && staffLink ? { ...forEmail, portalLink: staffLink } : forEmail).catch(err => {
        flagBookingFailure({ name, start: body.start }, `tutor booking email not sent: ${(err as Error).message}`, tutor.id);
        return false;
      }),
      forEmail ? sendFamilyBookingEmail(booking, forEmail).catch(err => {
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

const tooManyRequests = () => json({ error: 'שלחתם הרבה בקשות בזמן קצר. נסו שוב בעוד כמה דקות, או כתבו לנו בוואטסאפ.' }, {
  status: 429, headers: { 'Retry-After': '3600' },
});

export const POST: RequestHandler = async ({ request, cookies, locals, getClientAddress }) => {
  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;

  /* The family confirming, from their inbox, a booking held for them —
     see holdForConfirmation below. */
  const confirm = (parsed as { confirm?: unknown } | null)?.confirm;
  if (typeof confirm === 'string') {
    if (!allowBookingConfirmation(getClientAddress())) return tooManyRequests();
    return confirmHeld(confirm, cookies);
  }

  /* The form no longer asks for a subject — every lesson is maths — so a
     booking that names none is a maths booking. One that names another
     is still recorded as it says. */
  const body = { ...(parsed as BookBody) };
  /* A hold's file claims come from this server's own verification and live in
     their own column. Whatever a request says under those names is dropped
     before anything reads the body, so it can never be taken for a receipt. */
  delete (body as Record<string, unknown>).heldFiles;
  delete (body as Record<string, unknown>).heldFilesSkipped;

  /* Real strings of a sane length, before isComplete() reads them as filled
     in and before anything is enrolled or any hour claimed. "Too long" has to
     answer first, because isComplete() would refuse the same value as missing.
     The phone format answers only once nothing is missing. */
  const fieldProblem = checkBookingFields(body as Record<string, unknown>);
  if (fieldProblem === 'too-long') {
    return json({ error: 'אחד הפרטים בהזמנה ארוך מדי. קצרו אותו ונסו שוב.' }, { status: 400 });
  }
  /* Only a string is trimmed. An array or object would otherwise be turned
     into text here and slip past the type check in isComplete(). */
  if (body.subject === undefined || body.subject === null) body.subject = SUBJECT;
  else if (typeof body.subject === 'string') body.subject = body.subject.trim() || SUBJECT;

  /* Moved up from book(): an incomplete request has to be refused BEFORE
     enrolment, or a request nobody can honour would still leave an account
     and a student behind. */
  if (fieldProblem === 'incomplete' || !isComplete(body)) {
    return json({ error: 'חסרים כמה פרטים בהזמנה. בדקו את הטופס ונסו שוב.' }, { status: 400 });
  }
  if (fieldProblem === 'phone') {
    return json({ error: 'כתבו מספר טלפון ישראלי, למשל 0541234567' }, { status: 400 });
  }

  /* Reject at the public boundary, before an account lookup, calendar read,
     enrollment, or mail composition. Runtime JSON is not BookBody: arrays
     and nested recipient structures can otherwise stringify into a mailbox,
     while very long values reach Nodemailer's address parser. */
  if (!isValidEmailAddress(body.email)) {
    return json({ error: 'צריך כתובת מייל כדי לשלוח את הקישור לדף האישי' }, { status: 400 });
  }
  body.email = normalizeEmail(body.email);

  /* Per address and per family, before anything is looked up, held or sent. A
     tutor booking for a family is signed in and not the traffic this is for. */
  if (!locals.tutor && !allowBooking(getClientAddress(), body.email)) return tooManyRequests();

  /* Real times, the start before the end, checked before anything reads
     them: an unparseable time used to reach a server error inside the
     tutor choice, and an end before the start booked a nonsense lesson. */
  if (Date.parse(body.end) - Date.parse(body.start) !== body.durationMin * 60_000) {
    return json({ error: 'לא הצלחנו לקרוא את המועד שבחרתם. בחרו שעה מחדש.' }, { status: 400 });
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

  // Accept old single-lesson clients, and reject stale series requests as a whole.
  if (body.weeks !== undefined && body.weeks !== 1) {
    return json({ error: 'אפשר לקבוע שיעור אחד בכל הזמנה. רעננו את הדף ובחרו מועד.' }, { status: 400 });
  }
  if (!calendarWindowFits(Date.parse(body.start), Date.parse(body.end))) {
    return json({ error: 'אי אפשר לקבוע שיעור במועד הזה. בחרו שעה מהרשימה.' }, { status: 400 });
  }
  /* Only an hour the slot list could offer: not one that has passed, and
     not one past the window it shows. A direct request used to book any
     date, and with it a charge, emails and a lesson-preparation job. */
  if (!bookableTime(Date.parse(body.start), Date.parse(body.end))) {
    return json({ error: 'המועד הזה כבר לא פנוי להזמנה. רעננו את הדף ובחרו שעה מהרשימה.' }, { status: 400 });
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

const tooManyHolds = { status: 429, body: { error: 'כבר יש כמה שיעורים שמחכים לאישור במייל. אשרו אותם, ואז אפשר לקבוע עוד.' } };

/** 409 when no candidate is free. A returning family whose own tutor is
 *  busy, while another tutor is free, is told so and handed their tutor's
 *  id, so the page can reload that tutor's hours — never offered the other
 *  tutor (spec D3). The id reveals nothing the tutors' public page doesn't. */
const slotTaken = { status: 409, body: { error: 'השעה הזאת כבר לא פנויה. בחרו שעה אחרת.' } };
function noTutorFree(c: Candidates, a: Assignment): ConfirmationOutcome {
  return a.tutorBusy ? {
    status: 409,
    body: { code: 'TUTOR_BUSY', error: 'השעה הזאת כבר לא פנויה אצל המורה שלכם.', tutorId: c.familyTutorId },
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
  /** The receipts a held booking verified when it was held; set only on a confirmation. */
  heldFiles?: HeldFiles | null;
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
  const calendar = await calendarBusyAround(tutorsToAsk(candidates), body.start, body.end);
  let skippedFiles = 0;
  const result = inTransaction(() => {
    const student = findStudentInAccountByName(account.id, body.name);
    const intake = parseBookingIntake(body, student?.id ?? null);
    if (!intake.ok) return { error: intakeError(intake.errors) };
    /* A hold lives up to a day, a file's receipt too, and the receipt is
       checked when the family sends the booking, not when it confirms: the
       verified claims stay with the hold for its whole life, and the
       cleanup keeps the files they name (filesInLiveHolds). */
    const tokens = fileTokensFrom(body);
    const heldFiles = tokens.length ? verifyFileTokens(tokens) : null;
    skippedFiles = heldFiles?.skipped ?? 0;
    const payload = {
      ...withoutFileTokens(body), attribution: extra.attribution,
      heardFrom: extra.heardFrom, heardDetail: extra.heardFromDetail,
    };
    // A hold keeps the request for up to a day; a body full of extra fields is not one a family sends.
    if (JSON.stringify(payload).length > MAX_HELD_BODY_CHARS) {
      return { error: { status: 413, body: { error: 'ההזמנה גדולה מדי. קצרו את הפרטים ונסו שוב.' } } };
    }
    const claims = heldFiles ? { files: heldFiles.files, skipped: heldFiles.skipped } : null;
    const existing = handle().prepare(`
      SELECT id FROM pending_bookings WHERE account_id = ? AND body = ? AND held_files IS ? AND status = 'pending'
        AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `).get(account.id, JSON.stringify(payload), claims && JSON.stringify(claims)) as { id: number } | undefined;
    if (existing) return { id: existing.id };
    if (openHoldCount(account.id) >= MAX_OPEN_HOLDS_PER_ACCOUNT) return { error: tooManyHolds };
    const current = candidatesFor(body);
    const assigned = assignBooking(current, body.start, body.end, calendar, student?.id ?? null);
    if (!assigned.tutor) return { error: slotTaken };
    const id = holdBooking({ accountId: account.id, teacherId: assigned.tutor.id, body: payload, heldFiles: claims });
    handle().prepare('UPDATE pending_bookings SET validated_intake = ? WHERE id = ?').run(JSON.stringify(intake), id);
    const insert = handle().prepare('INSERT INTO booking_hold_slots (hold_id, student_id, start, "end") VALUES (?, ?, ?, ?)');
    insert.run(id, student?.id ?? null, body.start, body.end);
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
  return json({
    ok: true, awaitingConfirmation: true, emailed,
    ...(skippedFiles ? { filesNotice: skippedFilesNotice(skippedFiles) } : {}),
  });
}

// Requests for the same token share the first delivery attempt. The durable
// receipt also covers a restart after the reservation has committed.
const confirming = new Map<number, Promise<ConfirmationOutcome>>();

async function confirmHeld(token: string, cookies: Cookies): Promise<Response> {
  const id = verifyPendingToken(token);
  if (id === null) return json(expiredHold.body, { status: expiredHold.status });

  let pending = confirming.get(id);
  const joined = pending !== undefined;
  if (!pending) {
    const saved = confirmedOutcome(id);
    if (saved) {
      if (saved.outcome.status === 200) signInConfirmed(cookies, saved.accountId, true);
      return json(saved.outcome.body, { status: saved.outcome.status, headers: { 'X-Booking-Replayed': '1' } });
    }
    const held = pendingById(id);
    if (!held || (held.body.weeks !== undefined && held.body.weeks !== 1)) {
      return json(expiredHold.body, { status: expiredHold.status });
    }
    const { attribution, heardFrom, heardDetail, ...booking } = held.body as unknown as ConfirmedBookBody & {
      attribution?: Attribution | null; heardFrom?: string | null; heardDetail?: string | null;
    };
    pending = completeBooking(booking as ConfirmedBookBody, {
      cookies, sessionAccountId: held.accountId, byTutor: false,
      attribution: attribution ?? null,
      heardFrom: heardFrom ?? null,
      heardFromDetail: sanitizeHeardDetail(heardDetail, heardFrom ?? null),
      hold: { id, teacherId: held.teacherId }, intake: held.intake ?? undefined, heldFiles: heldFilesOf(held.heldFiles),
    }).then(async response => ({ status: response.status, body: await response.json() }))
      .finally(() => confirming.delete(id));
    confirming.set(id, pending);
  }

  const outcome = await pending;
  const saved = confirmedOutcome(id);
  if (outcome.status === 200 && saved) signInConfirmed(cookies, saved.accountId, true);
  return json(outcome.body, { status: outcome.status, headers: joined ? { 'X-Booking-Replayed': '1' } : undefined });
}

/** `fromInbox`: the request carried a token that was only ever emailed to the
 *  account. A booking that made the account is signed in without that proof. */
function signInConfirmed(cookies: Cookies, accountId: number, fromInbox: boolean) {
  if (fromInbox) proveAccountInbox(accountId);
  setFamilySession(cookies, { kind: 'account', id: accountId }, { persistent: false });
}

const expiredHold = { status: 410, body: { error: 'קישור האישור כבר לא תקף. אם כבר אישרתם, השיעור מופיע בדף האישי. אם לא, בחרו מועד מחדש.' } };

function parseBookingIntake(body: ConfirmedBookBody, studentId: number | null) {
  const existing = studentId === null ? null : getLearnerIntake(studentId);
  return parseIntakeForm(body.intake === undefined ? body : body.intake, { grade: body.level, existing });
}

type ValidIntake = Extract<ReturnType<typeof parseBookingIntake>, { ok: true }>;

function intakeError(errors: Record<string, string | undefined>) {
  return { status: 400, body: { error: 'בדקו את הפרטים בשאלון ההכנה לשיעור', intakeErrors: errors } };
}

class BookingRejected extends Error {
  readonly outcome: ConfirmationOutcome;
  constructor(outcome: ConfirmationOutcome) {
    super('Booking rejected');
    this.outcome = outcome;
  }
}

async function completeBooking(body: ConfirmedBookBody, ctx: CompleteCtx): Promise<Response> {
  const { hold, cookies, attribution, heardFrom, heardFromDetail } = ctx;
  const initialTarget = bookingTarget(body);
  let candidates: Candidates;
  try { candidates = candidatesFor(body, ctx, initialTarget); } catch (err) {
    if (err instanceof BookingRejected) return json(err.outcome.body, { status: err.outcome.status });
    throw err;
  }
  const calendar = await calendarBusyAround(tutorsToAsk(candidates), body.start, body.end);
  const account = findAccountByEmail(body.email);
  if (!hold && account && account.id !== ctx.sessionAccountId && !ctx.byTutor) {
    return holdForConfirmation(body, account, ctx);
  }
  if (hold && account?.id !== ctx.sessionAccountId) return json(expiredHold.body, { status: expiredHold.status });

  const portalWrites: (() => void)[] = [];
  let prepared: ReturnType<typeof prepareDelivery>;
  let reservation: Reservation;
  let repeatBooking: boolean;
  let submittedQuizIntake: boolean;
  let files: ClaimResult;
  try {
    ({ prepared, reservation, repeatBooking, submittedQuizIntake, files } = inTransaction(() => {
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
      const assigned = assignBooking(currentCandidates, body.start, body.end, calendar, student?.id ?? null, ctx.byTutor);
      const tutor = assigned.tutor;
      if (!tutor) {
        throw new BookingRejected(noTutorFree(currentCandidates, assigned));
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
      const repeatBooking = !!handle().prepare(`
        SELECT 1 FROM bookings_v2 WHERE student_id = ? AND status = 'confirmed' LIMIT 1
      `).get(enrolled.student.id);
      const { start, end } = body;
      const id = reserveBooking({ ...common, start, end, studentId: enrolled.student.id, enrollmentId: enrolled.enrollment?.id });
      if (id === null) throw new BookingRejected(slotTaken);
      const occurrence = { id, start, end };
      const booking = { enrolled, tutor, occurrence };
      const files = writeBookingDetails(body, enrolled, occurrence, intake, bookingSource, ctx);
      const delivery = prepareDelivery(body, booking, hold ? null : ctx.sessionAccountId, files.claimed);
      if (hold) {
        saveConfirmationOutcome(hold.id, {
          status: 200,
          body: {
            ...delivery.fallback, repeatBooking,
            ...(files.skipped ? { filesNotice: skippedFilesNotice(files.skipped) } : {}),
            ...questionnaireHandoff(booking, ctx.sessionAccountId),
          },
        });
      }
      return { prepared: delivery, reservation: booking, repeatBooking, files,
        submittedQuizIntake: intake.clear.length > 0 || Object.keys(intake.value).some(field => field !== 'grade') };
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

  // Family-reported context for the learning memory, after the reservation committed.
  if (reservation.enrolled) rememberIntake(reservation.enrolled.student.id);
  if (submittedQuizIntake && reservation.enrolled && reservation.occurrence.id !== null) {
    try { openBookingQuiz(reservation.occurrence.id, reservation.enrolled.account.id); }
    catch { console.error('[quiz] could not start questionnaire selection after intake'); }
  }

  for (const write of portalWrites) {
    try {
      write();
    } catch (err) {
      flagBookingFailure({ name: body.name, start: body.start }, `portal page not written: ${(err as Error).message}`, reservation.tutor.id);
    }
  }

  const ids = reservation.occurrence.id === null ? [] : [reservation.occurrence.id];
  const response = await withBookingSideEffects(ids, prepared.deliver).catch(err => {
    console.error('[book] delivery failed:', err);
    return prepared.fallback;
  });
  // The files are already claimed and linked; moving them into the student's
  // Drive folder happens off the response path, and a failure is retried by the sync.
  if (files.claimed.length) void settleClaimedFiles(undefined, { keepGone: true }).catch(() => {});
  const responseBody = {
    ...response,
    repeatBooking,
    ...(files.skipped ? { filesNotice: skippedFilesNotice(files.skipped) } : {}),
    accountCreated: reservation.enrolled?.accountCreated === true,
    ...questionnaireHandoff(reservation, ctx.sessionAccountId),
    // A family's first order: the confirmation screen asks how they heard of us.
    ...(reservation.enrolled?.accountCreated && !ctx.byTutor && !heardFrom ? { askSource: true } : {}),
  };
  if (hold) {
    saveConfirmationOutcome(hold.id, { status: 200, body: responseBody });
  } else if (reservation.enrolled?.accountCreated) {
    signInConfirmed(cookies, reservation.enrolled.account.id, false);
  }
  return json(responseBody);
}

function writeBookingDetails(
  body: ConfirmedBookBody, enrolled: EnrollResult, occurrence: Occurrence,
  intake: Extract<ReturnType<typeof parseBookingIntake>, { ok: true }>, source: string, ctx: CompleteCtx,
): ClaimResult {
  const { account, student } = enrolled;
  /* A confirmation claims what the hold verified; any other booking checks
     its receipts now. booking_files is the one record of the files: their
     links are never written into the family's own material links, so
     clearing or replacing those cannot lose a tutor's link to a file. */
  const verified = ctx.heldFiles ?? verifyFileTokens(fileTokensFrom(body));
  const files = occurrence.id === null
    ? { claimed: [], skipped: verified.skipped + verified.files.length } satisfies ClaimResult
    : claimVerifiedFiles(verified, { studentId: student.id, bookingId: occurrence.id });
  saveLearnerIntake(student.id, intake.value, intake.clear);
  const plan = planFor(body.durationMin)!;
  const kind = kindFor(body.durationMin)!;
  const request = resolveRequest(body);
  const { id: bookingId, start } = occurrence;
  if (bookingId === null) return files;
  snapshotIntakeForBooking(bookingId, student.id);
  try {
    addPayment({
      accountId: account.id, studentId: student.id, bookingId,
      date: lessonDateInIsrael(start), kind, amountAgorot: agorot(plan.shekels), status: 'owed',
    });
  } catch (err) {
    // A live charge already recorded for this occurrence is sufficient.
    const liveCharge = handle().prepare("SELECT 1 FROM payments WHERE booking_id = ? AND status != 'void'").get(bookingId);
    if (!liveCharge) throw err;
  }
  if (request) {
    try {
      addLessonRequest({ bookingId, studentId: student.id, source: 'parent', text: request });
    } catch (err) {
      console.error('[book] addLessonRequest failed:', err);
    }
  }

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
  return files;
}
