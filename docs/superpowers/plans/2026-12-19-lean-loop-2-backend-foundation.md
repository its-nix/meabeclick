# Lean loop plan 2: new backend foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inside the Next.js app: a new SQLite database, student accounts with up to two emails and a payer, sign-in (Google, or a link sent by email), and the tree engine that turns a student's events into colors and hints.

**Architecture:** Server modules under `frontend/lib/server/` hold all logic. Each takes its `DatabaseSync` and clock as arguments, so `node --test` loads them with no Next.js runtime. The tree color rules are a pure function in `frontend/lib/tree/colors.ts`, next to plan 1's format, so the tree view in plan 6 can reuse it. The HTTP layer has two parts:
- handlers built from injected dependencies, using web-standard `Request` → `Response`, unit-tested with fakes;
- thin `route.ts` files and small pages under new paths (`/signin…`, `/signout`, `/student`, `/tutor`), which do not touch the old app's routes.

**Tech Stack:** TypeScript run by Node's type stripping (Node ≥ 22.18), `node:sqlite`, `node:test`, Next.js 16 route handlers, `jose` (Google ID-token check), `nodemailer` (Gmail SMTP).

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`: "A student's tree", "Accounts and sign-in", "Where data lives". Roadmap row 2: `docs/superpowers/plans/2026-12-19-lean-loop-roadmap.md`. Plan 1's format: `frontend/lib/tree/master.ts`.

## Global Constraints

**Runtime and code style**
- Node ≥ 22.18. Files must run under type stripping:
  - no `enum`, no `namespace`, no constructor parameter properties;
  - relative imports end in `.ts`;
  - no `@/` alias inside `frontend/lib/server/**` or `frontend/lib/tree/**`. Pages may use it.

**Dependencies**
- Add exactly two runtime dependencies, both to `frontend/package.json`, at the root's versions: `"jose": "^6.2.15"` and `"nodemailer": "10.2.1"`.
- Add `@types/nodemailer` as a dev dependency only if `tsc` needs it.

**Database**
- The new database is its own file: `MEABECLICK_DB_PATH`, else `${DATA_DIR ?? './data'}/meabeclick.db`.
- The old `results.db` is never opened.

**Files you must not touch**
- `src/**` and `templates/**`.
- Existing files under `frontend/app/**`. Only add the new folders `frontend/app/signin`, `frontend/app/signout`, `frontend/app/student` and `frontend/app/tutor`.
- The old backend stays live until plan 7.

**Data and copy**
- No real people in tests or fixtures. Use `@example.com` emails and invented names.
- Hebrew a person reads follows `frontend/VOICE.md`. The copy in this plan has already been written to it.

**Tree rules (spec, verbatim where quoted)**
- "A topic's color is a summary of its skills: red if any skill is red, else yellow if any is yellow, else green if every non-gray skill is green, else white; gray if all its skills are gray."
- "A mark on a node applies to all its parts … except parts that are gray for this student."
- "Green also spreads down the `needs` links … it never overwrites a red."
- "Red and yellow do not spread along `needs`. Red puts a 'worth checking' hint on the nodes the red node builds on."
- Roadmap row 2: "for hints and green spread, a needed topic that is gray for the student's level is ignored".
- "Append-only history … The current color is the newest event per node … computed from events, not stored as separate truth."
- "When a grade changes … gray/white are recomputed; colors set by evidence are kept."
- "No student tree is created from an unsigned master."

**Accounts and sessions (spec, and the old backend's rules)**
- One account per student, with up to two emails.
- One email may belong to several students. Signing in with it shows a picker.
- Exactly one payer email per student.
- Session lifetimes:

  | Way in | Cookie | Server-side expiry |
  |---|---|---|
  | Google, tutor | persistent | 7 days |
  | Google, family | persistent | 180 days |
  | Any link the site sends, emailed sign-in link included | browser session only (no `Max-Age`) | 12 hours |

- Tutor sign-in is Google only. The allow-list is the `tutors` table (active rows only). The old password login is not carried over.

**Git**
- Work on branch `feat/lean-tutoring-loop`. Commit by path. Do not push. Never merge to `main`.

## Review Focus

1. **Mail scanners open sign-in links before the person does.** Outlook's Safe Links and similar tools fetch every link in an email. Opening the link must never use it up; only the button press does.
   → Task 8 test `a GET to the link confirmation is refused`.
   → Task 9 test `the link page never redeems the link`.
2. **Someone probes which emails have accounts.** The "send me a link" answer must be the same for a known and an unknown email.
   → Task 8 test `requesting a link answers the same for known and unknown emails`.
3. **A sibling's email.** An email on two students must reach a picker, and must never reach a student the email isn't on.
   → Task 8 tests `an email on two students goes to the picker` and `picking a student the email is not on is refused`.
4. **A session that outlives its right to exist.** If the email is removed from the student, or the tutor is deactivated, the session must stop working on the next request.
   → Task 5 tests `a session ends when its email leaves the student` and `a deactivated tutor's session does not read`.
5. **A Google account whose email Google doesn't vouch for.** A Google account made with a non-Gmail address can claim any email. It must not sign in to the family that owns that address.
   → Task 7 test `only a Gmail address or a Workspace account proves its email`.
   → Task 8 test `a Google account that does not prove its email cannot sign in`.

---

### Task 1: Database and migrations

**Files:**
- Create: `frontend/lib/server/db.ts`
- Create: `frontend/lib/server/migrations.ts`
- Test: `tests/unit/backend/db.test.mjs`

**Interfaces:**
- Produces:
  - `openDatabase(path: string, registry?: readonly Migration[]): DatabaseSync`. It applies these pragmas, then migrates: `foreign_keys = ON`, `journal_mode = WAL` (skipped for `:memory:`), `busy_timeout = 5000`.
  - `migrate(db: DatabaseSync, registry: readonly Migration[]): void`.
  - `inTransaction<T>(db: DatabaseSync, fn: () => T): T`. It uses `BEGIN IMMEDIATE`, and rolls back and rethrows on error.
  - `database(): DatabaseSync`. A memoized singleton at the path given in Global Constraints. It creates the directory.
  - In `migrations.ts`:
    - `interface Migration { version: number; name: string; sql: string }`;
    - `MIGRATIONS: readonly Migration[]`. Later tasks append to it.
- Migration 1 `core` creates these tables. Use the exact columns:

```sql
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
```

- [ ] **Step 1: Write the failing tests** in `tests/unit/backend/db.test.mjs`. Each one opens `:memory:`.
  - `migrations apply once and record their version`: `openDatabase(':memory:')`, then call `migrate(db, MIGRATIONS)` again. `SELECT version FROM schema_version` equals `[1]`, and the second run throws nothing.
  - `a registry with a repeated version is refused`: `migrate(db, [{version: 9, name: 'a', sql: ''}, {version: 9, name: 'b', sql: ''}])` throws `/version 9 .*twice/`.
  - `a failing migration leaves nothing behind`: the registry `[{version: 2, name: 'bad', sql: 'CREATE TABLE t (x); SELECT nope();'}]` throws. Afterwards table `t` does not exist and version 2 is not recorded.
  - `foreign keys are enforced`: inserting a `students` row with `tutor_id` 99 throws `/FOREIGN KEY/`.
  - `a student has at most two emails, one of them the payer`. Insert a tutor, a student and two emails. A third `INSERT` throws `/at most two emails/`. After deleting the non-payer row, inserting another row with `is_payer = 1` throws `/UNIQUE/`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/`
  Expected: FAIL. `db.ts` does not exist yet.
- [ ] **Step 3: Implement `db.ts` and `migrations.ts`** to the interfaces above. `schema_version(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`. Each migration and its version row go in one transaction.
- [ ] **Step 4: Run the tests**
  Run: the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/db.ts frontend/lib/server/migrations.ts tests/unit/backend/db.test.mjs
git commit -m "New backend: SQLite database and migrations" -- frontend/lib/server/db.ts frontend/lib/server/migrations.ts tests/unit/backend/db.test.mjs
```

### Task 2: Tree colors (pure)

**Files:**
- Create: `frontend/lib/tree/colors.ts`
- Create: `tests/unit/backend/tree-fixture.mjs` (shared fixture, not a test file)
- Test: `tests/unit/backend/colors.test.mjs`

**Interfaces:**
- Consumes: `MasterTree`, `MasterSkill`, `Level` from `frontend/lib/tree/master.ts`.
- Produces:

```ts
export type Color = 'gray' | 'white' | 'yellow' | 'red' | 'green';
export type MarkColor = 'white' | 'yellow' | 'red' | 'green';
export interface StudentScope { grade: number; levels: Level[] }           // levels is [] for grades 1–9
export interface TreeEvent { id: number; nodeKey: string; color: MarkColor; at: string } // at: Date#toISOString()
export type Cause = { kind: 'grade' } | { kind: 'event'; eventId: number } | { kind: 'spread'; eventId: number; fromTopic: string };
export interface SkillState { color: Color; cause: Cause }
export interface ComputedTree {
  skills: Record<string, SkillState>; topics: Record<string, Color>;
  hints: string[];          // topic keys, sorted
  unknownEvents: number[];  // ids of events whose nodeKey is not in the master
}
export function inScope(skill: MasterSkill, scope: StudentScope): boolean;
export function topicColor(skillColors: Color[]): Color;
export function computeTree(master: MasterTree, scope: StudentScope, events: TreeEvent[]): ComputedTree;
```

The rules the signatures don't settle. Each one marked *Ruling* is a builder's call:
- **`inScope`.** True if some placement has `grade ≤ 9 && grade ≤ scope.grade`, or has `grade ≥ 10 && scope.grade ≥ 10 && scope.levels.includes(level) && grade ≤ scope.grade`. Grades 1–6 need no band arithmetic: plan 1's validator makes every band skill list both grades of its band. An in-scope skill starts white, any other gray, both with cause `{kind:'grade'}`.
- **A topic is gray for the student** when none of its skills is in scope.
- **Event order.** Events apply in `(at, id)` order.
- **Topic event.** An event on a topic key sets every one of its skills that is in scope.
- **Skill event.** An event on a skill key sets that skill, even when it is out of scope. *Ruling:* explicit evidence about one skill wins over the grade rule.
- **Green spread.** It runs when an event turns its topic's `topicColor` from not-green to green. Walk `needs` transitively from that topic. Skip a topic that is gray for the student, and don't walk through it. In each topic reached, set skills whose current color is white or yellow to green, with cause `{kind:'spread', eventId, fromTopic}`. Red, gray and green skills are untouched. *Ruling:* the spec says spread reaches gray nodes; the roadmap rule removes gray topics; gray skills of reachable topics stay gray, per "one tap must never recolor skills from years ahead". *Ruling:* the walk continues past a red topic.
- **Hints** are computed from the final state. For every topic whose color is red, each **direct** `needs` topic that is not gray for the student and whose color is white or yellow gets a hint.

- [ ] **Step 1: Write the fixture** `tests/unit/backend/tree-fixture.mjs`. Export `fixture()`, which returns a signed-off master (`version: 1`, `reviewed: {by:'Test', date:'2026-12-19'}`, `strands` from `STRANDS`). Export `unsigned()`, which returns the same with `reviewed: null`. Topics, in order, as key (strand) needs → skills with placements:

  | Topic (strand) | Needs | Skills and placements |
  |---|---|---|
  | `num.band` (numbers) | — | `num.band.a` [3, 4] |
  | `alg.base` (algebra) | — | `alg.base.a` [7]; `alg.base.b` [7] |
  | `alg.mid` (algebra) | `alg.base` | `alg.mid.a` [8] |
  | `alg.top` (algebra) | `alg.mid` | `alg.top.a` [9]; `alg.top.b` [9] |
  | `geo.only` (geometry) | — | `geo.only.a` [8] |
  | `hs.five` (functions) | `geo.only` | `hs.five.a` [10/5] |
  | `hs.four` (functions) | `hs.five`, `alg.top` | `hs.four.a` [10/4, 10/5]; `hs.four.b` [11/5] |

  Also export `ev(id, nodeKey, color, day)`, which returns `{ id, nodeKey, color, at: \`2026-12-${String(day).padStart(2,'0')}T10:00:00.000Z\` }`.
- [ ] **Step 2: Write the failing tests** in `colors.test.mjs`. `S(grade, levels = [])` is the scope, `c(...)` is `computeTree(fixture(), …)`, and `skill(t, k)` is `t.skills[k].color`.
  - `a skill at or below the grade is white and above it gray`. With `c(S(8), [])`:
    - white: `alg.base.a`, `alg.mid.a`, `geo.only.a`, `num.band.a`;
    - gray: `alg.top.a`, `hs.four.a`;
    - `alg.base.a`'s cause is `{kind:'grade'}`.
  - `a band skill is white for both grades of its band`. `num.band.a` is white at `S(3)` and `S(4)`, and gray at `S(2)`.
  - `a high-school skill is white only at the student's level`. With `c(S(11,[4]), [])`:
    - white: `hs.four.a`, `alg.top.a`;
    - gray: `hs.four.b`, `hs.five.a`.
  - `a topic mark colors its skills but not its gray ones`. With `c(S(10,[4]), [ev(1,'hs.four','yellow',1)])`:
    - `hs.four.a` is yellow, with cause `{kind:'event', eventId:1}`;
    - `hs.four.b` is gray;
    - `topics['hs.four']` is `'yellow'`.
  - `the newest event decides`:
    - `[ev(1,'alg.base.a','red',1), ev(2,'alg.base','green',2)]` at `S(8)`: `alg.base.a` is green.
    - `[ev(1,'alg.base','green',1), ev(2,'alg.base.a','red',2)]`: `alg.base.a` is red and `alg.base.b` is green.
  - `events at the same time apply in id order`. With `[ev(2,'alg.base.a','red',1), ev(1,'alg.base.a','green',1)]`, `alg.base.a` is red.
  - `a topic's color summarizes its skills`. `topicColor` maps:

    | Skill colors | Topic color |
    |---|---|
    | `['red','green']` | `'red'` |
    | `['yellow','green']` | `'yellow'` |
    | `['green','gray']` | `'green'` |
    | `['green','white']` | `'white'` |
    | `['gray','gray']` | `'gray'` |
    | `['white']` | `'white'` |

  - `green spreads down needs and never over red`. With `c(S(9), [ev(1,'alg.base.a','red',1), ev(2,'alg.top','green',2)])`:
    - `alg.mid.a` has `{color:'green', cause:{kind:'spread', eventId:2, fromTopic:'alg.top'}}`;
    - `alg.base.b` is green;
    - `alg.base.a` is red.
  - `a skill event that completes its topic spreads green`. With `c(S(8), [ev(1,'alg.mid.a','green',1)])`, `alg.base.a` has cause `{kind:'spread', eventId:1, fromTopic:'alg.mid'}`.
  - `green does not spread into or through a topic gray for the level`. With `c(S(11,[4]), [ev(1,'hs.four','green',1)])`:
    - `hs.five.a` is gray;
    - `geo.only.a` is white;
    - `alg.top.a` and `alg.base.a` are green.
  - `a later event overrides a spread green`. With `c(S(8), [ev(1,'alg.mid.a','green',1), ev(2,'alg.base.a','red',2)])`, `alg.base.a` is red.
  - `a red topic hints at the topics it needs that are white or yellow`:
    - `c(S(9), [ev(1,'alg.top.a','red',1)]).hints` is `['alg.mid']`;
    - `c(S(9), [ev(1,'alg.mid','green',1), ev(2,'alg.top.a','red',2)]).hints` is `[]`;
    - `c(S(11,[4]), [ev(1,'hs.four.a','red',1)]).hints` is `['alg.top']`.
  - `a mark on one gray skill applies`. With `c(S(8), [ev(1,'alg.top.a','green',1)])`, `alg.top.a` is green.
  - `events for unknown keys are listed and not applied`. `c(S(8), [ev(7,'gone.key','green',1)]).unknownEvents` is `[7]`.
- [ ] **Step 3: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/colors.test.mjs`
  Expected: FAIL. `colors.ts` does not exist yet.
- [ ] **Step 4: Implement `colors.ts`** to the interface and rules above. Build key → skill and key → topic maps once per call.
- [ ] **Step 5: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add -- frontend/lib/tree/colors.ts tests/unit/backend/tree-fixture.mjs tests/unit/backend/colors.test.mjs
git commit -m "Tree colors: grade rule, marks, green spread and hints" -- frontend/lib/tree/colors.ts tests/unit/backend/tree-fixture.mjs tests/unit/backend/colors.test.mjs
```

### Task 3: Tree store

**Files:**
- Create: `frontend/lib/server/tree-store.ts`
- Create: `frontend/lib/server/master.ts`
- Modify: `frontend/lib/server/migrations.ts` (migration 2)
- Create: `tests/unit/backend/helpers.mjs` (`seedStudent`, not a test file)
- Test: `tests/unit/backend/tree-store.test.mjs`

**Interfaces:**
- Consumes:
  - `openDatabase`, `inTransaction`, `MIGRATIONS` (Task 1);
  - `computeTree`, `MarkColor`, `TreeEvent`, `ComputedTree`, `StudentScope` (Task 2);
  - `validateMasterTree` from `frontend/lib/tree/validate.ts`.
- Produces:

```ts
// master.ts
export function masterTree(): MasterTree; // memoized; imports templates/tree/master-tree.json (with { type: 'json' }); throws if complete validation fails or reviewed is null
// tree-store.ts
export type EventSource = 'report' | 'game' | 'homework' | 'override' | 'import';
export interface NewTreeEvent { nodeKey: string; color: MarkColor; source: EventSource; actorTutorId: number | null; ref: string | null; at: string }
export interface StoredTreeEvent extends TreeEvent { source: EventSource; actorTutorId: number | null; ref: string | null }
export interface StudentTree { studentId: number; masterVersion: number; scope: StudentScope; computed: ComputedTree; events: StoredTreeEvent[] }
export function createStudentTree(db: DatabaseSync, studentId: number, master: MasterTree, at: string): void;
export function recordTreeEvents(db: DatabaseSync, studentId: number, master: MasterTree, events: NewTreeEvent[]): number[];
export function readStudentTree(db: DatabaseSync, studentId: number, master: MasterTree): StudentTree;
```

- Migration 2 `tree`:

```sql
CREATE TABLE student_trees (student_id INTEGER PRIMARY KEY REFERENCES students(id),
  master_version INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE tree_events (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES student_trees(student_id),
  node_key TEXT NOT NULL, color TEXT NOT NULL CHECK (color IN ('white','yellow','red','green')),
  source TEXT NOT NULL CHECK (source IN ('report','game','homework','override','import')),
  actor_tutor_id INTEGER REFERENCES tutors(id), ref TEXT, at TEXT NOT NULL);
CREATE INDEX tree_events_student ON tree_events(student_id, at, id);
CREATE TRIGGER tree_events_no_update BEFORE UPDATE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
CREATE TRIGGER tree_events_no_delete BEFORE DELETE ON tree_events BEGIN SELECT RAISE(ABORT, 'tree events are append-only'); END;
```

- `recordTreeEvents` checks every event before writing any, then inserts them all in one transaction. It throws:
  - `unknown node <key>`;
  - `an override needs a tutor` (when `source` is `override` and `actorTutorId` is null);
  - `bad time <at>` (when `at` does not match `/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/`).
- `readStudentTree` reads `grade` and `levels` (JSON) from `students`. It throws `no tree for student <id>` when there is no `student_trees` row.

- [ ] **Step 1: Write `helpers.mjs`.** It exports `seedStudent(db, { grade, levels = [] })`. It inserts tutor `tutor@example.com` (if missing), then a student "Test Student", and returns the student id.
- [ ] **Step 2: Write the failing tests:**
  - `a student tree is created only from a signed-off master`:
    - with `unsigned()`: `createStudentTree` throws `/signed off/`;
    - with `fixture()`: `SELECT master_version FROM student_trees` is `1`.
  - `tree events are append-only`. After one event, both `UPDATE tree_events SET color='red'` and `DELETE FROM tree_events` throw `/append-only/`.
  - `recording events checks every key before writing any`. With `[valid alg.base.a, 'gone.key']`, it throws `/unknown node gone.key/` and `COUNT(*)` is 0.
  - `an override needs a tutor`. It throws `/override needs a tutor/`.
  - `reading a tree computes colors from its stored events`. A grade 8 student with `alg.base.a` red:
    - `computed.skills['alg.base.a'].color` is `'red'`;
    - `masterVersion` is `1`;
    - `events[0].source` is `'report'`.
  - `the committed master tree loads`. `masterTree().reviewed` is not null, and `masterTree().topics.length` is greater than 0.
- [ ] **Step 3: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tree-store.test.mjs`
  Expected: FAIL. The modules do not exist yet.
- [ ] **Step 4: Implement** migration 2, `master.ts` and `tree-store.ts` to the interfaces above.
- [ ] **Step 5: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add -- frontend/lib/server/tree-store.ts frontend/lib/server/master.ts frontend/lib/server/migrations.ts tests/unit/backend/helpers.mjs tests/unit/backend/tree-store.test.mjs
git commit -m "Tree store: student trees and append-only events" -- frontend/lib/server/tree-store.ts frontend/lib/server/master.ts frontend/lib/server/migrations.ts tests/unit/backend/helpers.mjs tests/unit/backend/tree-store.test.mjs
```

### Task 4: Accounts

**Files:**
- Create: `frontend/lib/server/accounts.ts`
- Create: `scripts/backend/add-tutor.mjs`
- Test: `tests/unit/backend/accounts.test.mjs`

**Interfaces:**
- Consumes: `inTransaction` (Task 1), `createStudentTree` (Task 3), `Level`.
- Produces:

```ts
export type AccountErrorCode = 'invalid-email' | 'invalid-name' | 'invalid-grade' | 'too-many-emails' | 'duplicate-email' | 'unknown-tutor' | 'unknown-student';
export class AccountError extends Error { code: AccountErrorCode }   // message = code
export interface Tutor { id: number; email: string; name: string; role: 'owner' | 'tutor' }
export interface StudentEmail { email: string; isPayer: boolean }
export interface Student { id: number; firstName: string; lastName: string; grade: number; levels: Level[]; tutorId: number; emails: StudentEmail[] }
export interface NewStudent { firstName: string; lastName: string; grade: number; levels: Level[]; tutorId: number; payerEmail: string; studentEmail?: string | null }
export function normalizeEmail(raw: string): string | null;  // trim + lowercase; null unless /^[^\s@]+@[^\s@]+\.[^\s@]+$/ and length ≤ 254
export function addTutor(db: DatabaseSync, t: { email: string; name: string; role: 'owner' | 'tutor' }, at: string): number;
export function activeTutorByEmail(db: DatabaseSync, email: string): Tutor | null;
export function activeTutorById(db: DatabaseSync, id: number): Tutor | null;
export function createStudent(db: DatabaseSync, s: NewStudent, master: MasterTree, at: string): number; // student + payer email + optional student email + tree, one transaction
export function addStudentEmail(db: DatabaseSync, studentId: number, email: string, at: string): void;  // never a payer
export function getStudent(db: DatabaseSync, id: number): Student | null;  // emails: payer first
export function studentsForEmail(db: DatabaseSync, email: string): { id: number; firstName: string; lastName: string }[]; // by id
export function isPayer(db: DatabaseSync, studentId: number, email: string): boolean;
export function setStudentGrade(db: DatabaseSync, studentId: number, grade: number, levels: Level[]): void;
```

- Validation:
  - Names are trimmed, 1 to 60 characters, else `invalid-name`.
  - Grade is an integer from 1 to 12.
  - Grades 1–9 need `levels` to be `[]`. Grades 10–12 need a non-empty subset of `[3,4,5]`, stored sorted and unique. Otherwise `invalid-grade`. "Not sure" is the caller passing `[3,4,5]`.
  - The tutor must be active, else `unknown-tutor`.
  - A student email equal to the payer email is `duplicate-email`.
  - A third email is `too-many-emails`.
- `scripts/backend/add-tutor.mjs` usage: `node scripts/backend/add-tutor.mjs <email> <name> <owner|tutor>`. It opens `openDatabase` at the Global Constraints path and prints `tutor <id> <email>`.

- [ ] **Step 1: Write the failing tests.** Each opens `:memory:` with `addTutor`.
  - `a student gets a payer email, an optional student email and a tree`. `createStudent({…, payerEmail:'Parent@Example.com ', studentEmail:'kid@example.com'})`:
    - `getStudent(id).emails` deep-equals `[{email:'parent@example.com',isPayer:true},{email:'kid@example.com',isPayer:false}]`;
    - a `student_trees` row exists.
  - `an invalid email is refused with its code`. `normalizeEmail('no-at')` is `null`. `createStudent` with it throws an `AccountError` whose `code` is `'invalid-email'`.
  - `a student has at most two emails`. `addStudentEmail` with a third email throws `code === 'too-many-emails'`.
  - `the same email twice on one student is refused`. It throws `duplicate-email`.
  - `one email can belong to siblings`. Two students share the payer `parent@example.com`. `studentsForEmail` returns both, in id order.
  - `grade and levels must agree`. Each of these throws `invalid-grade`:
    - `{grade:9, levels:[4]}`;
    - `{grade:11, levels:[]}`;
    - `{grade:13, levels:[]}`.
  - `nothing is written when the master is unsigned`. `createStudent(…, unsigned(), …)` throws, and `SELECT COUNT(*) FROM students` is 0.
  - `a grade change keeps evidence and recomputes gray and white`:
    1. Create a grade 8 student.
    2. Record `alg.base.a` red.
    3. Call `setStudentGrade(id, 9, [])`.
    4. In `readStudentTree`, `alg.top.a` is white and `alg.base.a` is red.
  - `only active tutors are found`. After `UPDATE tutors SET active = 0`, `activeTutorByEmail` returns null.
  - `isPayer is true only for the payer email`.
  - `the add-tutor script adds a tutor`:
    1. Run it with `spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/add-tutor.mjs', 'nikol@example.com', 'Nikol', 'tutor'], { env: { ...process.env, MEABECLICK_DB_PATH: <tmp file> } })`.
    2. It exits 0 and prints `/^tutor \d+ nikol@example.com/`.
    3. The row exists.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/accounts.test.mjs`
  Expected: FAIL. `accounts.ts` does not exist yet.
- [ ] **Step 3: Implement** `accounts.ts` and `add-tutor.mjs`. Map the database's trigger and `UNIQUE` errors to `AccountError` codes, so callers never see SQLite messages.
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/accounts.ts scripts/backend/add-tutor.mjs tests/unit/backend/accounts.test.mjs
git commit -m "Accounts: students with up to two emails, a payer, tutors" -- frontend/lib/server/accounts.ts scripts/backend/add-tutor.mjs tests/unit/backend/accounts.test.mjs
```

### Task 5: Sessions, sign-in links and rate limits

**Files:**
- Create: `frontend/lib/server/auth/tokens.ts`
- Create: `frontend/lib/server/auth/sessions.ts`
- Create: `frontend/lib/server/auth/links.ts`
- Create: `frontend/lib/server/auth/rate-limit.ts`
- Modify: `frontend/lib/server/migrations.ts` (migration 3)
- Test: `tests/unit/backend/sessions.test.mjs`
- Test: `tests/unit/backend/links.test.mjs`

**Interfaces:**
- Consumes: `activeTutorById`, `isPayer`, `studentsForEmail`, `normalizeEmail`, `Tutor` (Task 4).
- Produces:

```ts
// tokens.ts
export function newToken(): string;              // 32 random bytes, base64url (43 chars)
export function hashToken(token: string): string; // SHA-256, base64url
export const TOKEN_PATTERN: RegExp;               // /^[A-Za-z0-9_-]{43}$/
// sessions.ts
export const TUTOR_SESSION_DAYS = 7, FAMILY_GOOGLE_SESSION_DAYS = 180, LINK_SESSION_HOURS = 12;
export type NewSession = { kind: 'tutor'; tutorId: number } | { kind: 'family'; email: string; studentId: number | null };
export type Session = { kind: 'tutor'; tutor: Tutor } | { kind: 'family'; email: string; studentId: number | null; isPayer: boolean };
export function createSession(db: DatabaseSync, s: NewSession, persistent: boolean, now: Date): { token: string; expiresAt: Date; persistent: boolean };
export function readSession(db: DatabaseSync, token: string | undefined, now: Date): Session | null;
export function selectStudent(db: DatabaseSync, token: string, studentId: number, now: Date): boolean;
export function endSession(db: DatabaseSync, token: string): void;
// links.ts
export const EMAIL_LINK_MINUTES = 20, SENT_LINK_DAYS = 30;
export function issueEmailLink(db: DatabaseSync, email: string, now: Date): string | null; // null when the email is on no student
export function issueSentLink(db: DatabaseSync, studentId: number, email: string, now: Date): string; // for the booking email and WhatsApp (plans 3–4)
export function redeemLink(db: DatabaseSync, token: string, now: Date): { email: string; studentId: number | null } | null;
// rate-limit.ts
export function allow(db: DatabaseSync, key: string, limit: number, windowMs: number, now: Date): boolean; // records the attempt only when allowed
```

- Migration 3 `auth`:

```sql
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
```

**How each piece behaves:**
- **Session lifetime.** `createSession` sets `expires_at`:
  - tutor, persistent: 7 days;
  - family, persistent: 180 days;
  - not persistent: 12 hours.

  A tutor session is never created non-persistent.
- **`readSession`** returns null when any of these holds:
  - the token is malformed;
  - the token is unknown or expired;
  - the tutor is no longer active;
  - the family email is on no student;
  - `student_id` is set but the email is no longer on that student.
- **`isPayer`** is computed on every read.
- **`redeemLink` for `email` links** is single use: `UPDATE … SET used_at WHERE used_at IS NULL AND expires_at > now`, and exactly one row must change.
- **`redeemLink` for `sent` links** can be reused until they expire.
- **Both link kinds** return null once their email is no longer on their student, or on any student when `student_id` is null.
- **`issueEmailLink`** stores `student_id = null`: the picker decides.

- [ ] **Step 1: Write the failing tests.** `now` is `new Date('2026-12-19T10:00:00.000Z')`, and `later(ms)` adds to it.
  - In `sessions.test.mjs`:
    - `Google sessions last 180 days for families and 7 for tutors, link sessions 12 hours`: compare `expiresAt` with `now`.
    - `a session token is stored only as its hash`: `SELECT token_hash FROM sessions` equals `[hashToken(token)]`, not `token`.
    - `an expired session does not read`: `readSession(db, token, later(12h + 1ms))` is null for a link session.
    - `a session knows whether its email pays for the selected student`. For the payer email session the result is `isPayer: true`; for the student email session it is `false`.
    - `a session ends when its email leaves the student`. After `DELETE FROM student_emails WHERE email = 'kid@example.com'`, it returns null.
    - `a deactivated tutor's session does not read`.
    - `a family session can select only a student its email is on`. `selectStudent` returns `true` for a sibling the email is on, and `false` for another family's student.
    - `ending a session removes it`.
  - In `links.test.mjs`:
    - `an emailed link is issued only for an email on an account`: it is null for `nobody@example.com`.
    - `an emailed link works once and only for 20 minutes`:
      - redeeming twice gives the result, then null;
      - a fresh link at `later(20min + 1ms)` gives null.
    - `a sent link works many times for 30 days and names its student`:
      - two redemptions both return `{email, studentId}`;
      - at `later(30d + 1ms)` it is null.
    - `a link stops working when its email leaves the account`.
    - `the rate limit allows the limit and refuses the next`:
      - `allow(db,'k',3,3_600_000,now)` gives `true, true, true, false`;
      - at `later(3_600_001)` it gives `true`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/sessions.test.mjs tests/unit/backend/links.test.mjs`
  Expected: FAIL. The modules do not exist yet.
- [ ] **Step 3: Implement** migration 3 and the four modules to the interfaces above. `allow` deletes that key's rows older than the window before counting.
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/auth/tokens.ts frontend/lib/server/auth/sessions.ts frontend/lib/server/auth/links.ts frontend/lib/server/auth/rate-limit.ts frontend/lib/server/migrations.ts tests/unit/backend/sessions.test.mjs tests/unit/backend/links.test.mjs
git commit -m "Sessions, sign-in links and rate limits" -- frontend/lib/server/auth/tokens.ts frontend/lib/server/auth/sessions.ts frontend/lib/server/auth/links.ts frontend/lib/server/auth/rate-limit.ts frontend/lib/server/migrations.ts tests/unit/backend/sessions.test.mjs tests/unit/backend/links.test.mjs
```

### Task 6: Sign-in email

**Files:**
- Create: `frontend/lib/server/mail.ts`
- Modify: `frontend/package.json` and `frontend/package-lock.json` (add `nodemailer` 10.2.1; `@types/nodemailer` only if `tsc` needs it)
- Test: `tests/unit/backend/mail.test.mjs`

**Interfaces:**
- Produces:

```ts
export interface MailMessage { to: string; subject: string; text: string; html: string }
export interface Mailer { send(m: MailMessage): Promise<void> }
export function gmailMailer(env?: Record<string, string | undefined>): Mailer | null; // GMAIL_USER + GMAIL_APP_PASSWORD (the old backend's names), Gmail SMTP 465 TLS; null if either is missing
export function signInEmail(to: string, link: string): MailMessage;
```

- The copy is fixed. `text` is below; `html` is the same lines in `<p dir="rtl">` with the link as an `<a>`, every value escaped.
  - Subject: `קישור הכניסה שלכם למאה בקליק`
  - Text: `שלום,\n\nזה קישור הכניסה לדף האישי שלכם במאה בקליק:\n${link}\n\nהקישור תקף ל־20 דקות ולכניסה אחת. אם לא ביקשתם אותו, אפשר להתעלם מהמייל.\n\nמאה בקליק`

- [ ] **Step 1: Write the failing tests:**
  - `the sign-in email carries the link and how long it works`. With link `https://site.example/signin/link?t=abc`:
    - `subject` is the copy above;
    - `text` includes the link and `20 דקות`;
    - `to` is kept.
  - `the HTML escapes the link`. For `…?t=a&b=<x>`, `html` includes `t=a&amp;b=&lt;x&gt;` and does not include `<x>`.
  - `without Gmail settings there is no mailer`. `gmailMailer({})` is null, and `gmailMailer({ GMAIL_USER: 'a@example.com' })` is null.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/mail.test.mjs`
  Expected: FAIL. `mail.ts` does not exist yet.
- [ ] **Step 3: Add the dependency, then implement `mail.ts`.**
  Run: `npm --prefix frontend install nodemailer@10.2.1`
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, exit 0.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/mail.ts frontend/package.json frontend/package-lock.json tests/unit/backend/mail.test.mjs
git commit -m "Sign-in email through Gmail" -- frontend/lib/server/mail.ts frontend/package.json frontend/package-lock.json tests/unit/backend/mail.test.mjs
```

### Task 7: Google sign-in core

**Files:**
- Create: `frontend/lib/server/auth/google.ts`
- Modify: `frontend/lib/server/migrations.ts` (migration 4)
- Modify: `frontend/package.json` and `frontend/package-lock.json` (add `jose` ^6.2.15)
- Test: `tests/unit/backend/google.test.mjs`

**Interfaces:**
- Consumes: `newToken`, `hashToken`, `TOKEN_PATTERN` (Task 5), `normalizeEmail` (Task 4).
- Produces:

```ts
export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string }
export type GoogleIntent = 'family' | 'tutor';
export interface GoogleFlow { intent: GoogleIntent; nonce: string; verifier: string; nextPath: string }
export interface GoogleProfile { subject: string; email: string; emailProven: boolean }
export const FAMILY_HOME = '/student', TUTOR_HOME = '/tutor';
export function googleConfig(env?: Record<string, string | undefined>): GoogleConfig | null;
export function safeNext(raw: unknown, intent: GoogleIntent): string;
export function startGoogleFlow(db: DatabaseSync, config: GoogleConfig, intent: GoogleIntent, next: unknown, now: Date): { url: string; browserSecret: string };
export function claimGoogleFlow(db: DatabaseSync, state: string, browserSecret: string, now: Date): GoogleFlow | null;
export function exchangeGoogleCode(config: GoogleConfig, code: string, verifier: string, fetchImpl?: typeof fetch): Promise<string>; // the id_token
export function verifyGoogleIdToken(idToken: string, opts: { clientId: string; nonce: string; keys: JWTVerifyGetKey }): Promise<GoogleProfile>;
```

- Migration 4 `google`:

```sql
CREATE TABLE google_flows (state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, nonce TEXT NOT NULL,
  verifier TEXT NOT NULL, intent TEXT NOT NULL CHECK (intent IN ('family','tutor')), next_path TEXT NOT NULL,
  expires_at TEXT NOT NULL, claimed_at TEXT);
```

**Settings and behavior:**
- **`googleConfig`.** Use `GOOGLE_LOGIN_CLIENT_ID` and `GOOGLE_LOGIN_CLIENT_SECRET` when both are set. Otherwise use `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_WEB_CLIENT_SECRET`: production reuses that client today. Return null without a pair and `SITE_URL`. `redirectUri` is `${SITE_URL without trailing /}/signin/google/callback`.
  - *Ruling:* a new callback path, so the old `/auth/google/callback` keeps working until plan 7. Lior adds this URI to the Google client before the cutover; plan 7's runbook lists the step.
- **`startGoogleFlow`:**
  - The flow expires after 10 minutes. Delete expired rows first.
  - Store hashes of the state and of the browser secret.
  - URL parameters: `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email profile`, `state`, `nonce`, `code_challenge` (base64url SHA-256 of the verifier), `code_challenge_method=S256`, `prompt=select_account`.
  - The URL is `https://accounts.google.com/o/oauth2/v2/auth?…`.
- **`claimGoogleFlow`** sets `claimed_at` once. A second claim, the wrong browser secret, or an expired flow gives null.
- **`verifyGoogleIdToken`:**
  - Checks: issuer `https://accounts.google.com` or `accounts.google.com`, audience `clientId`, `RS256`, `nonce` matches, `azp` (if present) is `clientId`, `email_verified === true`, and the email is valid. Any failure throws `Error('google')`.
  - `emailProven` is true only for `@gmail.com` and `@googlemail.com` addresses, or when the token has a string `hd` claim (a Google Workspace account).
- **`safeNext`.** Allow only a local path that starts with `/`, not `//`, has no `\`, and has a pathname starting with the intent's home (`/student` or `/tutor`). Anything else gives the home.

- [ ] **Step 1: Write the failing tests.** Make a key pair with `generateKeyPair('RS256')`. Sign tokens with `new SignJWT({...}).setProtectedHeader({alg:'RS256', kid:'k'})`. Build `keys` with `createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }] })`.
  - `a flow is claimed once, by the browser that started it`:
    1. Start a flow and read `state` from `url`.
    2. A claim with the wrong secret gives null.
    3. A claim with the right secret returns `{intent:'family', nextPath:'/student'}` plus a 43-character nonce and verifier.
    4. A second claim gives null.
  - `a flow expires after 10 minutes`: a claim at `now + 10min + 1ms` gives null.
  - `the Google URL carries PKCE and the nonce`: `code_challenge_method` is `S256`, and `code_challenge` equals base64url SHA-256 of the stored verifier.
  - `a valid token gives the profile`: `{subject:'123', email:'parent@gmail.com', emailProven:true}`.
  - `a token with the wrong nonce, audience or unverified email is refused`. Each throws `/google/`.
  - `only a Gmail address or a Workspace account proves its email`:
    - `parent@yahoo.example` without `hd` gives `emailProven:false`;
    - with `hd:'school.example'` it gives `true`.
  - `the next path stays on the site and on the intent's pages`. `safeNext` maps:

    | Input | Intent | Result |
    |---|---|---|
    | `'//evil.example'` | family | `'/student'` |
    | `'https://evil.example'` | family | `'/student'` |
    | `'/student?x=1'` | family | `'/student?x=1'` |
    | `'/tutor'` | family | `'/student'` |
    | `'/tutor/x'` | tutor | `'/tutor/x'` |

  - `Google is off without a client and SITE_URL`:
    - `googleConfig({})` is null;
    - `googleConfig({ GOOGLE_WEB_CLIENT_ID:'id', GOOGLE_WEB_CLIENT_SECRET:'s', SITE_URL:'https://site.example/' }).redirectUri` is `'https://site.example/signin/google/callback'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/google.test.mjs`
  Expected: FAIL. `google.ts` does not exist yet.
- [ ] **Step 3: Add `jose`, then implement migration 4 and `google.ts`.**
  Run: `npm --prefix frontend install jose@^6.2.15`
  `exchangeGoogleCode` posts to `https://oauth2.googleapis.com/token` with a 15-second timeout. On a non-2xx answer or no `id_token`, it throws `Error('google')`.
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, exit 0.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/auth/google.ts frontend/lib/server/migrations.ts frontend/package.json frontend/package-lock.json tests/unit/backend/google.test.mjs
git commit -m "Google sign-in: PKCE flow and ID-token check" -- frontend/lib/server/auth/google.ts frontend/lib/server/migrations.ts frontend/package.json frontend/package-lock.json tests/unit/backend/google.test.mjs
```

### Task 8: Sign-in handlers

**Files:**
- Create: `frontend/lib/server/auth/handlers.ts`
- Create: `frontend/lib/server/auth/cookies.ts`
- Test: `tests/unit/backend/auth-handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 4–7.
- Produces:

```ts
// cookies.ts
export const SESSION_COOKIE = 'mb_session', GOOGLE_FLOW_COOKIE = 'mb_google_flow';
export function readCookie(header: string | null, name: string): string | undefined;
export function sessionCookie(token: string, opts: { persistent: boolean; maxAgeSec: number; secure: boolean }): string; // HttpOnly; SameSite=Lax; Path=/; Max-Age only when persistent
export function clearCookie(name: string, opts: { secure: boolean; path?: string }): string;
// handlers.ts
export interface AuthDeps {
  db: DatabaseSync; mailer: Mailer | null; google: GoogleConfig | null; googleKeys: JWTVerifyGetKey;
  exchangeCode: (config: GoogleConfig, code: string, verifier: string) => Promise<string>;
  now: () => Date; siteUrl: string;
}
export interface AuthHandlers {
  startGoogle(req: Request): Promise<Response>;      // GET  /signin/google?as=family|tutor&next=
  googleCallback(req: Request): Promise<Response>;   // GET  /signin/google/callback
  requestEmailLink(req: Request): Promise<Response>; // POST /signin/email          form: email
  confirmLink(req: Request): Promise<Response>;      // POST /signin/link/confirm   form: t
  confirmPick(req: Request): Promise<Response>;      // POST /signin/pick/confirm   form: student
  signOut(req: Request): Promise<Response>;          // POST /signout
}
export function createAuthHandlers(deps: AuthDeps): AuthHandlers;
export const SIGN_IN_ERRORS: Record<SignInError, string>;
export type SignInError = 'cancelled' | 'google' | 'unavailable' | 'expired' | 'no-account' | 'email-proof' | 'tutor' | 'mail' | 'too-many' | 'invalid-email';
```

**Behavior.** Every response is a `303` with `Location` on `siteUrl`, unless it says otherwise. `Cache-Control: no-store` is always set. Cookies are `Secure` when `siteUrl` is `https:`.

- **POST handlers:**
  - A method other than POST gives `405`.
  - An `Origin` header other than `new URL(siteUrl).origin` gives `403`, with nothing done.
- **`requestEmailLink`:**
  1. An invalid email → `/signin?error=invalid-email`.
  2. Rate limits come before any lookup: `email:<normalized>` at 3 per hour, and `ip:<first x-forwarded-for entry or 'unknown'>` at 10 per hour. Either one refusing → `/signin?error=too-many`.
  3. Then `issueEmailLink`. If there is a token and no mailer, or the send throws → `/signin?error=mail`. *Ruling:* an honest error during a mail outage beats hiding the account's existence during it.
  4. Otherwise → `/signin?sent=1`, whether or not the email has an account.
- **`confirmLink`:**
  - A good token gives a non-persistent family session for the link's email and student. The student is the only student when there is just one; otherwise `null`.
  - With a student, go to `/student`; without one, to `/signin/pick`.
  - A bad token → `/signin?error=expired`, with no cookie.
- **`startGoogle`:**
  - Without config → `/signin?error=unavailable`.
  - Otherwise a 303 to Google, with `Set-Cookie` for `mb_google_flow`: the browser secret, `HttpOnly`, `SameSite=Lax`, `Path=/signin/google`, `Max-Age=600`.
- **`googleCallback`:**
  1. `error=access_denied` → `/signin?error=cancelled`.
  2. A failed claim → `/signin?error=expired`.
  3. An exchange or verify failure → `/signin?error=google`.
  4. For a tutor: the email must be proven and belong to an active tutor, else `/signin?error=tutor`. Then a persistent tutor session → `flow.nextPath`.
  5. For a family: an unproven email → `/signin?error=email-proof`; no student → `/signin?error=no-account`. Then a persistent family session, with the student when there is only one. Go to `flow.nextPath` when a student is selected, else `/signin/pick`.
  6. Always clear the flow cookie.
- **`confirmPick`:** `selectStudent` is true → `/student`; otherwise `403`.
- **`signOut`:** end the session and clear the cookie → `/signin`.
- **`SIGN_IN_ERRORS` copy, exact:**

| Code | Hebrew |
|---|---|
| cancelled | הכניסה בוטלה. אפשר לנסות שוב. |
| google | לא הצלחנו להשלים את הכניסה עם Google. נסו שוב. |
| unavailable | הכניסה עם Google לא זמינה כרגע. אפשר להיכנס עם קישור במייל. |
| expired | הקישור כבר לא תקף. שלחו לעצמכם קישור חדש. |
| no-account | חשבון Google הזה לא רשום אצלנו. היכנסו עם המייל שנתתם בהזמנת השיעור, או כתבו למורה בוואטסאפ. |
| email-proof | דרך חשבון Google הזה איננו יכולים לוודא שהמייל שלכם. שלחו לעצמכם קישור כניסה במייל. |
| tutor | חשבון Google הזה לא מורשה ללוח הבקרה. בחרו את חשבון המורה. |
| mail | לא הצלחנו לשלוח את המייל כרגע. נסו שוב בעוד רגע, או כתבו למורה בוואטסאפ. |
| too-many | כבר שלחנו כמה קישורים בשעה האחרונה. בדקו את תיבת המייל, גם בספאם, ונסו שוב בעוד שעה. |
| invalid-email | כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com |

- [ ] **Step 1: Write the failing tests.**
  - **Setup.** Build `AuthDeps` from `:memory:`:
    - a fake mailer that pushes to `sent[]`;
    - `google = {clientId:'cid', clientSecret:'x', redirectUri:'https://site.example/signin/google/callback'}`;
    - local JWKS keys as in Task 7;
    - `exchangeCode` returning a token signed for the claimed flow's nonce. Tests read it from `google_flows` through a `nonceFor(state)` helper, or sign after the claim through a closure;
    - a fixed `now`;
    - `siteUrl: 'https://site.example'`.
  - **Request helpers.**
    - `post(path, form, {origin = 'https://site.example', cookie})` builds `new Request('https://site.example' + path, { method: 'POST', headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) })`.
    - `location(res)` returns the `Location` header's path and query.
  - **Tests:**
    - `requesting a link answers the same for known and unknown emails`. For `parent@example.com` and `nobody@example.com`:
      - both `location`s are `/signin?sent=1`;
      - `sent.length` is 1.
    - `a cross-site post is refused`. With `origin: 'https://evil.example'`: status 403, and `sent.length` is 0.
    - `the fourth link request in an hour is refused`. It goes to `/signin?error=too-many`, and `sent.length` is 3.
    - `a link signs in for this browser session only`. From the token in `sent[0].text`, `confirmLink` sets a `Set-Cookie` that:
      - starts with `mb_session=`;
      - contains `HttpOnly`, `SameSite=Lax` and `Secure`;
      - has no `Max-Age` or `Expires`.

      It goes to `/student`.
    - `a GET to the link confirmation is refused`: status 405.
    - `an emailed link works once`: the second `confirmLink` goes to `/signin?error=expired`.
    - `an email on two students goes to the picker`:
      - `confirmLink` goes to `/signin/pick`;
      - `confirmPick` with a sibling id goes to `/student`.
    - `picking a student the email is not on is refused`: status 403.
    - `Google family sign-in keeps the family signed in for 180 days`. `Set-Cookie` contains `Max-Age=15552000`, and the response goes to `/student`.
    - `Google sign-in for an email with no student is refused`. It goes to `/signin?error=no-account`, with no `mb_session` cookie.
    - `a Google account that does not prove its email cannot sign in`. For `parent@yahoo.example`, which is on a student, with no `hd`: it goes to `/signin?error=email-proof`.
    - `tutor sign-in needs an active allow-listed tutor`:
      - a tutor email gives `Max-Age=604800` and goes to `/tutor`;
      - a non-tutor gives `/signin?error=tutor`.
    - `the Google callback cannot be replayed`. The same `state` a second time goes to `/signin?error=expired`.
    - `signing out ends the session`. After `signOut`, `readSession` on the old token is null, and the response clears `mb_session`.
    - `every error code has Hebrew copy`. `Object.keys(SIGN_IN_ERRORS).sort()` deep-equals the ten codes above, and no value is empty.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/auth-handlers.test.mjs`
  Expected: FAIL. `handlers.ts` does not exist yet.
- [ ] **Step 3: Implement** `cookies.ts` and `handlers.ts` to the behavior above.
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, exit 0.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/auth/handlers.ts frontend/lib/server/auth/cookies.ts tests/unit/backend/auth-handlers.test.mjs
git commit -m "Sign-in handlers: Google, emailed link, picker, sign-out" -- frontend/lib/server/auth/handlers.ts frontend/lib/server/auth/cookies.ts tests/unit/backend/auth-handlers.test.mjs
```

### Task 9: Routes and sign-in pages

**Files:**
- Create: `frontend/lib/server/auth/default-deps.ts`
- Create: `frontend/lib/server/session.ts`
- Create: `frontend/app/signin/page.tsx`
- Create: `frontend/app/signin/google/route.ts`
- Create: `frontend/app/signin/google/callback/route.ts`
- Create: `frontend/app/signin/email/route.ts`
- Create: `frontend/app/signin/link/page.tsx`
- Create: `frontend/app/signin/link/confirm/route.ts`
- Create: `frontend/app/signin/pick/page.tsx`
- Create: `frontend/app/signin/pick/confirm/route.ts`
- Create: `frontend/app/signout/route.ts`
- Create: `frontend/app/student/page.tsx`
- Create: `frontend/app/tutor/page.tsx`
- Test: `tests/unit/backend/auth-routes.test.mjs`

**Interfaces:**
- Consumes: `createAuthHandlers`, `SIGN_IN_ERRORS` (Task 8); `database` (Task 1); `gmailMailer` (Task 6); `googleConfig` (Task 7); `readSession`, `Session` (Task 5); `studentsForEmail`, `getStudent` (Task 4).
- Produces:
  - `authHandlers(): AuthHandlers`. Memoized. It builds the deps:
    - `database()` and `gmailMailer()`;
    - `googleConfig()`;
    - `createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 10_000 })`;
    - `exchangeGoogleCode`;
    - `() => new Date()`;
    - `process.env.SITE_URL`.
  - `currentSession(): Promise<Session | null>`. In `session.ts`, using `cookies()` from `next/headers`.
  - Each `route.ts` only re-exports, for example `export const POST = (req: Request) => authHandlers().requestEmailLink(req);`.

**Pages.** All use `AuthCard`, `fieldClass` and `authLink` from `frontend/app/(auth)/auth-card.tsx`. Plain HTML forms, no client JavaScript. Copy is exact.
- **`/signin`.** Title `כניסה לדף האישי`.
  - A Google form: GET `/signin/google`, hidden `as=family`, button `כניסה עם Google`.
  - An email form: POST `/signin/email`, label `המייל שנתתם בהזמנת השיעור`, `type="email"`, `autocomplete="email"`, button `שליחת קישור כניסה`.
  - With `?sent=1`: `אם המייל הזה רשום אצלנו, שלחנו אליו קישור כניסה. הקישור תקף ל־20 דקות.`
  - With `?error=<code>`: `SIGN_IN_ERRORS[code]` in `role="alert"`. Unknown codes are ignored.
  - Under the forms, a link to `/signin/google?as=tutor` reading `כניסת מורים`.
- **`/signin/link?t=`.** Title `כניסה לדף האישי`.
  - Text: `הקישור מכניס אתכם לדף האישי בדפדפן הזה, עד שתסגרו אותו.`
  - A POST form to `/signin/link/confirm` with hidden `t`, button `כניסה לדף האישי`.
  - The page reads nothing from the database.
- **`/signin/pick`.** Requires a family session, else `redirect('/signin')`. Title `בחרו את הדף האישי`. One POST form to `/signin/pick/confirm` per student of `studentsForEmail(session.email)`, the button being `<first> <last>` in `<bdi>`.
- **`/student` and `/tutor`.** Placeholders that plan 6 replaces.
  - `/student` requires a family session with a student, else `redirect('/signin')`. It shows `<first> <last>` and the line `נכנסתם עם <email>`.
  - `/tutor` requires a tutor session. It shows `שלום <name>`.
  - Both have a POST form to `/signout` with the button `יציאה`.

- [ ] **Step 1: Write the failing tests** in `auth-routes.test.mjs`. They read sources only, so nothing loads Next.js.
  - `the link page never redeems the link`. `frontend/app/signin/link/page.tsx` doesn't match `/redeemLink|database\(|authHandlers/`.
  - `the confirm routes accept only POST`. Each of `signin/email`, `signin/link/confirm`, `signin/pick/confirm` and `signout`:
    - matches `/export const POST/`;
    - doesn't match `/export (const|async function) GET/`.
  - `every route only delegates to the handlers`. Every `frontend/app/signin/**/route.ts` and `frontend/app/signout/route.ts` matches `/authHandlers\(\)\.\w+\(req\)/`. None has more than 6 lines.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/auth-routes.test.mjs`
  Expected: FAIL. The files do not exist yet.
- [ ] **Step 3: Implement** `default-deps.ts`, `session.ts`, the routes and the pages. Before writing them, read `frontend/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md`, and the `cookies` and `redirect` references in the same docs (the frontend's AGENTS.md requires this).
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, exit 0.
- [ ] **Step 5: Smoke test in a real dev server.** Steps:
  1. Add a tutor to a scratch database: `MEABECLICK_DB_PATH=<scratch>/smoke.db node scripts/backend/add-tutor.mjs owner@example.com Owner owner`.
  2. Start the server: `MEABECLICK_DB_PATH=<scratch>/smoke.db SITE_URL=http://localhost:3001 npm --prefix frontend run dev`, in the background.
  3. Then check each of these:
     - `curl -s -o /dev/null -w '%{http_code}' http://localhost:3001/signin` prints `200`.
     - `curl -s -o /dev/null -w '%{http_code}' -X POST -H 'origin: https://evil.example' -d email=a@example.com http://localhost:3001/signin/email` prints `403`.
     - `curl -s -D - -o /dev/null -X POST -H 'origin: http://localhost:3001' -d email=nobody@example.com http://localhost:3001/signin/email` shows `location: /signin?sent=1` (no Gmail settings needed: no account means no mail).
     - `curl -s -o /dev/null -w '%{http_code}' http://localhost:3001/student` prints `307`, a redirect to `/signin`.
  4. Stop the server.

  Expected: each output as stated.
- [ ] **Step 6: Commit**

```bash
git add -- frontend/lib/server/auth/default-deps.ts frontend/lib/server/session.ts frontend/app/signin frontend/app/signout frontend/app/student frontend/app/tutor tests/unit/backend/auth-routes.test.mjs
git commit -m "Sign-in routes and pages" -- frontend/lib/server/auth/default-deps.ts frontend/lib/server/session.ts frontend/app/signin frontend/app/signout frontend/app/student frontend/app/tutor tests/unit/backend/auth-routes.test.mjs
```

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
Expected: every test passes, and the type check exits 0.

Run: `git grep -nE "results\.db|from ['\"]\.\./\.\./\.\./src/" -- frontend/lib/server`
Expected: no output. The new backend neither reads the old database nor imports old backend code.
