import { frontendPage } from '$server/frontend-page.ts';
import { loadTutorWorkspace } from '$server/tutor-workspace.ts';
import { requireAuth } from '$server/auth.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import { getTeacher, nextBookingForStudent } from '$server/entities.ts';
import { homeworkForStudent } from '$server/lessons.ts';
import { chargesForStudent, financeDefaultFrom, financeSummary, todayInIsrael } from '$server/payments.ts';
import { inTransaction } from '$server/db.ts';
import { bookingsWithGameAnswers } from '$server/booking-questionnaire.ts';
import { filedFiles } from '$server/booking-files/claims.ts';
import { dueAgorot } from '$lib/payments-selection.ts';
import type { TutorDashboard } from '$lib/tutor-dashboard-frontend.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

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
    const quizOn = process.env.QUIZ_QUESTIONNAIRE_ENABLED === 'true';
    // A running lesson stays listed only when it has game answers, so the tutor keeps that link during
    // the lesson; every other running lesson leaves the list as before. With the game off nothing is
    // read and the next lesson is the same as before the game. All answers are read in one query.
    const lessons = view.roster.map(student => {
      const current = nextBookingForStudent(student.id, now.toISOString(), teacherId, {includeInProgress: quizOn});
      const running = !!current && new Date(current.start).getTime() <= now.getTime();
      return {current, upcoming: running ? nextBookingForStudent(student.id, now.toISOString(), teacherId) : current};
    });
    const answered = quizOn ? bookingsWithGameAnswers(view.roster.flatMap((student, i) =>
      [...new Set([lessons[i].current, lessons[i].upcoming])].flatMap(lesson =>
        lesson ? [{bookingId: lesson.id, studentId: student.id}] : []))) : new Set<number>();
    const students = view.roster.map((student, i) => {
      const {current, upcoming} = lessons[i];
      const booking = current && current !== upcoming && !answered.has(current.id) ? upcoming : current;
      const quizBookingId = booking && answered.has(booking.id) ? booking.id : undefined;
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
          ...(quizBookingId ? {quizBookingId} : {}) } : null,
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
