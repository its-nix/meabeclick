/**
 * The end-of-lesson report: filing it, and finding the lessons that still
 * need one.
 *
 * The queue holds no state. "Awaiting a report" is a question asked of
 * bookings and lesson_reports every time, so it cannot drift out of step
 * with reality — filing removes a lesson from it, cancelling removes it too.
 *
 * Filing writes the report row and every skill event inside ONE transaction:
 * a lesson marked reported without the events it claims to have produced is
 * a record that lies.
 */
import { isDeepStrictEqual } from 'node:util';
import { BOOKING_TEACHER_SCOPE } from '../reports/teacher-scope.ts';
import { handle, inTransaction } from '../db.ts';
import { enrollmentsForStudent } from '../entities.ts';
import { nodeInPlan, planForEnrollment } from '../plans/store.ts';
import { planObjectiveSkills } from './prepopulate.ts';
import { coverageInput, decodeCoverage, validateCoverage, ReportConflict } from './coverage.ts';
import { nativeReportBundle, type NativeReportSource } from './native-source.ts';
import type { SkillStatus } from '../../plan-status.ts';
import { rememberReport } from '../student-memory/writers.ts';

export type ReportRow = {
  id: number; booking_id: number; student_id: number; enrollment_id: number | null;
  note: string | null; created_at: string; updated_at: string;
};

export type BookingRow = {
  id: number; student_id: number; enrollment_id: number | null;
  teacher_id: number | null; start: string; end: string; status: string;
};

export type PendingLesson = {
  bookingId: number; studentId: number; studentCode: string; studentName: string;
  /** NULL for exactly the enrollment-less bookings migration 006 leaves
   *  behind (a student with more than one subject) — the LEFT JOIN below
   *  finds no enrollment row to name. */
  subject: string | null; enrollmentId: number | null; start: string; end: string;
};

export type ReportNoteRow = { id: number; report_id: number; note: string | null; at: string };

/** A lesson may still be running; do not chase one that just ended. */
const SETTLE_MS = 30 * 60 * 1000;
/** After this, an unreported lesson stops being chased by email. */
const CHASE_MS = 3 * 24 * 60 * 60 * 1000;

const now = (): string => new Date().toISOString();
const shift = (iso: string, ms: number): string => new Date(new Date(iso).getTime() + ms).toISOString();

const PENDING_SELECT = `
  SELECT b.id            AS bookingId,
         b.student_id    AS studentId,
         s.code          AS studentCode,
         s.name          AS studentName,
         e.subject       AS subject,
         b.enrollment_id AS enrollmentId,
         b.start         AS start,
         b."end"         AS "end"
    FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id
    LEFT JOIN enrollments e ON e.id = b.enrollment_id AND e.student_id = b.student_id
   WHERE b.status = 'confirmed'
     AND NOT EXISTS (SELECT 1 FROM lesson_reports r WHERE r.booking_id = b.id)
`;

/**
 * bookings_v2."end" keeps the client's original offset (e.g. +03:00), not
 * normalized to UTC, so comparing it directly against a Z-formatted
 * parameter with <=/>= is a lexicographic compare of two different string
 * formats, not a comparison of instants — a lesson that ended hours ago can
 * read as "not ended yet" purely because its offset digits sort differently.
 * SQLite's datetime() renders both sides as UTC, so wrapping every "end"
 * comparison in datetime(...) compares the actual instants instead. This
 * does not touch how bookings are stored — only how they are compared.
 */
/** Finished, unreported lessons — newest first — no older than `sinceIso`.
 *  `sinceIso` comes first because it is the one parameter every real caller
 *  must decide; `nowIso` is what a test overrides and a real caller never
 *  does, so the default on it is the one worth keeping reachable. */
export function lessonsAwaitingReport(sinceIso: string, nowIso: string = now(), teacherId: number | null = null): PendingLesson[] {
  return handle().prepare(
    `${PENDING_SELECT} AND datetime(b."end") <= datetime(?) AND datetime(b."end") >= datetime(?)
       AND ${BOOKING_TEACHER_SCOPE}
     ORDER BY datetime(b."end") DESC`
  ).all(nowIso, sinceIso, teacherId, teacherId) as PendingLesson[];
}

/** Lessons to email about: settled, not stale, not already emailed. */
export function promptCandidates(nowIso: string = now()): PendingLesson[] {
  return handle().prepare(
    `${PENDING_SELECT}
       AND datetime(b."end") <= datetime(?)
       AND datetime(b."end") >= datetime(?)
       AND NOT EXISTS (SELECT 1 FROM report_prompts p WHERE p.booking_id = b.id)
     ORDER BY datetime(b."end") ASC`
  ).all(shift(nowIso, -SETTLE_MS), shift(nowIso, -CHASE_MS)) as PendingLesson[];
}

export function markPrompted(bookingId: number, nowIso: string = now()): void {
  handle().prepare(
    `INSERT OR IGNORE INTO report_prompts (booking_id, sent_at) VALUES (?, ?)`
  ).run(bookingId, nowIso);
}

export function bookingForReport(bookingId: number, teacherId: number | null = null): BookingRow | null {
  return (handle().prepare(
    `SELECT id, student_id, enrollment_id, teacher_id, start, "end" AS end, status FROM bookings_v2 b WHERE id = ? AND ${BOOKING_TEACHER_SCOPE}`
  ).get(bookingId, teacherId, teacherId) as BookingRow) ?? null;
}

export function canOpenEnrollmentPlan(booking: BookingRow, teacherId: number | null): boolean {
  return teacherId === null || enrollmentsForStudent(booking.student_id)
    .some(e => e.id === booking.enrollment_id && e.teacher_id === teacherId);
}

export function planForReport(booking: BookingRow, teacherId: number | null = null) {
  const enrollment = enrollmentsForStudent(booking.student_id).find(e => e.id === booking.enrollment_id);
  if (!enrollment) return null;
  if (teacherId !== null) {
    // The booking tutor files the lesson. Plan entries also require authority over the enrollment.
    const bookingTeacher = booking.teacher_id ?? enrollment.teacher_id;
    if (bookingTeacher !== teacherId) return null;
    if (enrollment.teacher_id !== null && enrollment.teacher_id !== teacherId) return null;
  }
  const plan = planForEnrollment(enrollment.id);
  return plan?.student_id === booking.student_id ? plan : null;
}

export function coveredSkillsForReport(planId: number, reportId: number) {
  return handle().prepare(
    `SELECT pe.id, pe.node_id FROM plan_events pe
      WHERE pe.plan_id = ? AND pe.report_id = ? AND pe.type = 'covered' AND pe.corrects IS NULL
        AND NOT EXISTS (SELECT 1 FROM plan_events correction WHERE correction.corrects = pe.id)`
  ).all(planId, reportId) as { id: number; node_id: number }[];
}

export function reportMatchesBooking(report: ReportRow, booking: BookingRow): boolean {
  return report.booking_id === booking.id && report.student_id === booking.student_id &&
    report.enrollment_id === booking.enrollment_id;
}

export function reportForBooking(bookingId: number): ReportRow | null {
  return (handle().prepare(`SELECT * FROM lesson_reports WHERE booking_id = ?`).get(bookingId) as ReportRow) ?? null;
}

/** The note's history, oldest first — one row per filing (see migration 007).
 *  lesson_reports.note only ever holds the latest; this is what a
 *  correction is not allowed to erase. */
export function notesForReport(reportId: number): ReportNoteRow[] {
  return handle().prepare(
    `SELECT id, report_id, note, at FROM lesson_report_notes WHERE report_id = ? ORDER BY id`
  ).all(reportId) as ReportNoteRow[];
}

/** Tutor-only coverage snapshots, oldest first. Legacy rows retain their original data. */
export function coverageHistory(reportId: number) {
  const rows = handle().prepare(
    `SELECT id, at, teaching_coverage FROM lesson_report_notes WHERE report_id = ? ORDER BY id`
  ).all(reportId) as { id: number; at: string; teaching_coverage: string | null }[];
  return rows.flatMap(({ id, at, teaching_coverage }) => {
    const coverage = decodeCoverage(teaching_coverage);
    return coverage ? [{ id, at, coverage }] : [];
  });
}

function latestFiling(reportId: number) {
  return handle().prepare(
    `SELECT id, teaching_coverage FROM lesson_report_notes WHERE report_id = ? ORDER BY id DESC LIMIT 1`
  ).get(reportId);
}

export function lastReportFiling(reportId: number): number {
  return Number(latestFiling(reportId)?.id ?? 0);
}

/**
 * Files a report, or corrects one. Returns the report id.
 *
 * A correction updates the report note and appends plan events. Status
 * events carry lesson evidence, and coverage events record what was taught.
 *
 * A booking with no enrollment (migration 006's ambiguous-subject case) is
 * accepted as long as no entries are given — a note-only report has no
 * skill claim to validate against a plan that may not even exist, and the
 * controller ruling on this is to let the report land rather than hide the
 * lesson from the queue. Entries on such a booking still refuse: there is
 * no plan to check them against.
 */
export function fileReport(input: {
  bookingId: number; teacherId?: number | null; note: string | null;
  entries: { nodeId: number; status: SkillStatus }[];
  coveredSkillIds?: number[];
  expectedFiling?: unknown; coverage?: unknown; verifiedNative?: NativeReportSource;
  recordDelivery?: (reportId: number) => void;
}): number {
  const db = handle();
  const filed = inTransaction(() => {
    const booking = bookingForReport(input.bookingId, input.teacherId);
    if (!booking) throw new Error(`no booking ${input.bookingId}`);
    const at = now();
    const existing = reportForBooking(input.bookingId);
    if (existing && !reportMatchesBooking(existing, booking)) throw new ReportConflict();
    const priorFiling = existing ? latestFiling(existing.id) : null;
    const currentFiling = Number(priorFiling?.id ?? 0);
    const priorCoverage = decodeCoverage(priorFiling?.teaching_coverage);
    if ((input.coverage !== undefined || input.coveredSkillIds !== undefined || input.expectedFiling !== undefined || priorCoverage) &&
        input.expectedFiling !== currentFiling) throw new ReportConflict();
    if (priorCoverage && input.coverage === undefined) throw new ReportConflict();
    if (booking.status !== 'confirmed' || Date.parse(booking.end) > Date.now()) throw new ReportConflict();
    if (!existing && input.coverage === undefined && nativeReportBundle(booking)) throw new ReportConflict();

    let bundle: NativeReportSource | undefined;
    let usingSavedBundle = false;
    if (input.coverage !== undefined) {
      const { source, selection, token, confirmed } = coverageInput(input.coverage);
      if (source === 'native') {
        if (selection === 'saved' && priorCoverage?.source === 'native') {
          bundle = priorCoverage.bundle;
          usingSavedBundle = true;
        } else if (selection === 'current' && confirmed === true && input.verifiedNative &&
            input.verifiedNative.binding === nativeReportBundle(booking)?.binding) {
          bundle = input.verifiedNative;
        }
        if (!bundle || bundle.token !== token) throw new ReportConflict();
      }
    }
    const coverage = input.coverage === undefined ? null : validateCoverage(input.coverage, bundle);

    const explicitSkills = input.coveredSkillIds;
    // Older callers that only send assessments retain their additive coverage.
    const coveredIds = new Set(explicitSkills ?? (coverage ? [] : input.entries.map(entry => entry.nodeId)));
    const skillIds = new Set([...coveredIds, ...input.entries.map(entry => entry.nodeId)]);
    const plan = skillIds.size || explicitSkills !== undefined || coverage?.source === 'native' ? planForReport(booking, input.teacherId) : null;
    if (coverage?.source === 'native') {
      if (usingSavedBundle && priorCoverage?.source === 'native') {
        coverage.objectiveSkills = priorCoverage.objectiveSkills;
      } else {
        const { expectedObjectiveSkills } = coverageInput(input.coverage);
        // Older clients did not attest a mapping. Preserve their explicit skill checklist.
        if (expectedObjectiveSkills !== undefined) {
          const mapping = plan ? planObjectiveSkills(plan.id, coverage.bundle.objectives) : {};
          if (!isDeepStrictEqual(expectedObjectiveSkills, mapping)) throw new ReportConflict();
          coverage.objectiveSkills = mapping;
        }
      }
    }
    if (skillIds.size && !plan) throw new Error('report skills require a plan for this enrollment');
    for (const id of skillIds) {
      if (!plan || nodeInPlan(plan.id, id)?.kind !== 'skill') {
        throw new Error(`node ${id} is not a skill in this lesson's plan`);
      }
    }

    let reportId: number;

    if (existing) {
      db.prepare(`UPDATE lesson_reports SET note = ?, updated_at = ? WHERE id = ?`)
        .run(input.note, at, existing.id);
      reportId = existing.id;
    } else {
      // lesson_reports.enrollment_id is nullable since migration 007 —
      // booking.enrollment_id may itself be NULL here, and that is fine for
      // a note-only filing (checked above for the entries case).
      db.prepare(
        `INSERT INTO lesson_reports (booking_id, student_id, enrollment_id, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(input.bookingId, booking.student_id, booking.enrollment_id, input.note, at, at);
      reportId = Number((db.prepare(`SELECT last_insert_rowid() AS id`).get() as { id: number }).id);
    }

    // The note's own history — a row per filing, appended never rewritten
    // (spec §4/§3 apply to the note the same way they apply to skill status).
    db.prepare(
      `INSERT INTO lesson_report_notes (report_id, note, at, teaching_coverage) VALUES (?, ?, ?, ?)`
    ).run(reportId, input.note, at, coverage ? JSON.stringify({ schema: 'drive-report-v1', coverage }) : null);

    if (plan) {
      const addStatus = db.prepare(
        `INSERT INTO plan_events (plan_id, node_id, type, status, note, evidence, source, report_id, at)
         VALUES (?, ?, 'status', ?, ?, 'lesson', 'report', ?, ?)`
      );
      for (const entry of input.entries) {
        addStatus.run(plan.id, entry.nodeId, entry.status, input.note, reportId, at);
      }

      const active = coveredSkillsForReport(plan.id, reportId);
      const previouslyCovered = new Set(active.map(event => event.node_id));
      const recordCoverage = db.prepare(
        `INSERT INTO plan_events (plan_id, node_id, type, source, report_id, corrects, at)
         VALUES (?, ?, 'covered', 'report', ?, ?, ?)`
      );
      // An explicit list replaces this report's coverage. A correction event
      // retracts the original observation while preserving the plan's history.
      if (explicitSkills !== undefined) {
        for (const event of active) {
          if (!coveredIds.has(event.node_id)) recordCoverage.run(plan.id, event.node_id, reportId, event.id, at);
        }
      }
      for (const id of coveredIds) {
        if (!previouslyCovered.has(id)) recordCoverage.run(plan.id, id, reportId, null, at);
      }
    }

    input.recordDelivery?.(reportId);
    return reportId;
  }, 'immediate');
  // After the commit, and failure-tolerant: memory never undoes or fails a filing.
  rememberReport(filed);
  return filed;
}
