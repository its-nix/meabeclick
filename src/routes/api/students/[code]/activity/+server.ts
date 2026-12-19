import { readPortalLessonSlugs } from '$lib/server/portal-file';
/** Server-backed activity for one tutor-dashboard student card. */
import { json } from '$server/runtime-responses.ts';
import { teacherFilter, scopedStudent } from '$server/tutor-scope.ts';
import { inTransaction } from '$server/db.ts';
import { apiAuthDenied } from '$server/auth.ts';
import { getTeacher, nextBookingForStudent } from '$server/entities.ts';
import { chargesForStudent } from '$server/payments.ts';
import {
  addHomework, deleteHomework, homeworkForStudent, setHomeworkSubmitted, gradeHomework,
  lessonsForStudent, HOMEWORK_GRADES, type HomeworkGrade,
} from '$server/lessons.ts';
import type { TutorHomework } from '$lib/tutor-homework.ts';
import { israelDay, lessonWhen } from '$lib/dates.ts';
import type { StudentRow } from '$server/entities.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

function view(student: StudentRow, teacherId: number | null) {
  const booking = nextBookingForStudent(student.id, undefined, teacherId);
  return {
    nextLesson: booking ? {
      /* The Israel date and time. Bookings are stored in UTC, and slicing
         the string printed the UTC hour — 08:00 for an 11:00 lesson. */
      ...lessonWhen(booking.start),
      type: booking.duration === 90 ? 'כפול' : booking.duration === 135 ? 'משולש' : 'יחיד',
      /* Who teaches it: the booking's tutor, which moving the student does not change. */
      tutor: booking.teacherId != null ? getTeacher(booking.teacherId)?.name ?? null : null,
    } : { date: '', time: '', type: 'יחיד' },
    sessions: chargesForStudent(student.id, teacherId).filter(p => p.status !== 'void').map(p => ({
      id: String(p.id), date: p.date, type: p.kind === 'double' ? 'כפול · 90 דק׳' : p.kind === 'triple' ? 'משולש · 135 דק׳' : 'יחיד · 45 דק׳',
      amount: p.amount_agorot / 100, paid: p.status === 'paid', notes: p.note ?? '', void: p.status === 'void',
    })),
    homework: homeworkForStudent(student.id, teacherId).map((h): TutorHomework => ({
      id: String(h.id), task: h.task, date: h.due_at ?? israelDay(h.assigned_at),
      submitted: h.submitted, graded: h.graded, grade: h.grade ?? null,
      submittedBy: h.submitted_by ?? null, gradedBy: h.graded_by ?? null,
      answer: h.answer ?? null,
    })),
    /* lessonsForStudent, not the old readLessons: that one read lessons_v2,
       which nothing writes, so this list was empty for every student while
       finished lessons sat in the legacy table. */
    lessons: lessonsForStudent(student.id, teacherId, teacherId === null ? readPortalLessonSlugs(student.code) : []).map(l => ({ id: l.id, slug: l.slug, title: l.title, topic: l.topic, status: l.status, lessonAt: l.lesson_at })),
  };
}

export const GET: RequestHandler = (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  const teacherId = teacherFilter(event.locals.tutor!);
  const student = scopedStudent(event.locals.tutor!, event.params.code);
  return student ? json(view(student, teacherId), { headers: { 'Cache-Control': 'no-store' } }) : json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
};

async function activityBody(event: Parameters<RequestHandler>[0]) {
  if (!scopedStudent(event.locals.tutor!, event.params.code)) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
  const body: unknown = await event.request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'לא הצלחנו לקרוא את הבקשה. רעננו את הדף ונסו שוב.' }, { status: 400 });
  return body as Record<string, unknown>;
}

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  const body = await activityBody(event);
  if (body instanceof Response) return body;
  return inTransaction(() => {
    const teacherId = teacherFilter(event.locals.tutor!);
    const student = scopedStudent(event.locals.tutor!, event.params.code);
    if (!student) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
    if (body.kind !== 'homework') return json({ error: 'לא הצלחנו לקרוא את הבקשה. רעננו את הדף ונסו שוב.' }, { status: 400 });
    const task = String(body.task ?? '').trim();
    if (!task) return json({ error: 'חסר תיאור. כתבו מה צריך לעשות.' }, { status: 400 });
    addHomework({ studentId: student.id, assignedByTeacherId: event.locals.tutor!.teacherId, task, dueAt: String(body.date ?? '').trim() || null });
    return json(view(student, teacherId));
  });
};

export const PATCH: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  const body = await activityBody(event);
  if (body instanceof Response) return body;
  return inTransaction(() => {
    const teacherId = teacherFilter(event.locals.tutor!);
    const student = scopedStudent(event.locals.tutor!, event.params.code);
    if (!student) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
    const id = Number(body.id);
    if (!Number.isInteger(id) || body.kind !== 'homework') return json({ error: 'לא הצלחנו לקרוא את הבקשה. רעננו את הדף ונסו שוב.' }, { status: 400 });
    const owned = homeworkForStudent(student.id, teacherId).some(h => h.id === id);
    if (!owned) return json({ error: 'שיעורי הבית האלה כבר לא ברשימה. רעננו את הדף.' }, { status: 404 });
    /* The tutor can do either stage. She submits on the child's behalf when
       they told her in the room, and she grades once she has looked. Both are
       recorded as hers — who made a claim is part of the claim. */
    if ('grade' in body) {
      const raw = body.grade;
      if (raw !== null && !HOMEWORK_GRADES.includes(String(raw) as HomeworkGrade)) {
        return json({ error: 'ציון לא מוכר' }, { status: 400 });
      }
      gradeHomework(id, raw === null ? null : (String(raw) as HomeworkGrade), 'teacher');
    } else if ('submitted' in body) {
      setHomeworkSubmitted(id, body.submitted === true, 'teacher');
    } else {
      return json({ error: 'לא ברור מה לעדכן: צריך לסמן הגשה או ציון' }, { status: 400 });
    }
    return json(view(student, teacherId));
  });
};

export const DELETE: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  return inTransaction(() => {
    const teacherId = teacherFilter(event.locals.tutor!);
    const student = scopedStudent(event.locals.tutor!, event.params.code);
    if (!student) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
    const id = Number(event.url.searchParams.get('id'));
    if (!Number.isInteger(id) || !homeworkForStudent(student.id, teacherId).some(h => h.id === id)) return json({ error: 'שיעורי הבית האלה כבר לא ברשימה. רעננו את הדף.' }, { status: 404 });
    deleteHomework(id);
    return json(view(student, teacherId));
  });
};
