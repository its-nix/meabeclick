import { frontendPage } from '$server/frontend-page.ts';
import { loadTutorWorkspace } from '$server/tutor-workspace.ts';
import { requireAuth } from '$server/auth.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import { getTeacher, nextBookingForStudent } from '$server/entities.ts';
import { homeworkForStudent } from '$server/lessons.ts';
import { chargesForStudent, financeDefaultFrom, financeSummary, todayInIsrael } from '$server/payments.ts';
import { handle, inTransaction } from '$server/db.ts';
import { filedFiles } from '$server/booking-files/claims.ts';
import { dueAgorot } from '$lib/payments-selection.ts';
import type { TutorDashboard } from '$lib/tutor-dashboard-frontend.ts';
import type { RequestHandler } from './$types';

const dateFormatter = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

export const GET: RequestHandler = event => frontendPage(async (setHeaders): Promise<TutorDashboard> => {
  const selected = event.url.searchParams.get('student');
  const path = selected ? `/app/students/${encodeURIComponent(selected)}` : '/app/dashboard';
  const url = new URL(path, event.url);
  const tab = event.url.searchParams.get('tab');
  if (selected && tab) url.searchParams.set('tab', tab);
  const pageEvent = { ...event, url, setHeaders };
  const tutor = requireAuth(pageEvent);
  const teacherId = teacherFilter(tutor);
  const view = await loadTutorWorkspace(pageEvent, selected);
  const now = new Date();
  const today = todayInIsrael();

  const names = new Map(view.tutors.map(t => [t.id, t.name]));
  const { students, finance } = inTransaction(() => {
    let finance: TutorDashboard['finance'] = null;
    if (!selected && view.role === 'owner') {
      try {
        finance = financeSummary({ from: financeDefaultFrom(today), to: today });
      } catch (error) {
        console.error('Could not load owner reconciliation', error instanceof Error ? error.name : 'UnknownError');
      }
    }
    const completedQuiz = handle().prepare(`SELECT 1 FROM booking_questionnaires
      WHERE booking_id=? AND student_id=? AND answers_json IS NOT NULL
      AND CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.version') END=3`);
    const students = view.roster.map(student => {
      // A lesson that is running now still counts as the next one, so the tutor keeps the link to the
      // game answers during the lesson. It leaves the list once it ends.
      const booking = nextBookingForStudent(student.id, now.toISOString(), teacherId, {includeInProgress: true});
      const nextTutor = booking?.teacherId != null ? getTeacher(booking.teacherId)?.name ?? null : null;
      return {
        id: student.id,
        code: student.code,
        name: student.name,
        subjects: student.subjects,
        tutorNames: [...new Set(student.enrollments.flatMap(enrollment => {
          const name = enrollment.teacherId == null ? undefined : names.get(enrollment.teacherId);
          return name ? [name] : [];
        }))],
        nextLesson: booking ? { start: booking.start, tutor: nextTutor,
          ...(completedQuiz.get(booking.id, student.id) ? {quizBookingId: booking.id} : {}) } : null,
        pendingHomework: homeworkForStudent(student.id, teacherId).filter(task => task.submitted && !task.graded).length,
        dueAgorot: view.role === 'owner' ? dueAgorot(chargesForStudent(student.id), today) : null,
      };
    });
    return { students, finance };
  });

  const student = selected ? view.roster[0] : null;
  return {
    role: view.role,
    dateLabel: dateFormatter.format(now),
    students,
    detail: student && {
      name: student.name,
      code: student.code,
      accountName: student.account_name,
      accountEmail: student.email,
      accountPhone: student.account_phone,
      style: student.style,
      goals: student.goals,
      notes: student.notes,
      progress: student.progress,
      progressNote: student.progress_note,
      attachedFiles: filedFiles(student.id),
      enrollments: student.enrollments,
      plan: view.learningPlans[student.code] ?? null,
      games: view.nativeResults ?? [],
    },
    pendingReports: view.pendingReports,
    pendingDeliveries: view.pendingDeliveries,
    nativePreparations: view.nativePreparations.map(preparation => {
      const { brief } = preparation;
      return {
        ...preparation,
        brief: brief && {
          subject: brief.subject, level: brief.level, durationMin: brief.durationMin,
          request: brief.request, priorKnowledge: brief.priorKnowledge,
        },
      };
    }),
    nativeAuthoringEnabled: view.nativeAuthoringEnabled,
    tutors: view.tutors,
    googleReady: view.googleReady,
    centralDrive: view.centralDrive,
    nativeWorkspace: view.nativeWorkspace && {
      reviewId: view.nativeWorkspace.reviewId,
      feedbackIndexId: view.learningFeedbackEnabled ? view.nativeWorkspace.indexId : null,
    },
    engineAlert: view.nativeWorkspace ? null : view.engineAlert,
    balanceDueAgorot: finance?.dueAgorot ?? null,
    finance,
  };
});
