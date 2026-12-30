/** One schema change. Versions are applied in order, each in its own transaction. */
export interface Migration { version: number; name: string; sql: string }

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  {
    version: 1,
    name: 'core',
    sql: `
CREATE TABLE tutors (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','tutor')), active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL);
CREATE TABLE students (id INTEGER PRIMARY KEY, first_name TEXT NOT NULL, last_name TEXT NOT NULL,
  grade INTEGER NOT NULL CHECK (grade BETWEEN 1 AND 12), levels TEXT NOT NULL DEFAULT '[]',
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), created_at TEXT NOT NULL);
CREATE TABLE student_emails (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id),
  email TEXT NOT NULL, is_payer INTEGER NOT NULL DEFAULT 0 CHECK (is_payer IN (0,1)), added_at TEXT NOT NULL,
  UNIQUE (student_id, email));
CREATE UNIQUE INDEX student_emails_one_payer ON student_emails(student_id) WHERE is_payer = 1;
CREATE INDEX student_emails_email ON student_emails(email);
CREATE TRIGGER student_emails_at_most_two BEFORE INSERT ON student_emails
  WHEN (SELECT COUNT(*) FROM student_emails WHERE student_id = NEW.student_id) >= 2
  BEGIN SELECT RAISE(ABORT, 'a student has at most two emails'); END;
`,
  },
  {
    version: 2,
    name: 'tree',
    sql: `
CREATE TABLE student_trees (student_id INTEGER PRIMARY KEY REFERENCES students(id),
  master_version INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE tree_events (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES student_trees(student_id),
  node_key TEXT NOT NULL, color TEXT NOT NULL CHECK (color IN ('white','yellow','red','green')),
  source TEXT NOT NULL CHECK (source IN ('report','game','homework','override','import')),
  actor_tutor_id INTEGER REFERENCES tutors(id), ref TEXT, at TEXT NOT NULL,
  scope_grade INTEGER NOT NULL CHECK (scope_grade BETWEEN 1 AND 12), scope_levels TEXT NOT NULL);
CREATE INDEX tree_events_student ON tree_events(student_id, at, id);
CREATE TRIGGER tree_events_no_update BEFORE UPDATE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
CREATE TRIGGER tree_events_no_delete BEFORE DELETE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
`,
  },
  {
    version: 3,
    name: 'auth',
    sql: `
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('tutor','family')),
  tutor_id INTEGER REFERENCES tutors(id), email TEXT, student_id INTEGER REFERENCES students(id),
  persistent INTEGER NOT NULL CHECK (persistent IN (0,1)), created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  CHECK ((kind = 'tutor' AND tutor_id IS NOT NULL AND email IS NULL AND student_id IS NULL)
      OR (kind = 'family' AND tutor_id IS NULL AND email IS NOT NULL)));
CREATE TABLE sign_in_links (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('email','sent')),
  email TEXT NOT NULL, student_id INTEGER REFERENCES students(id), created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE rate_events (key TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX rate_events_key ON rate_events(key, at);
`,
  },
  {
    version: 4,
    name: 'google',
    sql: `
CREATE TABLE google_flows (state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, nonce TEXT NOT NULL,
  verifier TEXT NOT NULL, intent TEXT NOT NULL CHECK (intent IN ('family','tutor')), next_path TEXT NOT NULL,
  expires_at TEXT NOT NULL, claimed_at TEXT);
`,
  },
  {
    version: 5,
    name: 'drive',
    sql: `
CREATE TABLE drive_connection (id INTEGER PRIMARY KEY CHECK (id = 1), google_email TEXT NOT NULL, client_id TEXT NOT NULL, sealed_token TEXT NOT NULL,
  connected_by INTEGER NOT NULL REFERENCES tutors(id), connected_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','broken')), status_reason TEXT, checked_at TEXT NOT NULL);
CREATE TABLE drive_flows (state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, verifier TEXT NOT NULL,
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), expires_at TEXT NOT NULL, claimed_at TEXT);
CREATE TABLE drive_folders (key TEXT PRIMARY KEY, drive_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE drive_files (id INTEGER PRIMARY KEY, drive_id TEXT NOT NULL UNIQUE, folder_key TEXT NOT NULL REFERENCES drive_folders(key),
  name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('lesson-notes','family-file','answer-file','homework-version',
  'solutions-version','game-version','figure','backup')), mime_type TEXT NOT NULL, size INTEGER NOT NULL CHECK (size >= 0),
  sha256 TEXT NOT NULL, student_id INTEGER REFERENCES students(id), created_at TEXT NOT NULL, trashed_at TEXT);
CREATE TABLE drive_issues (id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES drive_files(id),
  problem TEXT NOT NULL CHECK (problem IN ('missing','changed')), found_at TEXT NOT NULL, resolved_at TEXT);
CREATE UNIQUE INDEX drive_issues_open ON drive_issues(file_id) WHERE resolved_at IS NULL;
CREATE TABLE drive_shares (email TEXT PRIMARY KEY, permission_id TEXT NOT NULL, shared_at TEXT NOT NULL);
`,
  },
  {
    version: 6,
    name: 'booking',
    sql: `
ALTER TABLE tutors ADD COLUMN calendar_id TEXT;
ALTER TABLE tutors ADD COLUMN busy_ics TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tutors ADD COLUMN teaching_hours TEXT;
ALTER TABLE tutors ADD COLUMN availability_source TEXT NOT NULL DEFAULT 'hours' CHECK (availability_source IN ('hours','calendar'));
ALTER TABLE tutors ADD COLUMN meet_url TEXT;
ALTER TABLE students ADD COLUMN phone TEXT;
CREATE TABLE bookings (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id),
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), start TEXT NOT NULL, "end" TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes IN (45,90,135)), mode TEXT NOT NULL CHECK (mode IN ('online','in_person')),
  topic_key TEXT, topic_other TEXT, note TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL, contact_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  calendar_id TEXT, calendar_event_id TEXT, calendar_failed_at TEXT, calendar_error TEXT, created_at TEXT NOT NULL,
  CHECK ("end" > start));
CREATE INDEX bookings_tutor_time ON bookings(tutor_id, start);
CREATE TABLE booking_holds (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), start TEXT NOT NULL, "end" TEXT NOT NULL, request TEXT NOT NULL,
  file_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','expired')),
  booking_id INTEGER REFERENCES bookings(id),
  CHECK ("end" > start));
CREATE INDEX booking_holds_tutor_time ON booking_holds(tutor_id, start);
CREATE TABLE charges (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  student_id INTEGER NOT NULL REFERENCES students(id), amount_agorot INTEGER NOT NULL CHECK (amount_agorot > 0),
  status TEXT NOT NULL DEFAULT 'owed' CHECK (status IN ('owed','claimed','paid','cancelled')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`,
  },
  {
    version: 7,
    name: 'jobs',
    sql: `
CREATE TABLE jobs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
  student_id INTEGER REFERENCES students(id), payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0), run_after TEXT NOT NULL, lease_until TEXT,
  last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX jobs_due ON jobs(state, run_after);
`,
  },
  {
    version: 8,
    name: 'reports',
    sql: `
CREATE TABLE lesson_reports (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  student_id INTEGER NOT NULL REFERENCES students(id), tutor_id INTEGER NOT NULL REFERENCES tutors(id),
  note TEXT NOT NULL DEFAULT '', pdf_size INTEGER NOT NULL CHECK (pdf_size > 0), pdf_sha256 TEXT NOT NULL,
  notes_file_id INTEGER REFERENCES drive_files(id), created_at TEXT NOT NULL);
CREATE INDEX lesson_reports_student ON lesson_reports(student_id);
CREATE TABLE report_uploads (report_id INTEGER PRIMARY KEY REFERENCES lesson_reports(id), bytes BLOB NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE report_prompts (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), sent_at TEXT NOT NULL);
`,
  },
  {
    version: 9,
    name: 'library',
    sql: `
CREATE TABLE library_items (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('homework','game')),
  slot TEXT NOT NULL UNIQUE, made_for_student_id INTEGER REFERENCES students(id),
  made_for_booking_id INTEGER REFERENCES bookings(id), made_for_report_id INTEGER REFERENCES lesson_reports(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','dismissed','dropped')), created_at TEXT NOT NULL);
CREATE TABLE library_versions (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES library_items(id),
  version INTEGER NOT NULL CHECK (version >= 1), file_id INTEGER NOT NULL UNIQUE REFERENCES drive_files(id),
  sha256 TEXT NOT NULL, title TEXT NOT NULL, tags TEXT NOT NULL, question_count INTEGER, solutions_file_id INTEGER REFERENCES drive_files(id),
  saved_by_tutor_id INTEGER REFERENCES tutors(id), approved_by_tutor_id INTEGER REFERENCES tutors(id),
  approved_by_system INTEGER NOT NULL DEFAULT 0 CHECK (approved_by_system IN (0,1)), approved_at TEXT, created_at TEXT NOT NULL,
  UNIQUE (item_id, version),
  CHECK ((approved_at IS NULL AND approved_by_tutor_id IS NULL AND approved_by_system = 0)
      OR (approved_at IS NOT NULL AND (approved_by_tutor_id IS NULL) = (approved_by_system = 1))));
CREATE TRIGGER library_versions_immutable BEFORE UPDATE ON library_versions
  WHEN NEW.item_id IS NOT OLD.item_id OR NEW.version IS NOT OLD.version OR NEW.file_id IS NOT OLD.file_id
    OR NEW.sha256 IS NOT OLD.sha256 OR NEW.title IS NOT OLD.title OR NEW.tags IS NOT OLD.tags
    OR NEW.question_count IS NOT OLD.question_count OR OLD.approved_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'library versions are immutable'); END;
CREATE TRIGGER library_versions_no_delete BEFORE DELETE ON library_versions
  BEGIN SELECT RAISE(ABORT, 'library versions are immutable'); END;
CREATE TABLE game_copies (sha256 TEXT PRIMARY KEY, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE practice_notices (id INTEGER PRIMARY KEY, slot TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('game-dropped','homework-dropped')), student_id INTEGER NOT NULL REFERENCES students(id),
  report_id INTEGER REFERENCES lesson_reports(id), node_key TEXT, created_at TEXT NOT NULL,
  dismissed_at TEXT, dismissed_by INTEGER REFERENCES tutors(id));
`,
  },
  {
    version: 10,
    name: 'practice',
    sql: `
CREATE TABLE assignments (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id),
  version_id INTEGER NOT NULL REFERENCES library_versions(id), report_id INTEGER REFERENCES lesson_reports(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','marked','passed')),
  assigned_at TEXT NOT NULL, submitted_at TEXT, marked_at TEXT, UNIQUE (student_id, version_id));
CREATE INDEX assignments_student ON assignments(student_id, assigned_at);
CREATE TABLE answer_files (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL REFERENCES assignments(id),
  question_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK (seq >= 1), file_id INTEGER NOT NULL UNIQUE REFERENCES drive_files(id),
  added_at TEXT NOT NULL, removed_at TEXT, UNIQUE (assignment_id, question_id, seq));
CREATE TABLE homework_marks (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL REFERENCES assignments(id),
  question_id TEXT NOT NULL, mark TEXT NOT NULL CHECK (mark IN ('correct','partly','wrong')), comment TEXT NOT NULL DEFAULT '',
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), at TEXT NOT NULL);
CREATE INDEX homework_marks_assignment ON homework_marks(assignment_id, question_id, id);
CREATE TABLE game_plays (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL REFERENCES assignments(id),
  state TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT);
CREATE TABLE game_results (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL REFERENCES assignments(id),
  play_id INTEGER NOT NULL UNIQUE REFERENCES game_plays(id), correct INTEGER NOT NULL, total INTEGER NOT NULL CHECK (total > 0),
  passed INTEGER NOT NULL CHECK (passed IN (0,1)), at TEXT NOT NULL, CHECK (correct BETWEEN 0 AND total));
`,
  },
  {
    version: 11,
    name: 'payments',
    sql: `
ALTER TABLE charges ADD COLUMN claimed_at TEXT;
ALTER TABLE charges ADD COLUMN declined_at TEXT;
ALTER TABLE charges ADD COLUMN paid_at TEXT;
ALTER TABLE charges ADD COLUMN settled_by_tutor_id INTEGER REFERENCES tutors(id);
`,
  },
  {
    version: 12,
    name: 'reminders',
    sql: `
CREATE TABLE reminders (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('before-lesson')), status TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
  detail TEXT, at TEXT NOT NULL, UNIQUE (booking_id, kind));
`,
  },
  {
    // A past lesson the import brings in only so its unpaid charge keeps its date: history, never reported or reminded.
    version: 13,
    name: 'history-only',
    sql: `
ALTER TABLE bookings ADD COLUMN history_only INTEGER NOT NULL DEFAULT 0 CHECK (history_only IN (0,1));
`,
  },
  {
    // What the lesson agent has to hear about: a booked lesson or a filed report, each once.
    version: 14,
    name: 'agent-events',
    sql: `
CREATE TABLE agent_events (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('booked','report')),
  student_id INTEGER NOT NULL REFERENCES students(id), booking_id INTEGER NOT NULL REFERENCES bookings(id),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','sent','done','failed','dropped')),
  created_at TEXT NOT NULL, sent_at TEXT, ended_at TEXT, reason TEXT);
CREATE INDEX agent_events_state ON agent_events(state, id);
`,
  },
  {
    // How a lesson was paid. NULL: nobody said, as for every payment before this column.
    version: 15,
    name: 'pay-method',
    sql: `
ALTER TABLE charges ADD COLUMN method TEXT CHECK (method IN ('paybox','bit','cash'));
`,
  },
]);
