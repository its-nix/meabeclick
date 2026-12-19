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
  actor_tutor_id INTEGER REFERENCES tutors(id), ref TEXT, at TEXT NOT NULL);
CREATE INDEX tree_events_student ON tree_events(student_id, at, id);
CREATE TRIGGER tree_events_no_update BEFORE UPDATE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
CREATE TRIGGER tree_events_no_delete BEFORE DELETE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
`,
  },
]);
