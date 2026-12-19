/**
 * The site database in SQLite. Uses the built-in node:sqlite (Node 22+), so
 * there is nothing to compile on the server.
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { singleton } from './singleton.ts';
import { migrate } from './migrations/index.ts';

export type StudentRow = {
  code: string;
  name: string;
  subject: string | null;
  level: string | null;
  student_pin: string;
  parent_pin: string;
  phone: string | null;
  password: string | null;
  created_at: string;
};

export type LessonRow = {
  id: number;
  slug: string;
  student: string;
  subject: string | null;
  level: string | null;
  topic: string | null;
  title: string | null;
  context: string | null;
  at: string;
  lesson_at: string | null;
  status: string;
  problem: string | null;
  homework: string | null;
};

export type BookingRow = {
  id: number;
  name: string;
  subject: string | null;
  level: string | null;
  topic: string | null;
  phone: string | null;
  start: string;
  end: string;
  duration: number | null;
  at: string;
  status: string;
};

export type CalendarFailureRow = {
  id: number;
  name: string;
  start: string;
  message: string | null;
  at: string;
  resolved: number;
};

// Honors DB_PATH when set (existing deployment and the test harness both set
// it); otherwise derives the path from DATA_DIR, falling back to './data'.
const DB_PATH = process.env.DB_PATH || join(process.env.DATA_DIR ?? './data', 'results.db');
mkdirSync(dirname(DB_PATH), { recursive: true });

function parseBookingInstant(value: unknown) {
  if (typeof value !== 'string') return null;
  const iso = /^((?:\d{4}|[+-]\d{6})-\d\d-\d\d)[T\x09-\x0d ]*(?:(\d\d:\d\d(?::\d\d)?)(?:\.(\d+))?\s*(Z|[+-]\d\d:?\d\d)?)?$/i.exec(value.trim());
  if (!iso) return null;
  const [, date, time = '00:00:00', fraction = '', zone = 'Z'] = iso;
  // SQLite treats 24:mm:ss as the corresponding time on the next day.
  const nextDay = time.startsWith('24:');
  const clock = nextDay ? '00' + time.slice(2) : time;
  const ms = Date.parse(date + 'T' + clock + zone) + (nextDay ? 86_400_000 : 0);
  if (!Number.isFinite(new Date(ms).getTime())) return null;
  return { ms, fraction: fraction.replace(/0+$/, '') };
}

export function bookingIso(value: string): string | null {
  const instant = parseBookingInstant(value);
  if (!instant) return null;
  return new Date(instant.ms).toISOString().replace('.000Z', '.' + instant.fraction.padEnd(3, '0') + 'Z');
}

export function bookingInterval(start: string, end: string) {
  const first = parseBookingInstant(start), last = parseBookingInstant(end);
  if (!first || !last) return { ms: NaN, wholeMilliseconds: false };
  const firstTail = first.fraction.slice(3), lastTail = last.fraction.slice(3);
  const integerMs = last.ms - first.ms
    + Number(last.fraction.slice(0, 3).padEnd(3, '0')) - Number(first.fraction.slice(0, 3).padEnd(3, '0'));
  // Compare the digits before conversion: even a difference too small for
  // Number to display prevents storing an exact millisecond end after a move.
  const remainder = Number('0.' + lastTail) - Number('0.' + firstTail);
  return { ms: integerMs + remainder, wholeMilliseconds: firstTail === lastTail && Number.isSafeInteger(integerMs) };
}

// Sort by UTC second, then by the original fractional digits.
export function bookingInstant(value: unknown): string | null {
  const instant = parseBookingInstant(value);
  if (!instant) return null;
  // Bias by the JS Date epoch limit so fixed-width seconds sort across year zero.
  const seconds = String(instant.ms / 1000 + 8_640_000_000_000).padStart(14, '0');
  return seconds + '.' + instant.fraction;
}

// Wrapped in singleton() so Vite HMR re-evaluating this module in dev cannot
// open a second DatabaseSync handle against the same file.
// Migrations run inside the singleton factory, not in the server's startup
// code (startup.ts), because unit tests import this module directly and never
// run startup — running them there would leave every test on an unmigrated
// database.
const db = singleton('db', () => {
  const handle = new DatabaseSync(DB_PATH);
  // Another process reading the file (backup, metrics, the deploy's lesson
  // check) blocks a COMMIT for a moment. SQLite's default is to fail at once
  // with "database is locked"; wait for the reader instead.
  handle.exec('PRAGMA busy_timeout = 2000');
  handle.function('booking_instant', { deterministic: true }, bookingInstant);
  // SQLite ignores FOREIGN KEY declarations unless this is on, per
  // connection. Without it every constraint in 001_entities.sql is a comment.
  handle.exec(`PRAGMA foreign_keys = ON`);
  migrate(handle);
  return handle;
});

/** The shared connection, for src/lib/server/entities.ts. A function rather
 *  than the binding itself so importers cannot capture a handle from before
 *  migrate() ran. */
export function handle(): DatabaseSync {
  return db;
}

/* Depth counter for inTransaction(), below. Module-level rather than a
   parameter because callers (enrollFromBooking, its tests) have no reason
   to know or pass along whether they're already inside one — the whole
   point of re-entrancy safety is that a caller can wrap its own writes in
   inTransaction() without caring whether it's called directly or from
   inside another inTransaction() call further up the stack. */
let txDepth = 0;

/**
 * Runs `fn` inside a SQLite transaction: BEGIN, then COMMIT on success or
 * ROLLBACK on a throw — the original error is always rethrown, never
 * swallowed or wrapped, so a caller's try/catch sees exactly what `fn`
 * threw. That promise holds even if the ROLLBACK itself throws (reachable:
 * an error that already auto-rolled-back the transaction — SQLITE_FULL,
 * some SQLITE_IOERR — leaves ROLLBACK to throw "cannot rollback - no
 * transaction is active") — that failure is logged, never rethrown in
 * place of the original.
 *
 * Re-entrancy safe: node:sqlite (like SQLite itself) rejects a nested
 * BEGIN, so only the OUTERMOST call actually issues BEGIN/COMMIT/ROLLBACK.
 * A call made while one is already open just runs `fn` and lets the
 * outermost call decide the outcome — if the OUTER call also throws, an
 * inner call's writes are rolled back with everything else even though the
 * inner call itself returned normally.
 *
 * No savepoints: there is no per-nesting-level rollback. If an outer call's
 * body catches and swallows an inner call's throw, the inner write still
 * commits along with the rest of the outer transaction — nesting only
 * changes who issues BEGIN/COMMIT/ROLLBACK, not what can be undone. No
 * caller does this today (enrollFromBooking never nests), so this is latent
 * rather than exercised — verified by probe, not by a caller hitting it.
 *
 * Deliberately synchronous: node:sqlite's API is sync, and callers on the
 * booking path (src/lib/server/enroll.ts) depend on nothing here ever
 * yielding the event loop mid-flow.
 */
export function inTransaction<T>(fn: () => T, mode: 'deferred' | 'immediate' = 'deferred'): T {
  const isOutermost = txDepth === 0;
  if (isOutermost) db.exec(mode === 'immediate' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  txDepth++;
  let result: T;
  try {
    result = fn();
    if (isOutermost) db.exec('COMMIT');
  } catch (err) {
    if (isOutermost) {
      afterCommitQueue.length = 0;
      // The outer scope attempts rollback even if SQLite already rolled back.
      try {
        db.exec('ROLLBACK');
      } catch (rollbackErr) {
        try { console.error('[db] ROLLBACK failed:', rollbackErr); }
        catch { /* Logging must never replace the original transaction error. */ }
      }
    }
    throw err;
  } finally {
    txDepth--;
  }
  // Only once the depth is back to zero, so a hook's own writes are not nested.
  if (isOutermost) flushAfterCommit();
  return result;
}

/* Work queued by afterCommit() while an inTransaction() is open. Cleared on
   any rollback, including a failed COMMIT. */
const afterCommitQueue: (() => void)[] = [];

function flushAfterCommit(): void {
  while (afterCommitQueue.length) {
    const hook = afterCommitQueue.shift()!;
    try { hook(); }
    catch (err) {
      // The transaction already committed; a hook can never make it throw.
      try { console.error('[db] after-commit hook failed:', (err as Error)?.message ?? err); }
      catch { /* logging must not throw */ }
    }
  }
}

/**
 * Runs `fn` after the outermost inTransaction() commits, or now when none is
 * open. Dropped if that transaction rolls back. For derived writes (the student
 * memory) that must never share a fate with — or be able to end — the caller's
 * transaction. A throw from a deferred hook is logged, never rethrown; a throw
 * from an immediate call reaches the caller.
 */
export function afterCommit(fn: () => void): void {
  if (txDepth > 0) afterCommitQueue.push(fn);
  else fn();
}

db.exec(`
  -- Generated lessons. Lives here rather than in localStorage so the tutor,
  -- student and parent dashboards can all read the same rows.
  CREATE TABLE IF NOT EXISTS lessons (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    slug      TEXT UNIQUE NOT NULL,
    student   TEXT NOT NULL,
    subject   TEXT,
    level     TEXT,
    topic     TEXT,
    title     TEXT,
    context   TEXT,          -- gradeContext: which grade, what is assumed
    at        TEXT NOT NULL,
    lesson_at TEXT,          -- when the lesson itself happens
    status    TEXT NOT NULL, -- generating | ready | held | failed
    problem   TEXT,          -- why it was held or failed
    homework  TEXT           -- JSON array
  );
  CREATE INDEX IF NOT EXISTS idx_lessons_student ON lessons(student, at DESC);

  -- Lessons parents booked through the site. Without this the booking exists
  -- only in an email, and the same hour stays on offer to the next parent.
  CREATE TABLE IF NOT EXISTS bookings (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    name     TEXT NOT NULL,
    subject  TEXT,
    level    TEXT,
    topic    TEXT,
    phone    TEXT,
    start    TEXT NOT NULL,   -- ISO
    end      TEXT NOT NULL,   -- ISO
    duration INTEGER,
    at       TEXT NOT NULL,   -- when it was booked
    status   TEXT NOT NULL DEFAULT 'confirmed'
  );
  CREATE INDEX IF NOT EXISTS idx_bookings_start ON bookings(start);

  -- One row per student: the code that appears in their link, plus the two
  -- access codes. Lives on the server so any device can check them — the old
  -- parent PINs sat in one browser's localStorage and worked nowhere else.
  CREATE TABLE IF NOT EXISTS students (
    code        TEXT PRIMARY KEY,   -- the name in English, used in ?s=<code>
    name        TEXT NOT NULL,      -- Hebrew display name
    subject     TEXT,
    level       TEXT,
    student_pin TEXT NOT NULL,
    parent_pin  TEXT NOT NULL,
    phone       TEXT,               -- how a returning booker is recognised
    created_at  TEXT NOT NULL
  );
`);

/* Added after the table shipped, so bring existing databases along. */
try { db.exec(`ALTER TABLE students ADD COLUMN phone TEXT`); } catch { /* already there */ }

/* Lets a returning parent identify themselves by name+password instead of
   phone (a phone can belong to either parent, so it isn't a reliable match
   across bookings). Chosen by the parent, stored as-is like the PINs above —
   same low-security-by-design tradeoff, made explicitly so the tutor can
   read it back to a parent who forgot it. Existing rows predate this column;
   their old student_pin becomes their password so nobody is locked out. */
try { db.exec(`ALTER TABLE students ADD COLUMN password TEXT`); } catch { /* already there */ }
db.exec(`UPDATE students SET password = student_pin WHERE password IS NULL`);

/* Statements are prepared per call rather than held at module scope:
   node:sqlite finalizes a long-lived StatementSync out from under you, which
   surfaces later as "statement has been finalized" on a previously fine
   handle. At this volume the prepare cost is irrelevant. */

/* ── Lessons ──────────────────────────────────────────────────── */

export interface LessonSummary {
  slug: string;
  student: string;
  subject: string | null;
  level: string | null;
  topic: string | null;
  title: string | null;
  context: string | null;
  at: string;
  lessonAt: string | null;
  status: string;
  problem: string | null;
  homework: unknown[];
}

/** `student` omitted → every lesson, for the tutor dashboard. */
export function readLessons(student?: string): LessonSummary[] {
  const rows = student
    ? db.prepare(`SELECT * FROM lessons WHERE student=? ORDER BY at DESC LIMIT 50`).all(student) as LessonRow[]
    : db.prepare(`SELECT * FROM lessons ORDER BY at DESC LIMIT 200`).all() as LessonRow[];

  return summarizeLessons(rows);
}

function summarizeLessons(rows: LessonRow[]): LessonSummary[] {
  return rows.map(r => ({
    slug: r.slug, student: r.student, subject: r.subject, level: r.level,
    topic: r.topic, title: r.title, context: r.context,
    at: r.at, lessonAt: r.lesson_at, status: r.status, problem: r.problem,
    homework: safeArr(r.homework),
  }));
}

function safeArr(s: unknown): unknown[] { try { const a = JSON.parse(s as string); return Array.isArray(a) ? a : []; } catch { return []; } }


/** Records that a booking's calendar write failed, for the dashboard to
 *  surface — see migration 059 for the table definition. */
export function flagCalendarFailure(booking: { name: string; start: string }, message: unknown, teacherId: number | null = null): void {
  db.prepare(`
    INSERT INTO calendar_failures (name, start, message, at, teacher_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(booking.name, booking.start, String(message ?? '').slice(0, 300), new Date().toISOString(), teacherId);
}

export function listUnresolvedCalendarFailures(teacherId: number | null = null): CalendarFailureRow[] {
  return db.prepare(`
    SELECT id, name, start, message, at FROM calendar_failures
    WHERE resolved = 0 AND (? IS NULL OR teacher_id = ?) ORDER BY at DESC
  `).all(teacherId, teacherId) as CalendarFailureRow[];
}

export function resolveCalendarFailure(id: number | bigint): boolean {
  return db.prepare(`UPDATE calendar_failures SET resolved = 1 WHERE id = ?`).run(id).changes > 0;
}


/* ── Students and their access codes ──────────────────────────────
   The tutor has to be able to read a code out loud to a parent, so these are
   stored as-is rather than hashed. They guard homework and progress notes,
   not money — and the whole list sits behind the tutor's own login. */

const newPin = (): string => String(Math.floor(1000 + Math.random() * 9000));

export interface CreateStudentInput {
  code: string;
  name: string;
  subject?: string | null;
  level?: string | null;
  phone?: string | null;
  password?: string | null;
}

export function createStudent({ code, name, subject, level, phone, password }: CreateStudentInput): StudentRow {
  const row: StudentRow = {
    code, name,
    subject: subject ?? null,
    level: level ?? null,
    student_pin: newPin(),
    parent_pin: newPin(),
    phone: phone ?? null,
    password: password || null,
    created_at: new Date().toISOString(),
  };
  db.prepare(`
    INSERT INTO students (code, name, subject, level, student_pin, parent_pin, phone, password, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(row.code, row.name, row.subject, row.level,
         row.student_pin, row.parent_pin, row.phone, row.password, row.created_at);
  return row;
}

const normalizeName = (name: unknown): string => String(name ?? '').trim().replace(/\s+/g, ' ');




export function listStudents(): StudentRow[] {
  return db.prepare(`SELECT * FROM students ORDER BY created_at`).all() as StudentRow[];
}

export function getStudent(code: string): StudentRow | null {
  return (db.prepare(`SELECT * FROM students WHERE code = ?`).get(code) as StudentRow | undefined) ?? null;
}



export function deleteStudent(code: string): boolean {
  return db.prepare(`DELETE FROM students WHERE code = ?`).run(code).changes > 0;
}
