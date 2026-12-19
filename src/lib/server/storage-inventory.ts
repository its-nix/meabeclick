/**
 * Every table this app has, and what it is FOR right now.
 *
 * ## Why a list exists at all
 *
 * The move to the entity model (`*_v2`) was done table by table and never
 * finished, so "which table is the real one" became a per-table fact that
 * lived only in people's heads. Three separate production bugs in two days
 * came from reading the wrong half of a pair, each one silent:
 *
 *   #81  appendToPortal looked students up in `students` (3 rows) instead of
 *        `students_v2` (7), so every lesson generated since the migration
 *        reached nobody's page.
 *   #86  generated homework went to the portal file while typed homework
 *        went to the `homework` table, so neither side saw the other's.
 *   —    /api/students/<code>/activity reads lessons from `lessons_v2`,
 *        which has never been written to outside tests, so the tutor's card
 *        lists zero lessons however many exist.
 *
 * None of those failed loudly. Each returned an empty result, which looks
 * exactly like "there is nothing here".
 *
 * This list is the antidote: one place that states the status of every
 * table, checked by a test against the migrations, so adding a table forces
 * a decision and retiring one cannot be half-done in silence.
 */

/**
 * The statuses, chosen around the failure they exist to prevent.
 *
 * Every one of the bugs above was a READ of a table nothing writes. That
 * returns an empty list, which is indistinguishable from "there is nothing
 * here" — so it is the read, not the write, that has to be policed.
 */
export type TableStatus =
  /** Written and read today. */
  | 'live'
  /** Superseded. Still READ so old rows stay visible, never written again.
   *  Carries the condition under which the read can stop. */
  | 'draining'
  /** Schema and code exist, nothing in production writes it yet. Reading it
   *  is FORBIDDEN: it answers empty, and empty looks like no data. */
  | 'unadopted'
  /** Referenced by nothing at all. Neither read nor written. */
  | 'dead';

export interface TableFact {
  status: TableStatus;
  /** What it holds, and for 'draining'/'dead', what has to be true to move
   *  on from it. One sentence — this is a map, not documentation. */
  note: string;
}

export const STORAGE: Record<string, TableFact> = {
  // ── The entity model, which is where new work belongs ──────────────
  google_identities: { status: 'live', note: 'Verified Google subjects mapped to existing family or student authorization.' },
  google_auth_flows: { status: 'live', note: 'Browser-bound, expiring OAuth transactions and one-time pending signup profiles.' },
  accounts:      { status: 'live', note: 'The billing/login family.' },
  family_acquisition_sources: { status: 'live', note: 'Self-reported family source reused for future bookings; past booking snapshots remain unchanged.' },
  students_v2:   { status: 'live', note: 'The student. Keyed by id; `code` is the URL slug.' },
  learner_intake: { status: 'live', note: 'Per-student family-reported learning context reused across bookings (migration 055).' },
  booking_questionnaires: { status: 'live', note: 'Booking-owned questionnaire versions, context, drafts and completed answers served by the authorized family API.' },
  quiz_tree_approvals: { status: 'live', note: 'Owner approval and revocation of exact quiz content versions.' },
  booking_intake_snapshots: { status: 'live', note: 'Frozen point-in-time intake snapshot recorded for each booking (migration 055).' },
  site_feedback: { status: 'live', note: 'Public /feedback form messages as written (unfiltered, not public) and whether each was filed as a GitHub issue; unsent rows are retried on later submissions (migration 089).' },
  booking_files: { status: 'live', note: 'Files a family attached to a booking: the claim on a Drive file, and whether it has been moved into the student\'s Drive folder (migration 086).' },
  teachers:      { status: 'live', note: 'Who teaches. One row in practice.' },
  enrollments:   { status: 'live', note: 'A student in a subject. UNIQUE per (student, subject).' },
  bookings_v2:   { status: 'live', note: 'A booked hour, keyed on student_id.' },
  engine_status: { status: 'live', note: 'Whether the lesson engine is down and until when; shown on the dashboard (migration 026).' },
  pending_bookings: { status: 'live', note: 'A booking with a known family\'s email, held until that family confirms it (migration 021).' },
  booking_hold_slots: { status: 'live', note: 'Per-occurrence reservations that keep the learner and tutor available for a pending booking until confirmation or expiry.' },
  payments:      { status: 'live', note: 'Charges in integer agorot. Manual marking, no auto-billing.' },
  payment_events: { status: 'live', note: 'Audit history for payment confirmations and manual status changes.' },
  homework:      { status: 'live', note: 'One store for both sides since #86; `done` is the hand-marked submission.' },
  learning_assignments: { status: 'draining', note: 'Which earlier practice each student was given. Read by the native preparation brief and the Drive archive; the removed generator was its only writer. Done when no earlier lesson matters to a brief.' },
  access_credentials: {
    status: 'live',
    note: 'Hashed single-use entry: 15-minute account links and 48-hour student invitations; raw secrets are never stored.',
  },
  access_credential_audit: {
    status: 'live',
    note: 'Secret-free outcomes for access-credential redemption attempts, used for security auditing.',
  },
  calendar_failures: {
    status: 'live',
    note: 'Calendar writes that failed, surfaced on the dashboard. Written by '
        + 'db.ts flagCalendarFailure() from /api/book and read by '
        + '/api/calendar-failures. calendar_failures_v2 was meant to replace it '
        + 'and never did, so this is the one live table.',
  },

  // ── Learning plans ────────────────────────────────────────────────
  plans:              { status: 'live', note: 'One plan per enrollment, from a template.' },
  plan_nodes:         { status: 'live', note: 'Topics, branches and skills.' },
  plan_prereqs:       { status: 'live', note: 'Which skill needs which.' },
  plan_events:        { status: 'live', note: 'Append-only history: status, coverage, corrections (#85).' },
  lesson_reminders:   { status: 'live', note: 'One row per reminder attempted; UNIQUE (booking, kind) IS the idempotency guarantee.' },
  lesson_reports:     { status: 'live', note: 'The tutor\'s end-of-lesson report.' },
  lesson_report_notes:{ status: 'live', note: 'Free text attached to a report.' },
  report_prompts:     { status: 'live', note: 'Which lessons have already been chased. INSERT OR IGNORE.' },
  lesson_requests:    { status: 'live', note: 'What a parent asked for with a booking.' },
  lesson_materials:   { status: 'draining', note: 'Published plans and slides of lessons made before the Drive-native pipeline. Read by the native preparation brief and the Drive archive; nothing writes it. Done once the archive is verified and the brief no longer needs it.' },
  game_file_versions: { status: 'live', note: 'Every version of a practice-game JSON the site read from Drive, and which one a person approved. The release sync copies only an approved version.' },
  native_games: { status: 'live', note: 'Validated copies of tutor-approved Drive game files, written by the Sheet sync; students read only these.' },
  native_results: { status: 'live', note: 'Runtime store for native game results; Progress rows are appended from it.' },
  native_homework_documents: { status: 'live', note: 'Assignment identity for each published homework Doc, including replaced Docs.' },
  homework_portal_authority: { status: 'live', note: 'Learners whose written homework table already superseded the portal file at upgrade.' },
  deleted_written_homework: { status: 'live', note: 'Deleted written tasks whose legacy portal copies must stay hidden.' },
  native_homework_delivery: { status: 'live', note: 'Approved homework Docs, the access mode confirmed by the Drive reconciliation worker, and the homework row made for each delivered Doc (homework_id).' },
  native_practice_candidates: { status: 'live', note: 'Private practice candidates, independent reviews and version-bound approvals for report delivery.' },
  report_material_authorizations: { status: 'live', note: 'Report-confirmed material and assignment identities, bound to a workspace, receipt and the tutor decision at confirmation.' },
  lesson_deliveries: { status: 'live', note: 'One delivery intent per reported lesson: which student materials the report confirmation releases, and whether that applied (native-learning/delivery.ts).' },
  native_homework_grants: { status: 'live', note: 'Homework grants managed by the site, including writes whose Google response may have been lost.' },
  native_homework_shares: { status: 'draining', note: 'Legacy grant history imported by migration 053. Remove only after the migration and rollback window are complete.' },
  native_homework_revocations: { status: 'draining', note: 'Legacy revoke retries imported by migration 053. Remove only after the migration and rollback window are complete.' },
  native_lesson_jobs: { status: 'live', note: 'Durable booking/student-scoped native draft jobs, retry leases and artifact IDs; review never authorizes delivery.' },
  student_memory_items: { status: 'live', note: 'Curated per-student learning memory: tiered, sectioned, source-linked items; inferred ones stay proposed until the tutor confirms (student-memory/store.ts).' },
  student_memory_changes: { status: 'live', note: 'Consolidation proposals (merge/retire) for memory items with the snapshot the tutor was shown; accepted by the tutor (revalidated, else stale), never applied silently.' },
  learning_archive:   { status: 'live', note: 'One frozen archive job and its verified native-workspace receipt; source content stays in Drive and historical material storage.' },

  // ── Generation ────────────────────────────────────────────────────
  lessons: {
    status: 'draining',
    note: 'Lessons made by the removed generator, keyed on student NAME, which '
        + 'is why two students called נוגה are a real hazard here. Read by the '
        + 'tutor\'s student card, the native preparation brief and the Drive '
        + 'archive; nothing writes it. Done once the archive is verified.',
  },
  lessons_v2: {
    status: 'unadopted',
    note: 'The shape lessons SHOULD have — student_id, enrollment_id — and '
        + 'homework.lesson_id already points at it. Nothing in production '
        + 'has ever written a row. It must not be READ for lesson lists: an '
        + 'endpoint that did returned an empty list for every student, which '
        + 'reads as "no lessons yet". Only the Drive archive copies it as-is.',
  },

  // ── Draining: read so old rows stay visible; no new writer may appear.
  //    db.ts's own legacy writers are the one exception, and each entry
  //    below says whether it still has one. ─────────────────────────────
  students: {
    status: 'draining',
    note: 'Pre-entity students. Read only through db.ts\'s legacy helpers. '
        + 'Done when nothing imports those.',
  },
  bookings: {
    status: 'draining',
    note: 'Pre-entity bookings, unioned into the overlap check so an old '
        + 'hour still blocks its slot. Measured 2026-09-22: zero rows with '
        + 'start in the future, so the union\'s legacy half can go.',
  },

  // ── Dead ──────────────────────────────────────────────────────────
  calendar_failures_v2: {
    status: 'dead',
    note: 'Created by migration 001 and referenced by no code at all — not '
        + 'read, not written, not in a test. The live table is '
        + 'calendar_failures.',
  },

  // ── Marketing funnel (migration 016) ─────────────────────────────
  marketing_events: {
    status: 'live',
    note: 'A visit, click or booking step. Anonymous until a booking links visitor_id '
        + 'to it; no name/phone/email/IP/message column exists to write one in regardless. '
        + 'Raw events are deleted after 365 days.',
  },

  learning_feedback_artifacts: {status: 'live', note: 'Registered private native review files and their collection state; never student release.'},
  learning_feedback_comments: {status: 'live', note: 'Durable comment fingerprints and human reply snapshots used to fence stale reviews.'},
  learning_feedback_runs: {status: 'live', note: 'Leased feedback proposals, exact-version human acceptance, verification audit and one recheck per lesson candidate.'},
  learning_feedback_policies: {status: 'live', note: 'Separately accepted teaching guidance scoped by level, role and artifact, with an immutable revocation audit.'},
  learning_feedback_notifications: {status: 'live', note: 'Idempotent Google thread reply outbox; notification retries never rerun generation.'},
  review_finding_comments: {status: 'live', note: 'Independent-reviewer findings posted as comments on the tutor-private deck, keyed by finding id, with the tutor reply disposition.'},
  review_finding_counterexamples: {status: 'live', note: 'Append-only reviewer counterexamples from disputed findings (finding, artifact evidence, tutor reply); input for future reviewer rules.'},

  // ── Bookkeeping ───────────────────────────────────────────────────
  schema_version: { status: 'live', note: 'Which migrations have run.' },
};
