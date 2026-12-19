/**
 * Port of pages/app/dashboard.html. Requires a tutor session (spec §6) —
 * this is the page the characterization suite's one previously-failing test
 * targets: an unauthenticated GET here must 302 to /login. requireAuth
 * (src/lib/server/auth.ts) does exactly that for page routes.
 *
 * The old page carried its own client-side lock screen (a PASSWORD constant
 * literally readable in page source, gated further by sessionStorage) as a
 * fallback for opening the file directly with no server. That fallback no
 * longer applies — reaching this route at all now means the request already
 * passed the real server-side session check, so the lock screen is dropped
 * entirely rather than ported as dead code.
 */
import { requireAuth } from '$server/auth.ts';
import { scopedRoster, teacherFilter } from '$server/tutor-scope.ts';
import { enrollmentsForStudent, listTeachers } from '$server/entities.ts';
import { tutorCardView } from '$server/tutor-settings.ts';
import { webClientFromEnv } from '$server/google-meet-setup.ts';
import { deliveriesAwaitingRetry } from './native-learning/delivery.ts';
import { lessonsAwaitingReport } from '$server/reports/store.ts';
import { planForEnrollment, planData, lastLessonAt } from '$server/plans/store.ts';
import { buildTree } from '$server/plans/view.ts';
import { error, type RequestEvent } from '$server/runtime-responses.ts';
import { engineAlert } from '$server/lesson/engine-health.ts';
import {centralLearningSync} from '$server/central-drive/sync.ts';
import {nativeWorkspace} from '$server/learning-archive.ts';
import {listNativeLessonJobs} from '$server/native-learning/jobs.ts';
import {describeNativePreparation} from '$server/native-learning/worker.ts';
import {actionableGoal} from '$server/native-learning/preparation-brief.ts';
import {tutorNativeResults} from '$server/native-learning/tutor-results.ts';
import {nativePreparationCanRetry,nativePreparationOpen} from '$server/native-learning/context.ts';
import type {NativeAuthoringDiagnostics} from '../native-authoring-diagnostics.ts';

const BRIEF_NEXT_STEP=describeNativePreparation('needs-preparation','missing_brief').nextStep;
const GOAL_NEXT_STEP='בכרטיס השיעור הזינו מטרת שיעור ממוקדת ותארו מה התלמיד/ה כבר יודע/ת. אם הידע הקודם לא נבדק, ציינו זאת.';
const MANUAL_PREPARATION_NEXT_STEP='בדקו את פרטי ההזמנה והכינו את השיעור ידנית לפי הצורך.';

function preparationErrorMessage(code:string|null):string|null{
 if(!code)return null;
 if(code==='disconnected')return 'הכנת השיעור נעצרה כי אין חיבור שמור ל-Google.';
 if(code==='authorization')return 'הכנת השיעור נעצרה כי Google דחה את ההרשאה השמורה. צריך לחבר מחדש את Google.';
 if(code==='api_setup')return 'הכנת השיעור נעצרה כי ממשקי Google הנדרשים עדיין לא הופעלו.';
 if(code==='bad-output')return 'השיעור שנוצר לא עבר את הבדיקות האוטומטיות.';
 if(code==='native_review_blocked')return 'ההכנה לא עמדה בדרישות הבדיקה האוטומטית.';
 if(code==='engine-quota')return 'נגמרה המכסה של מנוע היצירה. הטיוטה נשארה פרטית.';
 if(code==='native_review_input')return 'השיעור שנוצר נעצר בבדיקה אוטומטית ולא הגיע לבודק. הטיוטה נשארה פרטית.';
 if(code.startsWith('native_player_')||code==='native_text_overflow')return 'בדיקת התצוגה לא עברה. הטיוטה נשמרה לבדיקה ונשארה פרטית.';
 if(code.startsWith('native_review_'))return 'הבדיקה העצמאית ביקשה תיקונים או לא הושלמה. הטיוטה נשארה פרטית.';
 if(code==='engine-auth'||code==='engine-missing')return 'מנוע היצירה לא מחובר או לא זמין. בדקו את החיבור בשרת.';
 return 'ההכנה לא הושלמה.';
}

/** One guarded loader for the overview and the tutor's student detail page. */
export async function loadTutorWorkspace(event: RequestEvent, selectedStudentCode: string | null = null) {
  const tutor = requireAuth(event);
  const teacherId = teacherFilter(tutor);
  const owner = tutor.role === 'owner';
  const nativeAuthoringEnabled = process.env.NATIVE_LESSON_AUTHORING_ENABLED === 'true';
  event.setHeaders({ 'Cache-Control': 'private, no-store' });
  // The learning-plan link lives on this roster row (task 7), and the design
  // spec calls this panel "already server-backed, unlike the student cards" —
  // it was not, until now: `realStudents` used to start empty and fill in
  // only from onMount's client-side GET /api/students, so a plain GET of
  // this route (no JS run) could never see the row, let alone the link
  // beside it. Seeding it here makes that true without removing the client
  // refresh below, which still keeps the panel live after a link is minted.
  //
  // Pending reports (task 5): a two-week window, same as the fixed inputs
  // the store's own tests use — old enough to catch a lesson she forgot
  // about, not so old the queue fills with lessons nobody will ever report.
  const now = new Date();
  const since = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const allRows = scopedRoster(tutor);
  const selected = selectedStudentCode ? allRows.find(s => s.code === selectedStudentCode) : null;
  if (selectedStudentCode && !selected) error(404, 'לא מצאנו את התיק הזה');
  const rows = selected ? [selected] : allRows;
  const learningPlans = Object.fromEntries(rows.map(student => {
    // The dashboard has one learning-plan panel per student. Use the first
    // enrollment with an existing plan as its preview; the dedicated plan
    // page remains the place to switch subjects.
    const plan = enrollmentsForStudent(student.id)
      .filter(enrollment => owner || enrollment.teacher_id === teacherId)
      .map(enrollment => planForEnrollment(enrollment.id))
      .find(Boolean) ?? null;
    if (!plan) return [student.code, null];
    const { nodes, prereqs, events } = planData(plan.id);
    return [student.code, { planId: plan.id, topics: buildTree(nodes, prereqs, events, lastLessonAt(student.id, undefined, teacherId)) }];
  }));
  return {
    selectedStudentCode, role: tutor.role,
    roster: rows, learningPlans,
    pendingDeliveries: deliveriesAwaitingRetry(teacherId, selected?.id ?? null),
    pendingReports: lessonsAwaitingReport(since, now.toISOString(), teacherId).filter(l => !selected || l.studentId === selected.id),
    /* Null while the engine is up; see engine-health.ts. */
    engineAlert: owner ? engineAlert(now) : null,
    /* The "מורים" card: each tutor's room and booking settings — the busy
       addresses only as a count (tutorCardView). Never setup_hash. */
    tutors: listTeachers().filter(t => t.active && (owner || t.id === tutor.teacherId)).map(tutorCardView),
    googleReady: owner && webClientFromEnv() !== null,
    centralDrive:owner?centralLearningSync().view():null,
    nativeWorkspace:owner?nativeWorkspace():null,
    /* Only on a student's own page: that student's game results, no answer keys. */
    nativeResults:selected?tutorNativeResults(selected.id,teacherId):null,
    nativeAuthoringEnabled,
    learningFeedbackEnabled:owner&&process.env.LEARNING_FEEDBACK_ENABLED==='true',
    nativePreparations:listNativeLessonJobs({studentId:selected?.id,teacherId}).map(job=>{
     const canRetry=nativePreparationCanRetry(job);
     const leaseExpired=job.errorCode==='native_lease_expired';
     const timedOut=job.errorCode==='native_lease_timeout';
     const interrupted=leaseExpired||timedOut;
     const hasGenerated=Boolean((job.snapshot as any).authored);
     const canBind=(!hasGenerated||(!canRetry&&!interrupted))&&nativePreparationOpen(job);
     const status={...describeNativePreparation(job.state,job.reason)};
     const brief=job.snapshot.brief;
     const briefOrManual=nativeAuthoringEnabled&&canBind?BRIEF_NEXT_STEP:MANUAL_PREPARATION_NEXT_STEP;
     if(job.state==='needs-preparation'&&job.reason==='missing_brief'&&canBind){
      status.reason=brief?.readiness==='tutor-reported'
       ?'לא ניתן להכין את השיעור אוטומטית לפי פרטי ההכנה שנשמרו.'
       :'הפרטים שנשמרו אינם מספיקים להכנה אוטומטית של השיעור.';
      status.nextStep=nativeAuthoringEnabled&&brief&&!actionableGoal(brief)?GOAL_NEXT_STEP:briefOrManual;
     }
     const diagnostics=(job.snapshot as {authoringDiagnostics?:NativeAuthoringDiagnostics}).authoringDiagnostics;
     const authoringRejections=job.state==='failed'&&diagnostics?.version===1&&diagnostics.jobAttempt===job.attempts&&Array.isArray(diagnostics.rejections)
      ? diagnostics.rejections.slice(0,4).flatMap<NativeAuthoringDiagnostics['rejections'][number]>(rejection=>{
        if(!rejection||(rejection.attempt!==1&&rejection.attempt!==2)
         ||(rejection.phase!=='initial'&&rejection.phase!=='review-repair')
         ||typeof rejection.model!=='string'||rejection.model.length>120
         ||typeof rejection.cliVersion!=='string'||rejection.cliVersion.length>64
         ||!Number.isSafeInteger(rejection.elapsedMs)||rejection.elapsedMs<0) return [];
        const diagnostic=rejection.diagnostic;
        if(!diagnostic) return [];
        if(diagnostic.kind==='lesson_contract'){
         if(!Array.isArray(diagnostic.violations)) return [];
         const violations=diagnostic.violations.slice(0,20);
         return violations.every(finding=>finding
          &&typeof finding.rule==='string'&&finding.rule.length<=160
          &&typeof finding.path==='string'&&finding.path.length<=160
          &&typeof finding.reason==='string'&&finding.reason.length<=160)
          ? [{...rejection,diagnostic:{...diagnostic,violations}}] : [];
        }
        return typeof diagnostic.kind==='string'&&diagnostic.kind.length<=20&&diagnostic.path==='$'
         &&typeof diagnostic.reason==='string'&&diagnostic.reason.length<=160 ? [rejection] : [];
       })
      : [];
     if(job.state==='failed'&&job.errorCode!=='disconnected'&&job.errorCode!=='api_setup'){
      status.nextStep=nativeAuthoringEnabled&&canRetry?'אפשר לנסות שוב מהמצב שנשמר.':MANUAL_PREPARATION_NEXT_STEP;
     }
     if(job.state==='failed'&&job.errorCode==='authorization')status.nextStep=!nativeAuthoringEnabled
      ? 'חברו מחדש את Google בעמוד החיבור, או הכינו את השיעור ידנית.'
      : canRetry?'חברו מחדש את Google בעמוד החיבור, ואז נסו שוב מהמצב שנשמר.':'חברו מחדש את Google בעמוד החיבור, ואז בקשו טיוטה לשיעור.';
     if(job.errorCode==='bad-output'&&!canRetry)status.nextStep=authoringRejections.length
      ? 'בדקו את פרטי הניסיונות או הכינו את השיעור ידנית.'
      : briefOrManual;
     if(job.errorCode==='native_review_blocked'&&!canRetry)status.nextStep=hasGenerated?MANUAL_PREPARATION_NEXT_STEP:briefOrManual;
     if(interrupted){
      status.reason=leaseExpired?'ההכנה הופסקה כמה פעמים.':'הכנת השיעור ארכה יותר מהזמן שהוקצב לה.';
      status.nextStep=MANUAL_PREPARATION_NEXT_STEP;
      if(nativeAuthoringEnabled&&canRetry)status.nextStep='אפשר לנסות שוב מהמצב שנשמר.';
      else if(nativeAuthoringEnabled&&canBind)status.nextStep=BRIEF_NEXT_STEP;
     }
     return {bookingId:job.bookingId,studentId:job.studentId,studentName:allRows.find(s=>s.id===job.studentId)?.name??'תלמיד/ה',state:job.state,start:job.snapshot.start,brief:job.snapshot.brief??null,hasGenerated,authoringRejections,validationFindings:((job.errorCode?.startsWith('native_player_')||job.errorCode==='native_text_overflow')?[{target:(job.snapshot as any).validationDiagnostics?.target??'lesson',issue:'בדיקת תצוגת התלמיד לא עברה: יש תוכן שאי אפשר להציג כראוי.',requestedChange:'בדקו את פריסת השאלה או המשחק לפני שממשיכים בהכנה.'}]:((job.snapshot as any).validation?.findings??[])).slice(0,5).map((f:any)=>({target:f.target,issue:f.issue,requestedChange:f.requestedChange})),links:job.state==='review'?(job.bundle as {slides?:{url:string};homework?:{url:string}}):null,canRetry,canBind,...status,error:interrupted?null:preparationErrorMessage(job.errorCode)};
    }),
  };
}
