import {readHomeworkApproval} from '$server/native-learning/homework-approval.ts';
import {approveCoveragePractice} from '$server/native-learning/coverage-practice.ts';
/**
 * Filing (or correcting) one lesson's report. Tutor-only.
 *
 * Returns the refreshed plan view alongside the report, so the page that
 * posted it can show what the report moved without a second request — and
 * so nothing on screen is ever a guess about what was written.
 *
 * The same confirmation can carry `delivery.materialIds`: the lesson's
 * student-audience materials to release (native-learning/delivery.ts). The
 * selection is checked before anything is saved; delivery itself runs after
 * the report is committed and its failure never undoes the report. A body of
 * `{ bookingId, retryDelivery: true, revision }` re-runs the recorded delivery only —
 * no re-filing, so no stale-form conflict, and idempotent.
 */
import { json } from '$server/runtime-responses.ts';
import { currentTutor, apiAuthDenied } from '$server/auth.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import { getStudentById, enrollmentsForStudent } from '$server/entities.ts';
import { readJson } from '$server/http.ts';
import { STATUSES, type SkillStatus } from '$lib/plan-status.ts';
import { nativeReportBundle, nativeReportSource } from '$server/reports/native-source.ts';
import { coverageInput, ReportConflict } from '$server/reports/coverage.ts';
import { canOpenEnrollmentPlan, fileReport, reportForBooking, reportMatchesBooking, bookingForReport, planForReport } from '$server/reports/store.ts';
import { planData, nodeInPlan, lastLessonAt } from '$server/plans/store.ts';
import { buildTree } from '$server/plans/view.ts';
import { emailFamilyAfterReport } from '$server/notices.ts';
import { checkDeliverySelection, deliverLesson, lessonDelivery, publicDelivery, recordDeliveryIntent,
  assertDeliveryCurrent, DeliverySelectionError, PracticeCoverageError } from '$server/native-learning/delivery.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const NOT_FOUND = { error: 'לא נמצא' };
const MAX_NOTE = 2000;
/** How long the request waits for delivery before answering 'pending' (it carries on server-side). */
const DELIVERY_WAIT_MS = 20_000;

/** Resolves with the promise's value, or undefined after `ms` — never rejects. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
    promise.then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(undefined); });
  });
}

async function runDelivery(bookingId: number, revision?:string) {
  const run = deliverLesson(bookingId, {}, revision);
  return publicDelivery((await within(run, DELIVERY_WAIT_MS)) ?? lessonDelivery(bookingId));
}

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;

  const parsed = await readJson(event.request);
  if (parsed instanceof Response) return parsed;
  const body = parsed as Record<string, unknown>;

  const tutor = currentTutor(event.locals.tutor!);
  if (!tutor) return json({ error: 'unauthorized' }, { status: 401 });
  const teacherId = teacherFilter(tutor);
  const booking = bookingForReport(Number(body.bookingId), teacherId);
  if (!booking) return json(NOT_FOUND, { status: 404 });
  if (booking.status !== 'confirmed') return json({ error: 'השיעור בוטל' }, { status: 400 });
  // booking.end keeps the client's original offset (e.g. +03:00), not
  // normalized to UTC — comparing it against toISOString()'s always-Z
  // string with `>` is a lexicographic compare of two different formats,
  // not a comparison of instants. new Date(...).getTime() parses both
  // correctly regardless of which offset each carries.
  if (new Date(booking.end).getTime() > Date.now()) {
    return json({ error: 'אפשר לדווח על השיעור רק אחרי שהוא נגמר' }, { status: 400 });
  }

  if(body.approvePractice && typeof body.approvePractice==='object'){
    const approval = body.approvePractice as {releaseId?:unknown;token?:unknown;homeworkToken?:unknown;revision?:unknown};
    const {releaseId, token, homeworkToken, revision} = approval;
    if (typeof releaseId !== 'string' || typeof token !== 'string' || typeof homeworkToken !== 'string' || typeof revision !== 'string') {
      return json({error: 'רעננו את הדף לפני שמאשרים את התרגול.'}, {status: 400});
    }
    try{
      const approved=await approveCoveragePractice(releaseId, token, () => {
        if (!currentTutor(tutor) || !bookingForReport(booking.id, teacherId)) throw new ReportConflict();
        assertDeliveryCurrent(booking.id, releaseId, revision);
      }, undefined, homeworkToken);
      return json(approved ? {delivery: await runDelivery(booking.id)} : {reviewRequired: true});
    }catch{return json({error:'התרגול או הכיסוי השתנו. רעננו את הדף ובדקו שוב.'},{status:409});}
  }
  if (body.retryDelivery === true) {
    const report = reportForBooking(booking.id);
    if (!report) return json({ error: 'עוד לא נשלח דיווח על השיעור הזה' }, { status: 409 });
    if (!reportMatchesBooking(report, booking)) return json(NOT_FOUND, { status: 404 });
    if (!lessonDelivery(booking.id)) return json(NOT_FOUND, { status: 404 });
    try {
      if (typeof body.revision !== 'string') throw new ReportConflict();
      const delivery = await runDelivery(booking.id, body.revision);
      if (!currentTutor(tutor)) return json({ error: 'unauthorized' }, { status: 401 });
      const currentBooking = bookingForReport(booking.id, teacherId);
      if (!currentBooking || !reportMatchesBooking(report, currentBooking)) return json(NOT_FOUND, { status: 404 });
      return json({ delivery });
    } catch (err) {
      if (err instanceof ReportConflict) return json({ error: 'בחירת החומרים השתנתה. רעננו את הדיווח לפני ניסיון חוזר.' }, { status: 409 });
      throw err;
    }
  }

  const note = body.note == null ? null : String(body.note);
  if (note !== null && note.length > MAX_NOTE) return json({ error: 'ההערה ארוכה מדי' }, { status: 400 });

  const plan = planForReport(booking, teacherId);

  const raw = Array.isArray(body.entries) ? body.entries : [];
  const coveredSkillIds = body.coveredSkillIds;
  if (coveredSkillIds !== undefined &&
      (!Array.isArray(coveredSkillIds) || !coveredSkillIds.every(id => Number.isSafeInteger(id) && id > 0))) {
    return json({ error: 'רשימת היכולות שנלמדו אינה תקינה' }, { status: 400 });
  }
  // Legacy bookings can have no enrollment. Free-text reports still work.
  if ((raw.length > 0 || (coveredSkillIds?.length ?? 0) > 0) && !plan) {
    return json({ error: 'לשיעור הזה אין תכנית למידה, אז אפשר לדווח רק הערה' }, { status: 400 });
  }

  const entries: { nodeId: number; status: SkillStatus }[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return json({ error: 'רשומה לא תקינה' }, { status: 400 });
    const { nodeId, status } = item as Record<string, unknown>;
    const id = Number(nodeId);
    if (!Number.isInteger(id)) return json({ error: 'רשומה לא תקינה' }, { status: 400 });
    if (!STATUSES.includes(String(status) as SkillStatus)) {
      return json({ error: 'צריך לבחור מצב לכל יכולת שסומנה' }, { status: 400 });
    }
    // The node must belong to THIS lesson's plan: a report speaks for one
    // student, and an id from elsewhere is not a typo worth guessing about.
    // plan is non-null here (checked above whenever raw is non-empty).
    if (!plan || !nodeInPlan(plan.id, id)) return json(NOT_FOUND, { status: 404 });
    entries.push({ nodeId: id, status: String(status) as SkillStatus });
  }

  for (const id of coveredSkillIds ?? []) {
    const node = plan && nodeInPlan(plan.id, id);
    if (!node) return json(NOT_FOUND, { status: 404 });
    if (node.kind !== 'skill') return json({ error: 'אפשר לסמן רק יכולת מהתכנית' }, { status: 400 });
  }

  // Only this lesson's student-audience materials, refused as a whole before anything is saved.
  const deliveryBinding = (body.delivery as { binding?: unknown } | null)?.binding;
  const deliveryIds = body.delivery === undefined ? undefined
    : (body.delivery && typeof body.delivery === 'object' ? (body.delivery as Record<string, unknown>).materialIds ?? null : null);
  if (deliveryIds !== undefined) {
    if (typeof deliveryBinding !== 'string' || !deliveryBinding) {
      return json({ error: 'רעננו את הדיווח לפני שבוחרים חומרים למסירה' }, { status: 400 });
    }
    try { checkDeliverySelection(booking, deliveryIds); }
    catch { return json({ error: 'בחירת החומרים למסירה אינה תקינה' }, { status: 400 }); }
  }

  try {
    const selection = body.coverage === undefined ? null : coverageInput(body.coverage);
    const verifiedNative = selection?.source === 'native' && selection.selection === 'current' &&
      selection.confirmed === true && typeof selection.token === 'string' && /^[a-f0-9]{64}$/.test(selection.token)
      ? await nativeReportSource(booking) : undefined;
    const selected=deliveryIds===undefined?[]:checkDeliverySelection(booking,deliveryIds);
    const homeworkId = selected.some(material => material.kind === 'homework') ? nativeReportBundle(booking)?.homeworkId : undefined;
    const homeworkApproval = homeworkId ? await readHomeworkApproval(homeworkId) : undefined;
    if (homeworkApproval && (body.delivery as {homeworkToken?:unknown})?.homeworkToken !== homeworkApproval.token) throw new ReportConflict();
    if(!currentTutor(tutor))return json({error:'unauthorized'},{status:401});
    fileReport({ bookingId: booking.id, teacherId, note, entries, coveredSkillIds, expectedFiling: body.expectedFiling,
      coverage: body.coverage, verifiedNative,
      recordDelivery: deliveryIds === undefined ? undefined : reportId => {
        recordDeliveryIntent({ bookingId: booking.id, reportId, materialIds: deliveryIds, binding: deliveryBinding,homeworkApproval,diagnosticObjectiveIds:(body.delivery as {diagnosticObjectiveIds?:unknown})?.diagnosticObjectiveIds });
      } });
  } catch (err) {
    if (err instanceof PracticeCoverageError) return json({ error: 'לפני המסירה, סמנו נושא שנלמד או בחרו תרגול אבחוני.', code: 'practice_coverage' }, { status: 400 });
    if (err instanceof DeliverySelectionError) return json({ error: 'בחירת החומרים למסירה אינה תקינה' }, { status: 400 });
    if (err instanceof ReportConflict) {
      return json({ error: 'הדיווח או גרסת המצגת השתנו או אינם זמינים. העתיקו את השינויים ורעננו את הדף.' }, { status: 409 });
    }
    console.error('[reports] file failed:', (err as Error).message);
    return json({ error: 'לא הצלחנו לשמור את הדיווח. העתיקו את השינויים ורעננו את הדף.' }, { status: 400 });
  }

  /* The report is committed. Delivery runs after it and cannot undo it:
     a failure is recorded on the intent and shown with a retry. */
  let delivery: ReturnType<typeof publicDelivery> = publicDelivery(lessonDelivery(booking.id));
  if (deliveryIds !== undefined && delivery) {
    delivery = await runDelivery(booking.id);
  }

  emailFamilyAfterReport(booking.id).catch(err=>console.error('[reports] family email failed:',(err as Error).message));

  // Drive verification and delivery may outlast the tutor's assignment.
  if (!currentTutor(tutor)) return json({ error: 'unauthorized' }, { status: 401 });
  const currentBooking = bookingForReport(booking.id, teacherId);
  if (!currentBooking) return json(NOT_FOUND, { status: 404 });
  const report = reportForBooking(currentBooking.id);
  if (!report || report.student_id !== currentBooking.student_id) return json(NOT_FOUND, { status: 404 });
  if (report.enrollment_id !== currentBooking.enrollment_id) {
    return json({ report, delivery, canOpenEnrollmentPlan: false, planTarget: null, plan: null, tree: [], events: [] });
  }
  const currentPlan = planForReport(currentBooking, teacherId);
  const student = getStudentById(currentBooking.student_id);
  if (!student) return json(NOT_FOUND, { status: 404 });
  const directPlan = canOpenEnrollmentPlan(currentBooking, teacherId);
  const enrollment = directPlan ? enrollmentsForStudent(student.id).find(e => e.id === currentBooking.enrollment_id) : null;
  const planTarget = enrollment ? { code: student.code, subject: enrollment.subject } : null;
  if (!currentPlan) return json({ canOpenEnrollmentPlan: directPlan, planTarget, report, delivery, plan: null, tree: [], events: [] });

  const fresh = planData(currentPlan.id);
  return json({
    report,
    delivery,
    canOpenEnrollmentPlan: directPlan, planTarget,
    plan: fresh.plan,
    tree: buildTree(fresh.nodes, fresh.prereqs, fresh.events, lastLessonAt(currentBooking.student_id, undefined, teacherId)),
    events: fresh.events,
  });
};
