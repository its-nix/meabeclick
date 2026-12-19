import {readHomeworkApproval} from '$server/native-learning/homework-approval.ts';
import {coveragePractice,practiceActivityPath} from '$server/native-learning/coverage-practice.ts';
import {getBookingDiagnosticEvidence} from '$server/booking-questionnaire.ts';
/**
 * One lesson's report form. Tutor-only.
 *
 * Everything the form offers is decided here: which lesson, whose plan, and
 * which skills to put in front of her first — the ones the plan already
 * flags as recommended or in progress, because those are what a lesson
 * usually covers.
 *
 * A new report on a native lesson opens prepopulated: the authored
 * objectives default to covered and each one's plan skill (objectiveSkillMap)
 * is ticked, so the tutor only toggles exceptions. Assessments are never
 * prefilled. The lesson's student-audience materials are listed for delivery
 * (native-learning/delivery.ts), with no Drive ids in the page.
 */
import { error } from '$server/runtime-responses.ts';
import { currentTutor, requireAuth } from '$server/auth.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import { nativeReportBundle, nativeReportSource } from '$server/reports/native-source.ts';
import { canOpenEnrollmentPlan, bookingForReport, reportForBooking, reportMatchesBooking, coverageHistory, lastReportFiling, planForReport, coveredSkillsForReport } from '$server/reports/store.ts';
import { planData, lastLessonAt } from '$server/plans/store.ts';
import { evidenceForSkill } from '$server/plans/evidence.ts';
import { suggestStatus } from '$server/plans/suggest.ts';
import { buildTree, type TopicView } from '$server/plans/view.ts';
import { parseFoundationRef, templateById, templatesForSubject } from '$server/plans/templates.ts';
import { planObjectiveSkills, prepopulatedSkillIds } from '$server/reports/prepopulate.ts';
import { deliverableMaterials, lessonDelivery, publicDelivery, studentDeliveryEnabled } from '$server/native-learning/delivery.ts';
import { getStudentById, enrollmentsForStudent } from '$server/entities.ts';
import type { SkillStatus } from '$lib/plan-status.ts';
import type { ReportQuiz } from '$lib/report-frontend.ts';

const IN_PROGRESS = ['needs_review', 'guided', 'with_help', 'started'];

function quizForReport(bookingId: number, studentId: number): ReportQuiz | undefined {
  const diagnostic = getBookingDiagnosticEvidence(bookingId, studentId, true);
  if (!diagnostic?.answeredBy) return undefined;
  const {answeredBy, provenance, revoked, unavailable, answers, prompts, outcome, signals, note} = diagnostic;
  const refs = new Set([...Object.keys(signals ?? {}), ...(outcome?.lessonFocus ?? [])]);
  const skillTitles = Object.fromEntries([...refs].flatMap(ref => {
    const parsed = parseFoundationRef(ref);
    if (!parsed) return [];
    const skill = templateById(parsed.templateId)?.topics.flatMap(topic => topic.branches.flatMap(branch => branch.skills))
      .find(candidate => candidate.key === parsed.skillKey);
    return skill ? [[ref, skill.title]] : [];
  }));
  return {answeredBy, provenance, revoked, unavailable, answers, prompts, outcome, signals, note, skillTitles};
}

export async function load(event: Parameters<typeof requireAuth>[0]) {
  const tutor = requireAuth(event);
  const teacherId = teacherFilter(tutor);

  const initial = bookingForReport(Number(event.params.booking), teacherId);
  if (!initial) error(404, 'לא נמצא');
  const initialBundle = nativeReportBundle(initial);
  const verified = initialBundle ? await nativeReportSource(initial).catch(() => null) : null;
  if (!currentTutor(tutor)) error(401, 'unauthorized');
  const booking = bookingForReport(initial.id, teacherId);
  if (!booking) error(404, 'לא נמצא');

  if (booking.student_id !== initial.student_id || booking.enrollment_id !== initial.enrollment_id) error(409, 'השיעור השתנה');
  const student = getStudentById(booking.student_id);
  if (!student) error(404, 'לא נמצא');

  const enrollment = enrollmentsForStudent(student.id).find(e => e.id === booking.enrollment_id) ?? null;

  // /api/reports already refuses a cancelled or not-yet-ended booking (400
  // in both cases) — the loader only checked that the booking exists, so a
  // lesson cancelled after the prompt email went out (or, rarer, a stale
  // link opened before the lesson ends) still rendered a full, fillable
  // form that was always going to be refused on submit. Checking here means
  // she is told BEFORE typing anything, not after.
  // booking.end keeps the client's original offset, not normalized to UTC —
  // same reasoning as /api/reports's own check, and new Date(...).getTime()
  // parses either offset correctly, unlike a string compare.
  if (booking.status !== 'confirmed') {
    return {
      reportable: false as const,
      reason: 'השיעור הזה בוטל, ואי אפשר לדווח עליו.',
      booking: { id: booking.id, start: booking.start, end: booking.end },
      student: { code: student.code, name: student.name },
      subject: enrollment?.subject ?? null,
    };
  }
  if (new Date(booking.end).getTime() > Date.now()) {
    return {
      reportable: false as const,
      upcoming: true,
      reason: 'השיעור הזה עוד לא הסתיים. אפשר לדווח עליו אחרי שהוא נגמר.',
      booking: { id: booking.id, start: booking.start, end: booking.end },
      student: { code: student.code, name: student.name },
      subject: enrollment?.subject ?? null,
      quiz: quizForReport(booking.id, student.id),
    };
  }

  const plan = planForReport(booking, teacherId);
  const report = reportForBooking(booking.id);
  if (report && !reportMatchesBooking(report, booking)) error(404, 'לא נמצא');

  let tree: TopicView[] = [];
  // What THIS report actually recorded, for the correction view — resolved
  // to titles here (server-side, where the node list already lives) rather
  // than left to the page to cross-reference ids against the tree. Fix
  // round 1, item 2: the events carrying this report's id are the source
  // of truth for "what was filed", not something re-derived from the
  // current tree, which may have moved on since.
  let filedEntries: { title: string; status: SkillStatus }[] = [];
  if (plan) {
    const { nodes, prereqs, events } = planData(plan.id);
    tree = buildTree(nodes, prereqs, events, lastLessonAt(student.id, undefined, teacherId));
    if (report) {
      const titleById = new Map(nodes.map(n => [n.id, n.title]));
      filedEntries = events
        .filter(e => e.type === 'status' && e.report_id === report.id && e.node_id !== null)
        .map(e => ({ title: titleById.get(e.node_id!) ?? '', status: e.status as SkillStatus }));
    }
  }

  const bundle = nativeReportBundle(booking);
  const hasNativeBundle = !!bundle;
  const current = verified && verified.binding === bundle?.binding ? verified : null;
  const objectiveSkills = bundle && plan ? planObjectiveSkills(plan.id, bundle.objectives) : {};
  // A correction shows what was filed; a new report starts from the plan's objectives.
  const coveredSkillIds = report
    ? (plan ? coveredSkillsForReport(plan.id, report.id).map(e => e.node_id) : [])
    : current ? prepopulatedSkillIds(objectiveSkills) : [];
  const covered = new Set(coveredSkillIds);
  const offerFirst = (s: { id: number; recommended: boolean; status: SkillStatus }) =>
    covered.has(s.id) || s.recommended || IN_PROGRESS.includes(s.status);

  /* A DRAFT beside each skill, computed from the practice the system
     already recorded (spec §6 step 5). It is offered, never applied: the
     page must not preselect it, because a tutor confirming the system's
     opinion instead of recording her own is the inference this whole task
     exists to remove.

     Null for almost every skill today — the engine is silent below its
     thresholds and most skills have no linked practice at all — and the
     page renders nothing in that case rather than an empty chip. */
  const skills = tree.flatMap(t => t.branches.flatMap(b =>
    b.skills.map(s => ({
      ...s, topic: t.title, branch: b.title,
      draft: suggestStatus(evidenceForSkill(student.id, s.id)),
    }))))
    .filter(s => s.visibility !== 'hidden' || covered.has(s.id));

  const expectedFiling = report ? lastReportFiling(report.id) : 0;
  const filings = report ? coverageHistory(report.id) : [];
  const savedCoverage = filings.at(-1)?.coverage;
  const savedObjectiveSkills = plan && savedCoverage?.source === 'native'
    ? savedCoverage.objectiveSkills ?? {}
    : {};
  const history = filings.map(({ id, at, coverage }) => ({
    id, at, coverage: coverage.source === 'native'
      ? { source: coverage.source, topics: coverage.topics, bundle: { token: coverage.bundle.token, slides: coverage.bundle.slides } }
      : coverage,
  }));

  const intent=lessonDelivery(booking.id);
  const practice=intent?coveragePractice(intent.releaseId):null;
  const practiceDocApproval=practice?.state==='review'&&practice.candidate?await readHomeworkApproval(practice.candidate.receipt.homework.id).catch(()=>null):null;
  const homeworkApproval=bundle?await readHomeworkApproval(bundle.homeworkId).catch(()=>null):null;
  if (!currentTutor(tutor)) error(401, 'unauthorized');
  if (!bookingForReport(booking.id, teacherId)) error(404, 'לא נמצא');
  return {
    reportable: true as const,
    booking: { id: booking.id, start: booking.start, end: booking.end },
    quiz: quizForReport(booking.id, student.id),
    student: { code: student.code, name: student.name },
    subject: enrollment?.subject ?? null,
    planId: plan?.id ?? null,
    canOpenEnrollmentPlan: canOpenEnrollmentPlan(booking, teacherId),
    report,
    expectedFiling,
    coverageHistory: history,
    requiresCoverage: !!history.length || (!report && hasNativeBundle),
    nativeUnavailable: hasNativeBundle && !current,
    nativeSource: current ? {
      token: current.token, slides: current.slides, objectives: current.objectives,
      url: `https://docs.google.com/presentation/d/${current.slidesId}/edit`,
    } : null,
    filedEntries,
    coveredSkillIds,
    objectiveSkills,
    savedObjectiveSkills,
    legacySkillChecklist: !!plan && savedCoverage?.source === 'native' && !savedCoverage.objectiveSkills && coveredSkillIds.length > 0,
    // The verified current deck is the default source of a new native report.
    defaultMode: !report && current ? 'current' as const : '' as const,
    delivery: bundle ? {
      binding: bundle.binding,
      coveredObjectiveIds: savedCoverage?.source === 'native'
        ? savedCoverage.topics.flatMap(topic => topic.covered && topic.objectiveId ? [topic.objectiveId] : []).sort()
        : [],
      diagnosticObjectiveIds: intent?.materials[0]?.diagnosticObjectiveIds ?? [],
      homeworkApproval:homeworkApproval?{token:homeworkApproval.token,revision:homeworkApproval.revision,url:`https://docs.google.com/document/d/${bundle.homeworkId}/edit`}:null,
      practiceReview:practice?.state==='review'&&practice.candidate&&practiceDocApproval?{homeworkToken:practiceDocApproval.token,homeworkEditedAfterReview:practiceDocApproval.token!==practice.candidate.homeworkApproval.token,reviewError:practice.candidate.docReviews?.at(-1)?.error??null,reviewFindings:practice.candidate.docReviews?.at(-1)?.review?.findings??[],releaseId:intent!.releaseId,token:practice.candidate.token,homeworkUrl:practice.candidate.receipt.homework.url,slidesUrl:practice.candidate.receipt.slides.url,
        gameUrl:practice.candidate.bundle.games[0]?practiceActivityPath(booking.id,intent!.releaseId,practice.candidate.version)+'?view=game&game='+encodeURIComponent(practice.candidate.bundle.games[0].id):null,
        objectives:bundle.objectives.filter(o=>practice.candidate!.bundle.homework.some(t=>t.objectiveId===o.id)||practice.candidate!.bundle.games.some(g=>g.rounds.some(t=>t.objectiveId===o.id)))}:null,
      enabled: studentDeliveryEnabled(),
      materials: deliverableMaterials(booking),
      intent: publicDelivery(lessonDelivery(booking.id)),
    } : null,
    // Offered first, then everything else behind the search line.
    suggested: skills.filter(offerFirst),
    rest: skills.filter(s => !offerFirst(s)),
    templates: !plan && enrollment
      ? templatesForSubject(enrollment.subject).map(t => ({ id: t.id, track: t.track }))
      : [],
  };
}
