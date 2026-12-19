// Builds an invented old database (the pre-cutover schema, only the columns the import reads). Not a test file.
import { DatabaseSync } from 'node:sqlite';

export const NOW = new Date('2026-12-19T10:00:00.000Z');

const SCHEMA = `
CREATE TABLE teachers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, active INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL DEFAULT 'tutor' CHECK (role IN ('owner','tutor')), calendar_id TEXT, busy_ics TEXT, teaching_hours TEXT,
  availability_source TEXT NOT NULL DEFAULT 'hours' CHECK (availability_source IN ('hours','calendar')), meet_url TEXT);
CREATE TABLE accounts (id INTEGER PRIMARY KEY, email TEXT, phone TEXT, is_self INTEGER NOT NULL DEFAULT 0);
CREATE TABLE google_identities (subject TEXT PRIMARY KEY, scope_kind TEXT NOT NULL CHECK (scope_kind IN ('account','student')),
  scope_id INTEGER NOT NULL, email TEXT NOT NULL, provisional INTEGER NOT NULL DEFAULT 0, UNIQUE (scope_kind, scope_id));
CREATE TABLE students_v2 (id INTEGER PRIMARY KEY, name TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id));
CREATE TABLE learner_intake (student_id INTEGER PRIMARY KEY REFERENCES students_v2(id), grade TEXT,
  bagrut_units INTEGER CHECK (bagrut_units IS NULL OR bagrut_units IN (3,4,5)));
CREATE TABLE enrollments (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_v2(id), subject TEXT NOT NULL,
  level TEXT, teacher_id INTEGER REFERENCES teachers(id));
CREATE TABLE bookings_v2 (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_v2(id), start TEXT NOT NULL,
  "end" TEXT NOT NULL, duration INTEGER, status TEXT NOT NULL DEFAULT 'confirmed', mode TEXT CHECK (mode IN ('online','in_person')),
  teacher_id INTEGER REFERENCES teachers(id), calendar_event_id TEXT, event_calendar_id TEXT);
CREATE TABLE payments (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_v2(id),
  booking_id INTEGER REFERENCES bookings_v2(id), date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('single','double','triple')),
  amount_agorot INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('owed','paid','void')), claimed_at TEXT);
CREATE TABLE plans (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_v2(id),
  enrollment_id INTEGER NOT NULL UNIQUE REFERENCES enrollments(id), template_id TEXT NOT NULL);
CREATE TABLE plan_nodes (id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id), key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('topic','branch','skill')), visibility TEXT NOT NULL DEFAULT 'active');
CREATE TABLE plan_events (id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id), node_id INTEGER REFERENCES plan_nodes(id),
  type TEXT NOT NULL, status TEXT, corrects INTEGER REFERENCES plan_events(id), at TEXT NOT NULL);
`;

/** Every invented name, email and phone below: none may appear in the import's output. */
export const PII = [
  'Owner Testname', 'Tali Testname', 'Old Testname', 'Nomail Testname', 'Dana Testname', 'Noa Testname', 'Yoni Testname',
  'owner@example.com', 'tutor@example.com', 'old@example.com', 'parent@example.com', 'family2@example.com',
  'kid@example.com', 'family2-google@example.com', '0500000000', '0500000001',
  'https://example.com/ical/owner-1.ics', 'https://example.com/ical/owner-2.ics', 'https://meet.google.com/abc-defg-hij',
  'Testname', 'Dana', 'Noa', 'Yoni',
];

export const BUSY_ICS = ['https://example.com/ical/owner-1.ics', 'https://example.com/ical/owner-2.ics'];
export const MEET_URL = 'https://meet.google.com/abc-defg-hij';
export const HOURS = { 0: ['09:00', '20:00'], 2: ['10:00', '18:00'] };

/**
 * The default old database. Old ids: teachers 1 owner, 2 tutor, 3 inactive, 4 active without an email;
 * students 1 Dana (grade 7, math-7 plan) and 2 Noa (grade 4), siblings on account 1; student 3 Yoni (grade 11, 4 units,
 * own Google email) on account 2. Bookings: 1 future paid, 2 future claimed, 3 past owed, 4 future cancelled (void
 * payment), 6 past paid. Payment 5 is a manual owed lesson with no booking, dated 2026-12-10.
 * `spec.extra(db)` runs after the defaults, for a test's own rows.
 */
export function oldDatabase(spec = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  run(`INSERT INTO teachers (id, name, email, active, role, calendar_id, busy_ics, teaching_hours, availability_source, meet_url)
    VALUES (1, 'Owner Testname', ' Owner@Example.com ', 1, 'owner', 'lessons-owner@group.calendar.google.com', ?, ?, 'calendar', ?)`,
  `${BUSY_ICS[0]}\n  \n${BUSY_ICS[1]}\n`, JSON.stringify(HOURS), MEET_URL);
  run(`INSERT INTO teachers (id, name, email, active, role) VALUES (2, 'Tali Testname', 'tutor@example.com', 1, 'tutor')`);
  run(`INSERT INTO teachers (id, name, email, active, role) VALUES (3, 'Old Testname', 'old@example.com', 0, 'tutor')`);
  run(`INSERT INTO teachers (id, name, email, active, role) VALUES (4, 'Nomail Testname', NULL, 1, 'tutor')`);

  run(`INSERT INTO accounts (id, email, phone) VALUES (1, 'parent@example.com', '0500000000')`);
  run(`INSERT INTO accounts (id, email, phone) VALUES (2, 'family2@example.com', '0500000001')`);
  run(`INSERT INTO students_v2 (id, name, account_id) VALUES (1, 'Dana Testname', 1), (2, 'Noa Testname', 1), (3, 'Yoni Testname', 2)`);
  run(`INSERT INTO learner_intake (student_id, grade, bagrut_units) VALUES (1, 'ז', NULL), (2, 'כיתה ד׳', NULL), (3, 'יא', 4)`);
  run(`INSERT INTO google_identities (subject, scope_kind, scope_id, email, provisional) VALUES
    ('g-1', 'student', 3, 'kid@example.com', 0), ('g-2', 'account', 2, 'family2-google@example.com', 0)`);
  run(`INSERT INTO enrollments (id, student_id, subject, level, teacher_id) VALUES
    (1, 1, 'math', NULL, 2), (2, 2, 'math', NULL, 2), (3, 3, 'math', '4 יח', 1)`);

  run(`INSERT INTO plans (id, student_id, enrollment_id, template_id) VALUES (1, 1, 1, 'math-7')`);
  run(`INSERT INTO plan_nodes (id, plan_id, key, kind, visibility) VALUES
    (1, 1, 'num.powers', 'topic', 'active'),
    (2, 1, 'num.powers.natural', 'skill', 'active'),
    (3, 1, 'num.powers.sqrt', 'skill', 'active'),
    (4, 1, 'num.powers.order', 'skill', 'hidden'),
    (5, 1, 'num.signed.concept', 'skill', 'active'),
    (6, 1, 'num.signed.addsub', 'skill', 'active')`);
  run(`INSERT INTO plan_events (id, plan_id, node_id, type, status, corrects, at) VALUES
    (1, 1, 2, 'status', 'with_help', NULL, '2026-11-01T10:00:00.000Z'),
    (2, 1, 2, 'status', 'independent', NULL, '2026-11-08T10:00:00.000Z'),
    (3, 1, 3, 'status', 'needs_review', NULL, '2026-11-08T10:00:00.000Z'),
    (4, 1, 4, 'status', 'independent', NULL, '2026-11-08T10:00:00.000Z'),
    (5, 1, 5, 'status', 'independent', NULL, '2026-11-10T10:00:00.000Z'),
    (6, 1, 5, 'status', 'guided', 5, '2026-11-12T10:00:00.000Z'),
    (7, 1, 6, 'status', 'not_checked', NULL, '2026-11-12T10:00:00.000Z'),
    (8, 1, NULL, 'goal', NULL, NULL, '2026-11-12T10:00:00.000Z'),
    (9, 1, 1, 'status', 'independent', NULL, '2026-11-12T10:00:00.000Z')`);

  run(`INSERT INTO bookings_v2 (id, student_id, start, "end", duration, status, mode, teacher_id, calendar_event_id, event_calendar_id) VALUES
    (1, 1, '2026-12-22T15:00:00.000Z', '2026-12-22T16:30:00.000Z', 90, 'confirmed', 'online', 2, 'evt-1', 'lessons-tutor@group.calendar.google.com'),
    (2, 3, '2026-12-23T16:00:00.000Z', '2026-12-23T16:45:00.000Z', 45, 'confirmed', NULL, 1, 'evt-2', NULL),
    (3, 2, '2026-12-15T15:00:00.000Z', '2026-12-15T16:30:00.000Z', 90, 'confirmed', 'in_person', 2, NULL, NULL),
    (4, 1, '2026-12-24T15:00:00.000Z', '2026-12-24T16:30:00.000Z', 90, 'cancelled', 'online', 2, NULL, NULL),
    (6, 1, '2026-12-01T15:00:00.000Z', '2026-12-01T16:30:00.000Z', 90, 'confirmed', 'online', 2, NULL, NULL)`);
  run(`INSERT INTO payments (id, student_id, booking_id, date, kind, amount_agorot, status, claimed_at) VALUES
    (1, 1, 1, '2026-12-22', 'double', 18000, 'paid', NULL),
    (2, 3, 2, '2026-12-23', 'single', 12000, 'owed', '2026-12-18T09:00:00.000Z'),
    (3, 2, 3, '2026-12-15', 'double', 18000, 'owed', NULL),
    (4, 1, 4, '2026-12-24', 'double', 18000, 'void', NULL),
    (5, 2, NULL, '2026-12-10', 'double', 17000, 'owed', NULL),
    (6, 1, 6, '2026-12-01', 'double', 18000, 'paid', NULL)`);
  spec.extra?.(db);
  return db;
}

/** Σ of the old payments with status 'owed'. */
export const sourceOwed = db => Number(db.prepare("SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM payments WHERE status = 'owed'").get().n);
