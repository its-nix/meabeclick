# Lean loop plan 4: Tutor loop — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tutor's side of the loop works end to end:
- each upcoming lesson has a "Prepare in ChatGPT" card with the Project name, a "copy prompt" button filled from the booking and the tree, and the family's files;
- after the lesson one form takes the Notability PDF, the tree marks and a note. Submitting recolors the tree at once and hands the PDF to a durable background job that stores it in Drive;
- the filed report ends with a "send on WhatsApp" button;
- an hourly reminder emails the tutor about lessons without a report;
- the dashboard's review list shows what needs the tutor (failed background work, files changed in Drive). Plan 5 adds homework and answers to it.

**Architecture:**
- **Jobs.** One `jobs` table with a lease per running job, fenced by the attempt number, and exponential backoff. A runner inside the Next.js process claims due jobs every 30 seconds and right after a report is filed. A kind without a registered handler stays queued. So plan 4 can enqueue the game and homework jobs in the report's transaction, and plan 5 only registers their handlers.
- **Report.** One synchronous `inTransaction` writes the report row, its tree events and the PDF bytes (an SQLite BLOB), and enqueues three jobs. The upload job deletes the BLOB only after the Drive file row exists, so no Drive or process failure loses the PDF.
- **Prompt.** The template is one TypeScript module that holds only a string, so Next's build always bundles it. It is filled in a single pass, so family text can never expand into a placeholder.
- **HTTP.** As in plans 2 and 3: handlers on web `Request`/`Response` in `create*Handlers(deps)`, thin `route.ts` files.

**Tech Stack:** As plan 3b. `node:zlib` (`crc32`) for the "download all" ZIP. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`, sections "The loop" (steps 2–4 and 6), "Prep card and prompt template", "After the lesson: report", "Tutor pages → Dashboard" (sections 1–3), "Student page" (files are fetched by the server), "A student's tree" (events), "Removed" (report prompt timer is rebuilt). Roadmap row 4. Code: plan 2 (`frontend/lib/server/{db,migrations,accounts,tree-store,master,mail}.ts`, `auth/*`, `frontend/lib/tree/*`), plan 3a (`frontend/lib/server/drive/*`; `http.ts` from its Task 7), plan 3b's interfaces (`getBooking`, `Booking`, `bookings`, `lessonFolders` keys, `bookingTopics`).

## Global Constraints

**Carried from plans 2, 3a and 3b**
- Type stripping rules: no `enum`, `namespace` or constructor parameter properties; relative imports end in `.ts`; no `@/` alias under `frontend/lib/server/**`.
- `db` and the clock (`now: Date` or `now: () => Date`) are injected into every server function. No new module under `frontend/lib/server/**` calls `new Date()`, except `tutor/default-deps.ts`.
- Tests have no network: Drive, mail and the clock are fakes. Addresses are `@example.com`, names invented.
- Thin `route.ts` files only delegate to `tutorLoopHandlers()`: at most 6 lines each.
- Server code may import the pure `src/lib/{plans,contact,lesson-mode,teaching-hours,availability-tag,dates,booking-files}.ts`, never `src/lib/server/**`. Do not touch `src/**` or `templates/**`, or the old app's `frontend/app/**` pages. New folders: `frontend/app/tutor/report`, `frontend/app/tutor/jobs`, `frontend/app/tutor/bookings`, `frontend/app/files`, `frontend/app/cron`. Plan 2's `frontend/app/tutor/page.tsx` is reworked (Task 10).
- Hebrew copy follows `frontend/VOICE.md`. The copy in this plan is exact.
- Branch `feat/lean-tutoring-loop`. Migrations 5 and 6 are taken; this plan adds 7 and 8. Commit by path. Never push or merge.

**Tutor loop (spec, verbatim)**
- Prep card: "One card per upcoming booking on the tutor dashboard: Project name (`<first> <last>`), "copy prompt", the booking's files (download all)."
- "The prompt template is a server-side file with placeholders: student name, grade, level, lesson minutes, subject/topic, the family's free text, the tree's red and yellow nodes, "worth checking" hints, the last report's note, and the output Nikol wants (lesson with visuals, tutor notes)." "The first version is the builder's draft, to be refined with Nikol."
- "Nothing comes back from ChatGPT into the site in this MVP."
- Report: "One form per booking: Notability PDF upload (required), the student's tree with tap-to-mark (yellow/red/green) on covered nodes, a short note."
- "Submitting is one transaction for records; the Drive upload and the generation jobs are durable background jobs with retries (they must not lose the report if Drive or the model is down)."
- "The "send on WhatsApp" button opens `wa.me` to the booking's phone/contact with a prefilled Hebrew message and a link to the student page."
- "Links the site sends (booking email, the WhatsApp message) sign the holder in for that browser session only, never persistently." Use plan 2's `issueSentLink`.
- "The existing "report prompt" reminder nudges the tutor to file it."
- "Every color must trace to a dated event." A report's events have source `report`, the filing tutor as actor, and ref `report:<id>`.
- "Files (PDFs, answer photos) are fetched by the server from Drive for a signed-in, authorized user. Families never get Drive access."
- Anti-goal: "Any new step for Nikol that she did not have before."

**Values (builder's calls)**

| Setting | Value |
|---|---|
| Notability PDF | required; 1 byte to 40 MB; bytes start with `%PDF-` |
| Note | optional; at most 1000 characters after trimming |
| Marks | 0 to 60; colors `yellow`, `red`, `green`; each node once; a topic with an in-scope skill, or an in-scope skill |
| Job attempts | at most 8, then `failed` |
| Job backoff | 60 s × 2^(attempt − 1), at most 60 min |
| Job lease | 10 min; runner tick 30 s; off when `MEABECLICK_JOBS=off` |
| Report reminder | a lesson that ended 30 min to 3 days ago, emailed once per booking, to the booking's tutor; marked only after a successful send |
| Reports waiting | lessons that ended in the last 30 days, oldest first |
| Prompt lists | at most 15 topics per list, then `ועוד {n}` |
| Cron | `POST /cron/report-prompt` with header `X-Cron-Key` equal to `CRON_KEY`, compared in constant time; no key configured means always 401 |

- **Who may act:** the booking's tutor, or a tutor with role `owner`, for the prep card, the report and the booking's files. Each tutor's dashboard lists only their own lessons.

## Review Focus

1. **Drive is down or disconnected when Nikol files a report** (the owner's token is revoked, Google answers 5xx). The report and the tree marks are saved at once. The PDF waits in the database, the upload retries, and after 8 attempts it shows in the review list with "לנסות שוב". The PDF is never deleted before Drive has it.
   → Task 5 test `without Drive the notes wait and nothing is lost`; Task 1 test `a job that keeps failing stops after 8 attempts and can be retried by hand`.
2. **The process dies between the Drive upload and the database update**, or during a job. The next claim must not upload a second copy, and a job whose lease ran out runs again.
   → Task 5 test `a retry after a crash reuses the uploaded file`; Task 1 test `an expired lease is claimed again with the next attempt`.
3. **Nikol taps "save" twice, or files from two tabs.** There is exactly one report and one set of tree events. The second submit is told the report already exists.
   → Task 4 test `a second report for the same lesson is refused and writes nothing`.
4. **A forged or stale form**: a mark on a node outside the student's grade or not in the master, a duplicate node, a color like `gray`, or a "PDF" that is really an image. It is refused, and no report, event or job is written.
   → Task 4 tests `marks outside the student's scope or the master are refused` and `a file that is not a PDF is refused`.
5. **Someone opens a file they should not**: another tutor's student, a family opening a sibling's or another student's PDF, a family opening a family file or a library file, or a file changed in Drive.
   → Task 8 tests `a family sees only its own student's lesson notes` and `a tutor sees only their own students' files`, and `a changed file is not served`.

---

### Task 1: Job queue

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 7)
- Create: `frontend/lib/server/jobs/queue.ts`
- Test: `tests/unit/backend/tutor/jobs-queue.test.mjs`

**Interfaces:**
- Consumes: `openDatabase`, `inTransaction` (plan 2).
- Produces:

```ts
export type JobState = 'queued' | 'running' | 'done' | 'failed';
export interface Job { id: number; kind: string; key: string; studentId: number | null; payload: unknown; state: JobState;
  attempts: number; runAfter: string; leaseUntil: string | null; lastError: string | null; createdAt: string; updatedAt: string }
export const MAX_ATTEMPTS = 8, LEASE_MS = 600_000;
export function retryDelayMs(attempt: number): number;            // 60_000 * 2 ** (attempt - 1), at most 3_600_000
export function enqueueJob(db: DatabaseSync, j: { kind: string; key: string; studentId: number | null; payload: unknown; runAfter?: string }, now: Date): number;
// INSERT … ON CONFLICT(key) DO NOTHING; returns the id of the new or existing row
export function claimJob(db: DatabaseSync, kinds: readonly string[], now: Date, leaseMs?: number): Job | null;
export function finishJob(db: DatabaseSync, id: number, attempt: number, now: Date): boolean;
export function failJob(db: DatabaseSync, id: number, attempt: number, code: string, now: Date): 'retry' | 'failed' | null;
export function retryJob(db: DatabaseSync, id: number, now: Date): boolean;   // failed → queued, attempts 0, run now
export function getJob(db: DatabaseSync, id: number): Job | null;
export function jobsByKey(db: DatabaseSync, prefix: string): Job[];           // key LIKE prefix || '%', by id
export function failedJobs(db: DatabaseSync): Job[];                         // by updated_at
export function safeErrorCode(err: unknown): string;
```

- Migration 7 `jobs`:

```sql
CREATE TABLE jobs (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
  student_id INTEGER REFERENCES students(id), payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0), run_after TEXT NOT NULL, lease_until TEXT,
  last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX jobs_due ON jobs(state, run_after);
```

**Behavior:**
- **`claimJob`**, in one `inTransaction`:
  1. Marks `failed` with `last_error = 'lease-expired'` every `running` row of these kinds whose lease ran out and whose `attempts >= MAX_ATTEMPTS`.
  2. Takes the oldest (`run_after`, then `id`) row of these kinds that is `queued` with `run_after <= now`, or `running` with `lease_until <= now`.
  3. Sets `state='running'`, `attempts = attempts + 1`, `lease_until = now + leaseMs`, and returns it.
- **`finishJob` and `failJob`** change a row only while it is `running` with the same `attempts` and an unexpired lease. Otherwise they return `false` or `null`.
- **`failJob`** stores `code`, which must match `/^[a-z0-9:._-]{1,80}$/` (else `'error'`). Below `MAX_ATTEMPTS` it requeues with `run_after = now + retryDelayMs(attempts)` and gives `'retry'`. At `MAX_ATTEMPTS` it gives `'failed'`.
- **`safeErrorCode`:** a `DriveError` gives `drive:<code>`; an error with a string `code` gives that code; anything else gives `'error'`. Messages are never stored, since they can hold names.

- [ ] **Step 1: Write the failing tests** (`now` = `2026-12-19T10:00:00.000Z`):
  - `a job is enqueued once per key`: two `enqueueJob` calls with key `report:1:notes` return the same id, and `jobs` has one row.
  - `a claim takes only due jobs of known kinds`:
    - a `report.notes` job and a `report.games` job; `claimJob(db, ['report.notes'], now)` returns the notes job with `attempts: 1` and `leaseUntil` `2026-12-19T10:10:00.000Z`;
    - a second claim returns null;
    - a job with `runAfter` one minute ahead is not claimed until then.
  - `a failure backs off and doubles`: `retryDelayMs(1)` is 60000, `retryDelayMs(3)` is 240000, and `retryDelayMs(10)` is 3600000. After `failJob(…, 'drive:network', now)` the row is `queued`, `runAfter` is `10:01:00.000Z` and `lastError` is `'drive:network'`.
  - `a job that keeps failing stops after 8 attempts and can be retried by hand`:
    - claim and fail eight times, moving the clock past each `runAfter`;
    - the eighth `failJob` gives `'failed'`, and `failedJobs` lists it;
    - `retryJob` gives true, and the row is `queued` with `attempts: 0`;
    - `retryJob` on a queued job gives false.
  - `an expired lease is claimed again with the next attempt`:
    - claim at `now`, then claim at `now + 10min + 1ms`: the same job with `attempts: 2`;
    - `finishJob(id, 1, …)` from the first attempt gives false; `finishJob(id, 2, …)` gives true.
  - `a job whose lease keeps expiring ends failed`: with `attempts` set to 8 and an expired lease, `claimJob` returns null and the row is `failed` with `lastError` `'lease-expired'`.
  - `error codes never carry messages`: `safeErrorCode(new Error('Dana Cohen'))` is `'error'`; a `DriveError('quota')` gives `'drive:quota'`; `failJob` with `'Dana Cohen'` stores `'error'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/jobs-queue.test.mjs`
  Expected: FAIL. `queue.ts` does not exist.
- [ ] **Step 3: Implement** migration 7 and `queue.ts`. Plan 2's `db.test.mjs` picks up version 7 by itself.
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add -- frontend/lib/server/migrations.ts frontend/lib/server/jobs/queue.ts tests/unit/backend/tutor/jobs-queue.test.mjs`, then `git commit -m "Jobs: durable queue with leases and backoff" -- <the same paths>`.

### Task 2: Job runner

**Files:**
- Create: `frontend/lib/server/jobs/runner.ts`
- Test: `tests/unit/backend/tutor/jobs-runner.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
export type JobHandler = (job: Job, ctx: { db: DatabaseSync; now: () => Date }) => Promise<void>;
export interface RunnerDeps { db: DatabaseSync; handlers: Readonly<Record<string, JobHandler>>; now: () => Date; log: (line: string) => void }
export function runDueJobs(deps: RunnerDeps, limit?: number): Promise<{ ran: number; failed: number }>; // default limit 20
export function startJobRunner(deps: RunnerDeps & { intervalMs?: number }): { kick(): void; stop(): Promise<void> }; // default 30_000
```

**Behavior:**
- **`runDueJobs`** claims with `Object.keys(handlers)`, one job at a time, until nothing is due or `limit` jobs ran. A handler that resolves → `finishJob`. A handler that throws → `failJob` with `safeErrorCode(err)`, and a log line `job <id> <kind> attempt <n>: <code>`. `failed` counts the results that became `'failed'`.
- **`startJobRunner`** is single-flight: a tick that starts while one runs does nothing, and `kick()` while one runs schedules one more pass after it. The timer is `unref()`ed. `stop()` clears the timer and waits for the running pass.
- A thrown `runDueJobs` (for example, the database is locked) is logged and never stops the timer.

- [ ] **Step 1: Write the failing tests** (`:memory:` db, fake clock):
  - `due jobs run and finish`: two queued `t.ok` jobs whose handler resolves give `{ran: 2, failed: 0}`, and both rows are `done`.
  - `a throwing handler is retried later`: the handler throws `Object.assign(new Error('x'), {code: 'drive:network'})`; the row is `queued` with `lastError` `'drive:network'`, and the log has `attempt 1: drive:network`.
  - `a kind without a handler stays queued`: a `report.games` job with handlers `{ 'report.notes': … }` is untouched after `runDueJobs`.
  - `kicks never run two passes at once`: with a handler that waits on a promise the test controls, three `kick()` calls while it waits give at most one handler call in flight, and `stop()` resolves after the handler does.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/jobs-runner.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `runner.ts`.**
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`. Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/jobs/runner.ts tests/unit/backend/tutor/jobs-runner.test.mjs` with the message "Jobs: in-process runner".

### Task 3: Prep prompt and the lessons lists

**Files:**
- Create: `frontend/lib/tree/scope-label.ts`
- Create: `frontend/lib/server/prep/prompt-template.ts`
- Create: `frontend/lib/server/prep/prompt.ts`
- Create: `frontend/lib/server/prep/lessons.ts`
- Test: `tests/unit/backend/tutor/prep.test.mjs`

**Interfaces:**
- Consumes: `readStudentTree` (plan 2); `getStudent`; `getBooking`, `Booking` (plan 3b); `lessonFolders` (plan 3a, for the family-files key); `planLabel` (`src/lib/plans.ts`); `lessonWhen` (`src/lib/dates.ts`).
- Produces:

```ts
// scope-label.ts (pure)
export function gradeLabel(grade: number): string;   // 1 → 'א׳' … 10 → 'י׳', 11 → 'י״א', 12 → 'י״ב'
export function levelsLabel(levels: Level[]): string; // [] → '', [5] → '5 יח״ל', [4,5] → '4 או 5 יח״ל', [3,4,5] → 'רמה עוד לא ידועה'
export function scopeLabel(scope: StudentScope): string; // 'כיתה ח׳' or 'כיתה י״א, 5 יח״ל'
// prompt-template.ts
export const PROMPT_TEMPLATE: string;
export const PROMPT_PLACEHOLDERS: readonly ['studentName','scope','minutes','topic','familyNote','red','yellow','hints','lastNote'];
// prompt.ts
export type PromptValues = Record<(typeof PROMPT_PLACEHOLDERS)[number], string>;
export function fillTemplate(template: string, values: PromptValues): string; // one pass; throws Error('unknown placeholder <name>')
export function lessonTopic(master: MasterTree, b: Pick<Booking, 'topicKey' | 'topicOther'>): string; // the topic's title, the other text, or ''
export function prepPrompt(db: DatabaseSync, master: MasterTree, bookingId: number): string;
// lessons.ts
export interface LessonRow { bookingId: number; studentId: number; studentName: string; start: string; end: string; minutes: number; topic: string }
export interface PrepCard extends LessonRow { projectName: string; prompt: string; files: { id: number; name: string; size: number }[] }
export function upcomingLessons(db: DatabaseSync, master: MasterTree, tutorId: number, now: Date): PrepCard[]; // booked, end > now, by start
export function reportsWaiting(db: DatabaseSync, master: MasterTree, tutorId: number, now: Date): LessonRow[]; // booked, ended in the last 30 days, no report, by start
export function familyFiles(db: DatabaseSync, booking: Booking): { id: number; name: string; size: number }[];
// untrashed family-file rows in students/s<id>/lessons/b<id>/family-files, by id
```

- `reportsWaiting` reads `lesson_reports`, which Task 4 creates. Until then, Task 3's test covers only `upcomingLessons`, and Task 4 adds `reportsWaiting`'s test.
- `projectName` is `${firstName} ${lastName}`.

**The values `prepPrompt` fills:**

| Placeholder | Value |
|---|---|
| `studentName` | `${firstName} ${lastName}` |
| `scope` | `scopeLabel(student's current scope)` |
| `minutes` | the booking's minutes |
| `topic` | `lessonTopic(...)`, or `לא צוין` |
| `familyNote` | the booking's note, trimmed, or `לא כתבו` |
| `red`, `yellow` | one line per topic of that color, in master order: `- {emoji} {title}: {titles of its skills in that color, joined by ', '}`; at most 15, then `- ועוד {n}`; empty gives `- אין` |
| `hints` | one line per hinted topic: `- {emoji} {title}`, same limit; empty gives `- אין` |
| `lastNote` | the note of the newest report on this student whose booking started before this one; `אין הערה` when that note is empty; `זה השיעור הראשון באתר` when there is none |

**`PROMPT_TEMPLATE`, exact** (the builder's first draft; Nikol refines it by editing this file only):

```
שיעור פרטי במתמטיקה של {{minutes}} דקות.

תלמיד/ה: {{studentName}}, {{scope}}
נושא השיעור: {{topic}}
מה המשפחה כתבה: {{familyNote}}

מהמפה באתר:
קשה כרגע:
{{red}}
נלמד ועוד לא נבדק:
{{yellow}}
כדאי לבדוק, כי נושאים קשים נשענים עליהם:
{{hints}}
מהשיעור הקודם: {{lastNote}}

מה צריך:
1. מערך שיעור ל־{{minutes}} דקות, בשלבים, עם זמן לכל שלב.
2. בכל שלב: הסבר קצר עם המחשה ויזואלית אינטראקטיבית כאן בצ׳אט, ו־2–3 תרגילים מדורגים עם פתרונות.
3. הערות למורה: טעויות נפוצות, שאלות שבודקות הבנה, ומה עושים אם נשאר זמן.

אם צירפתי תמונות או קבצים, מתחילים מהם. הכול בעברית.
```

- [ ] **Step 1: Write the failing tests.** Use plan 2's tree fixture, a grade-8 student, and a booking row inserted directly into `bookings` (Task 3 of plan 3b's schema).
  - `scope labels read as the tutor says them`:
    - `gradeLabel(8)` is `'ח׳'` and `gradeLabel(11)` is `'י״א'`;
    - `scopeLabel({grade: 11, levels: [5]})` is `'כיתה י״א, 5 יח״ל'`;
    - `levelsLabel([3,4,5])` is `'רמה עוד לא ידועה'`.
  - `the template uses every placeholder and no other`: each name in `PROMPT_PLACEHOLDERS` occurs in `PROMPT_TEMPLATE`, and every `{{…}}` in it is in the list.
  - `the prompt carries the tree and the booking`:
    - events make `alg.mid.a` red, `alg.base.a` yellow;
    - the prompt contains `- 🪜 alg.mid: alg.mid.a`, `- 🧱 alg.base: alg.base.a`, `90 דקות`, `כיתה ח׳`, the family note, and `זה השיעור הראשון באתר`.
  - `family text is pasted as is, never expanded`: a note `{{red}} נא לא` appears verbatim once, and the red list appears once.
  - `an unknown placeholder is a mistake`: `fillTemplate('{{nope}}', values)` throws `/unknown placeholder nope/`.
  - `long lists stop at 15`: with 17 red topics (a generated master), the red section has 15 topic lines and `- ועוד 2`.
  - `upcoming lessons are the tutor's own, soonest first`:
    - three bookings: the tutor's tomorrow, the tutor's yesterday, another tutor's tomorrow;
    - only the first is listed, with `projectName` `'Test Student'`;
    - a cancelled booking is not listed;
    - its `files` lists one untrashed `family-file` row in its lesson's `family-files` folder and skips a trashed one.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/prep.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the four modules.
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the five files with the message "Prep: the ChatGPT prompt and the upcoming lessons".

### Task 4: Filing a report

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 8)
- Create: `frontend/lib/server/reports/file.ts`
- Create: `frontend/lib/server/reports/view.ts`
- Test: `tests/unit/backend/tutor/report-file.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`enqueueJob`); `recordTreeEvents`, `readStudentTree`, `inTransaction`, `Tutor` (plan 2); `inScope` (`frontend/lib/tree/colors.ts`); `bookingTopics` (plan 3b's `frontend/lib/tree/topics.ts`); `getBooking` (plan 3b); `lessonTopic` (Task 3).
- Produces:

```ts
// file.ts
export const PDF_MAX_BYTES = 40 * 1024 * 1024, NOTE_MAX = 1000, MARKS_MAX = 60;
export interface ReportMark { node: string; color: 'yellow' | 'red' | 'green' }
export type ReportFieldError = 'pdf-missing' | 'pdf-type' | 'pdf-size' | 'note' | 'marks';
export type FileReportResult =
  | { kind: 'filed'; reportId: number }
  | { kind: 'invalid'; errors: ReportFieldError[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'cancelled' | 'not-started' | 'already' };
export function parseMarks(raw: unknown): ReportMark[] | null; // a JSON string of [{node, color}]; null on any bad shape, color, duplicate or more than MARKS_MAX
export function fileReport(
  deps: { db: DatabaseSync; master: MasterTree; now: () => Date },
  a: { tutor: Tutor; bookingId: number; pdf: Uint8Array | null; note: string; marks: ReportMark[] | null },
): FileReportResult;
export const REPORT_JOB_KINDS: readonly ['report.notes', 'report.games', 'report.homework'];
// view.ts
export interface ReportTopic { key: string; title: string; emoji: string; color: Color; skills: { key: string; title: string; color: Color }[] }
export interface ReportFormView {
  bookingId: number; studentId: number; studentName: string; firstName: string; start: string; minutes: number; topic: string;
  preselect: string | null;                                    // the booking's topic key
  strands: { title: string; topics: ReportTopic[] }[];          // bookingTopics order; in-scope skills only
  filed: null | { reportId: number; note: string; notes: 'waiting' | 'stored' | 'failed' };
}
export function reportFormView(db: DatabaseSync, master: MasterTree, tutor: Tutor, bookingId: number): ReportFormView | 'not-found' | 'forbidden';
export function reportExists(db: DatabaseSync, bookingId: number): boolean;
```

- Migration 8 `reports`:

```sql
CREATE TABLE lesson_reports (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  student_id INTEGER NOT NULL REFERENCES students(id), tutor_id INTEGER NOT NULL REFERENCES tutors(id),
  note TEXT NOT NULL DEFAULT '', pdf_size INTEGER NOT NULL CHECK (pdf_size > 0), pdf_sha256 TEXT NOT NULL,
  notes_file_id INTEGER REFERENCES drive_files(id), created_at TEXT NOT NULL);
CREATE INDEX lesson_reports_student ON lesson_reports(student_id);
CREATE TABLE report_uploads (report_id INTEGER PRIMARY KEY REFERENCES lesson_reports(id), bytes BLOB NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE report_prompts (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), sent_at TEXT NOT NULL);
```

**`fileReport`, in order:**
1. **The booking.** No booking gives `not-found`. A tutor who is neither the booking's tutor nor `owner` gets `forbidden`. A status `cancelled` gives `cancelled`. A `start > now` gives `not-started`.
2. **The fields**, all checked before writing; every failing field is listed:
   - `pdf` null or empty → `pdf-missing`; larger than `PDF_MAX_BYTES` → `pdf-size`; not starting with the bytes of `%PDF-` → `pdf-type`;
   - the trimmed note longer than `NOTE_MAX` → `note`;
   - `marks` null, or a node that is not a master topic with an in-scope skill nor an in-scope master skill for the student's current scope → `marks`.
3. **One `inTransaction`:**
   - a report for the booking → `already`;
   - insert `lesson_reports` with the SHA-256 and size;
   - `recordTreeEvents` with one event per mark: source `report`, `actorTutorId` the tutor, ref `report:<id>`, `at` now;
   - insert `report_uploads`;
   - `enqueueJob` for each of `REPORT_JOB_KINDS` with key `report:<id>:<suffix>` (`notes`, `games`, `homework`), `studentId`, and payload `{ reportId }`.
4. → `filed`.

- **`reportFormView`:** `filed.notes` is `stored` when `notes_file_id` is set, `failed` when the `report.notes` job is `failed`, else `waiting`.

- [ ] **Step 1: Write the failing tests.** Fixture tree, a grade-8 student, a booked 90-minute lesson that started an hour before `now`, the booking's tutor, another tutor and an owner. `pdf` is `Buffer.from('%PDF-1.7\n…')`.
  - `a report saves marks as events and queues its jobs`:
    - `fileReport` with marks `alg.mid` red and `alg.base.a` green gives `filed`;
    - `readStudentTree` shows `alg.mid` red, with both events carrying source `report`, ref `report:<id>` and the tutor's id;
    - `report_uploads` holds the exact bytes;
    - `jobs` has three rows, keys `report:<id>:notes`, `…:games` and `…:homework`, all `queued`.
  - `a second report for the same lesson is refused and writes nothing`: a second `fileReport` gives `refused/already`; `tree_events` count and `jobs` count are unchanged.
  - `marks outside the student's scope or the master are refused`. Each gives `invalid` with `marks`, and `lesson_reports`, `tree_events` and `jobs` stay empty:
    - `hs.four` (grade 10, gray for this student);
    - `nope`;
    - `alg.mid` twice;
    - color `gray`;
    - 61 marks;
    - the string `'not json'`.
  - `a file that is not a PDF is refused`: PNG bytes give `invalid` with `pdf-type`; null gives `pdf-missing`; `PDF_MAX_BYTES + 1` bytes starting with `%PDF-` give `pdf-size`. Nothing is written.
  - `only the lesson's tutor or the owner can file`: the other tutor gets `forbidden`; the owner gets `filed`.
  - `a lesson must have started and not be cancelled`: a booking starting in an hour gives `not-started`; a cancelled one gives `cancelled`.
  - `a report with no marks and a note is fine`: marks `[]` and a note of 1000 characters give `filed`; 1001 characters give `invalid` with `note`.
  - `the form view lists in-scope topics with their colors`: `alg.base` appears with color `white`; `hs.four` does not appear; `preselect` is the booking's topic key; after filing, `filed.notes` is `waiting`.
  - `reports waiting lists unreported lessons from the last 30 days`, using Task 3's `reportsWaiting`: a lesson that ended 31 days ago and a reported one are left out; an unreported one from yesterday is listed.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/report-file.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** migration 8, `file.ts` and `view.ts`.
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the four files with the message "Reports: file a lesson report in one transaction".

### Task 5: The lesson-notes upload job

**Files:**
- Create: `frontend/lib/server/reports/notes-job.ts`
- Test: `tests/unit/backend/tutor/notes-job.test.mjs`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4; `ensureFolders`, `studentFolders`, `lessonFolders` (plan 3a Task 4); `storeFile`, `sha256Hex` (plan 3a Task 5); `israelDay` (`src/lib/dates.ts`).
- Produces:

```ts
export class JobError extends Error { code: string }               // code such as 'drive-unavailable'
export function notesUploadHandler(deps: { drive: () => DriveApi | null }): JobHandler; // for kind 'report.notes'
```

**Behavior, for payload `{ reportId }`:**
1. A report whose `notes_file_id` is set and has no `report_uploads` row is done: return.
2. `drive()` null → throw `JobError('drive-unavailable')`.
3. `ensureFolders` for `studentFolders(student)` then `lessonFolders(studentId, bookingId, israelDay(start))`.
4. Reuse an untrashed `drive_files` row in the lesson folder with kind `lesson-notes` and the report's `pdf_sha256`. Otherwise `storeFile` with name `lesson-notes.pdf`, MIME `application/pdf` and the student's id.
5. One `inTransaction`: set `notes_file_id`, then delete the `report_uploads` row.

- [ ] **Step 1: Write the failing tests** with plan 3a's `fakeDrive` after `setUpRoot`, and a filed report from Task 4's setup:
  - `the PDF lands in the lesson folder and leaves the database`:
    - `runDueJobs` with `{ 'report.notes': notesUploadHandler(...) }` gives `ran: 1`;
    - the `drive_files` row has kind `lesson-notes`, name `lesson-notes.pdf`, folder key `students/s<id>/lessons/b<id>`, and the report's SHA-256;
    - `lesson_reports.notes_file_id` is that row's id;
    - `report_uploads` is empty.
  - `without Drive the notes wait and nothing is lost`:
    - with `drive: () => null`, the job is `queued` with `lastError` `'drive-unavailable'`;
    - `report_uploads` still holds the bytes;
    - after eight failed attempts the job is `failed` and the bytes are still there;
    - `retryJob`, then a run with Drive, stores the file.
  - `a failed upload is retried`: `fail.upload = 'network'` once gives `lastError` `'drive:network'`; the next due run stores the file once.
  - `a retry after a crash reuses the uploaded file`: after a run whose final transaction throws (stub `report_uploads` deletion with a trigger that raises), drop the trigger and move the clock past `runAfter`. The next run makes no second `upload` call, and the report points at the first file.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/notes-job.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `notes-job.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Reports: upload the lesson PDF to Drive in a job".

### Task 6: WhatsApp message and the report reminder

**Files:**
- Create: `frontend/lib/server/reports/whatsapp.ts`
- Create: `frontend/lib/server/reports/reminder.ts`
- Create: `frontend/lib/server/cron.ts`
- Test: `tests/unit/backend/tutor/whatsapp-reminder.test.mjs`

**Interfaces:**
- Consumes: `issueSentLink` (plan 2); `MailMessage`, `Mailer`; `waNumber` (`src/lib/contact.ts`); `lessonWhen` (`src/lib/dates.ts`); `getBooking`.
- Produces:

```ts
// whatsapp.ts
export function familyMessage(f: { tutorName: string; studentFirstName: string; link: string }): string;
export function whatsappUrl(phone: string, text: string): string;   // https://wa.me/<waNumber(phone)>?text=<encodeURIComponent(text)>
export function sendToFamilyUrl(db: DatabaseSync, bookingId: number, siteUrl: string, now: Date): string;
// reminder.ts
export const SETTLE_MS = 30 * 60_000, CHASE_MS = 3 * 86_400_000;
export function reminderCandidates(db: DatabaseSync, now: Date): { bookingId: number; tutorEmail: string; tutorName: string; studentName: string; start: string }[];
export function reportPromptEmail(to: string, f: { tutorName: string; studentName: string; start: string; link: string }): MailMessage;
export function sendReportPrompts(deps: { db: DatabaseSync; mailer: Mailer | null; siteUrl: string; now: () => Date }):
  Promise<{ considered: number; emailed: number; failed: number }>;
// cron.ts
export function cronAuthorized(given: string | null, expected: string | null | undefined): boolean; // constant time; false without a key
```

**Behavior:**
- **`sendToFamilyUrl`:**
  - The link is `${siteUrl}/signin/link?t=<issueSentLink(studentId, contactEmail)>`.
  - If the contact email is no longer on the student, it uses the student's payer email.
  - If neither works, it uses `${siteUrl}/signin`.
- **`reminderCandidates`:** booked lessons whose `end` is between `now − CHASE_MS` and `now − SETTLE_MS`, with no report and no `report_prompts` row, oldest first.
- **`sendReportPrompts`:**
  - For each candidate it sends `reportPromptEmail` with link `${siteUrl}/tutor/report/<bookingId>`. Only after a successful send it inserts `report_prompts`.
  - A send failure counts in `failed` and is retried on the next run.
  - With no mailer, everything counts as failed and nothing is marked.

**`familyMessage`, exact:**

```
שלום, כאן {tutorName} ממאה בקליק.
סיימנו את השיעור עם {studentFirstName}. סיכום השיעור והדף מהשיעור מחכים בדף האישי, ושם יופיע גם התרגול:
{link}
```

**`reportPromptEmail`, exact.** `{when}` is `{date} בשעה {time}` from `lessonWhen(start)`. HTML escapes every value, as plan 3b's emails do.
- Subject: `דיווח שיעור: {studentName}, {when}`
- Text:

```
שלום {tutorName},

השיעור עם {studentName} הסתיים ({when}), והדיווח עוד לא נשמר. אפשר למלא אותו כאן:
{link}

אם כבר דיווחת, אפשר להתעלם מהמייל.

מאה בקליק
```

- [ ] **Step 1: Write the failing tests:**
  - `the WhatsApp link goes to the family's phone with the message`:
    - `whatsappUrl('050-123-4567', 'שלום')` is `'https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D'`;
    - `sendToFamilyUrl` decodes to a text containing `סיימנו את השיעור עם Test` and `https://site.example/signin/link?t=`.
  - `the WhatsApp link signs in for the browser session only`: `redeemLink` on its token gives the student, and the `sign_in_links` row has kind `sent`. Plan 2's own tests already prove that a sent link makes a session cookie without `Max-Age`.
  - `a removed contact email falls back to the payer`.
  - `the reminder waits 30 minutes and gives up after 3 days`: lessons that ended 10 minutes, 2 hours and 4 days ago give one candidate, the 2-hour one.
  - `a reminder is sent once and only after it went out`:
    - a mailer that throws gives `failed: 1`, and `report_prompts` is empty;
    - a working mailer then gives `emailed: 1`, sent to the booking tutor's email, with the subject starting `דיווח שיעור: Test Student, `;
    - a third run gives `considered: 0`.
  - `a reported lesson is not chased`.
  - `the cron key is checked in constant time and never open`: `cronAuthorized('k','k')` is true; `('k','K')`, `('k','')`, `(null,'k')` and `('k', undefined)` are false.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/whatsapp-reminder.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the four files with the message "Reports: WhatsApp message and the report reminder".

### Task 7: The review list shell

**Files:**
- Create: `frontend/lib/server/review/list.ts`
- Test: `tests/unit/backend/tutor/review-list.test.mjs`

**Interfaces:**
- Consumes: `failedJobs` (Task 1); `openIssues`, `getStoredFile` (plan 3a Task 5); `Tutor`.
- Produces:

```ts
export type ReviewItem =
  | { kind: 'job-failed'; jobId: number; jobKind: string; studentId: number | null; studentName: string | null; text: string; at: string }
  | { kind: 'file-issue'; fileId: number; problem: 'missing' | 'changed'; fileName: string; studentName: string | null; text: string; at: string };
// Plan 5 adds 'homework-approval' and 'answers-to-mark' members.
export const JOB_FAILED_TEXT: Readonly<Record<string, string>>;
export function reviewList(db: DatabaseSync, tutor: Tutor): ReviewItem[]; // newest first
export function canRetryJob(db: DatabaseSync, tutor: Tutor, jobId: number): boolean;
```

**Behavior:**
- A tutor sees items whose student is theirs (`students.tutor_id`). The owner sees every item, and the only one to see items with no student (library and backup files).
- `text` for a failed job is `JOB_FAILED_TEXT[kind]`, or the fallback. For a file issue it is the line for its problem.

**Copy, exact:**

| Where | Hebrew |
|---|---|
| `report.notes` failed | הדף מהשיעור לא נשמר ב־Drive. הדיווח והסימונים במפה כן נשמרו. |
| `report.games` failed | משחקי התרגול מהשיעור לא נוצרו. |
| `report.homework` failed | טיוטת שיעורי הבית מהשיעור לא נוצרה. |
| other kind failed | פעולה ברקע לא הושלמה. |
| retry button | לנסות שוב |
| file changed | הקובץ <bdi>{fileName}</bdi> שונה ב־Drive מחוץ לאתר, ולכן אנחנו לא מציגים אותו. |
| file missing | הקובץ <bdi>{fileName}</bdi> נמחק מ־Drive, ולכן אנחנו לא מציגים אותו. |

- [ ] **Step 1: Write the failing tests:**
  - `a failed job shows to its student's tutor and the owner`: a failed `report.notes` job for the tutor's student is listed for that tutor and the owner, with `text` from the table and the student's name, and not for another tutor.
  - `every report job kind has its own text`: each of `REPORT_JOB_KINDS` is a key of `JOB_FAILED_TEXT`.
  - `a file issue shows once, until the file reads clean`: an open `changed` issue gives one item; after `resolved_at` is set, none.
  - `library and backup issues go to the owner only`.
  - `only the student's tutor or the owner can retry`: `canRetryJob` is true for them and false for another tutor and for a job that is not `failed`.
  - `an empty list is empty`: a fresh database gives `[]`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/review-list.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `list.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Review list: failed jobs and Drive file issues".

### Task 8: Serving files and the ZIP

**Files:**
- Create: `frontend/lib/server/files/serve.ts`
- Create: `frontend/lib/server/files/zip.ts`
- Test: `tests/unit/backend/tutor/files.test.mjs`

**Interfaces:**
- Consumes: `readStoredFile`, `getStoredFile`, `IntegrityError`, `StoredFile` (plan 3a); `Session` (plan 2); `familyFiles` (Task 3); `getBooking`.
- Produces:

```ts
// zip.ts (pure)
export function zipStored(entries: { name: string; bytes: Uint8Array }[], date: Date): Uint8Array;
// STORE method, UTF-8 names (flag bit 11), CRC-32 from node:zlib; a repeated name becomes "name (2).ext"
// serve.ts
export type FileAccess = 'ok' | 'forbidden' | 'not-found';
export function fileAccess(db: DatabaseSync, session: Session | null, file: StoredFile | null): FileAccess;
export function serveFile(deps: { db: DatabaseSync; drive: () => DriveApi | null; now: () => Date }, session: Session | null, fileId: number): Promise<Response>;
export function serveBookingFiles(deps: { db: DatabaseSync; drive: () => DriveApi | null; now: () => Date }, session: Session | null, bookingId: number): Promise<Response>;
```

**Who may read a file (`fileAccess`):**
- Unknown or trashed → `not-found`.
- A tutor session: files with a student, when the tutor is that student's tutor or the owner. A file with no student is owner-only. Kind `backup` is never served.
- A family session: only kinds `lesson-notes` and `answer-file`, only when `session.studentId` equals the file's student.
- No session → `forbidden`.

**Responses:**
- `serveFile` gives 200 with the row's `Content-Type`, `Content-Length`, `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. Every type except `application/pdf` also gets `Content-Security-Policy: sandbox`. Chrome refuses to show a PDF under `sandbox`.
  - `Content-Disposition` is `inline` for PDF and images, else `attachment`, with `filename*=UTF-8''<encoded name>`.
  - `forbidden` → 403, `not-found` → 404. No Drive → 503.
  - An `IntegrityError` → 409. The issue is already recorded by `readStoredFile`.
  - The body of every error is plain text in Hebrew, as in the copy table.
- `serveBookingFiles` checks the booking like Task 4: the booking's tutor or the owner. It reads every `familyFiles` row and answers `application/zip` named `family-files-b<id>.zip`. A file that fails its check is left out, and the answer header `X-Files-Skipped` gives the count. With no files it gives 404.

**Copy, exact (error bodies):**

| Status | Hebrew |
|---|---|
| 403 | אין לכם גישה לקובץ הזה. |
| 404 | הקובץ לא נמצא. |
| 409 | הקובץ שונה או נמחק ב־Drive, ולכן אנחנו לא מציגים אותו. כתבו לנו בוואטסאפ ונשלח אותו שוב. |
| 503 | הקבצים לא זמינים כרגע, כי האתר לא מחובר ל־Drive. נסו שוב בעוד כמה דקות. |

- [ ] **Step 1: Write the failing tests** (`fakeDrive`, files stored through `storeFile`):
  - `the ZIP holds every file intact`:
    - for two entries (`a.pdf`, and `תמונה.jpg` twice), the bytes start with `PK\x03\x04`;
    - the end record says 3 entries;
    - each local header's CRC equals `zlib.crc32` of its bytes;
    - the names are `a.pdf`, `תמונה.jpg` and `תמונה (2).jpg`.
  - `a family sees only its own student's lesson notes`. For a family session on student A:
    - A's `lesson-notes` gives 200 with `Content-Disposition` starting `inline`;
    - B's `lesson-notes` gives 403;
    - A's `family-file` gives 403;
    - a library `game-version` gives 403;
    - a session with `studentId: null` gives 403.
  - `a tutor sees only their own students' files`: the student's tutor gets 200; another tutor gets 403; the owner gets 200; nobody gets a `backup`.
  - `a changed file is not served`: after changing the fake's bytes, the answer is 409 with the 409 copy, and `openIssues` has one row.
  - `a booking's files download as one ZIP`: two family files give a ZIP with two entries; another tutor gets 403; one changed file gives a ZIP with one entry and `X-Files-Skipped: 1`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/files.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `zip.ts` and `serve.ts`.
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** the three files with the message "Files: authorized downloads and the booking ZIP".

### Task 9: HTTP handlers, routes and the runner at startup

**Files:**
- Create: `frontend/lib/server/tutor/handlers.ts`
- Create: `frontend/lib/server/tutor/default-deps.ts`
- Modify: `frontend/instrumentation.ts`
- Modify: `frontend/proxy.ts` (exclude `tutor/report/[^/]+/submit$` from the matcher)
- Create: `frontend/app/tutor/report/[booking]/submit/route.ts`
- Create: `frontend/app/tutor/jobs/retry/route.ts`
- Create: `frontend/app/tutor/bookings/[booking]/files/route.ts`
- Create: `frontend/app/files/[id]/route.ts`
- Create: `frontend/app/cron/report-prompt/route.ts`
- Test: `tests/unit/backend/tutor/handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–8; `postGuard`, `respond`, `seeOther` (plan 3a's `http.ts`); `readSession`, `readCookie`, `SESSION_COOKIE` (plan 2); `connectedDriveApi`, `driveConfig` (plan 3a); `gmailMailer`, `database`, `masterTree`.
- Produces:

```ts
export interface TutorLoopDeps { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; mailer: Mailer | null;
  now: () => Date; siteUrl: string; cronKey: string | null; kick: () => void }
export function createTutorLoopHandlers(deps: TutorLoopDeps): {
  submitReport(req: Request, bookingId: string): Promise<Response>;  // POST multipart: pdf, note, marks
  retryJob(req: Request): Promise<Response>;                         // POST form: job → 303 /tutor
  file(req: Request, fileId: string): Promise<Response>;             // GET
  bookingFiles(req: Request, bookingId: string): Promise<Response>;  // GET
  reportPrompt(req: Request): Promise<Response>;                     // POST, X-Cron-Key
};
// default-deps.ts
export function tutorLoopHandlers(): ReturnType<typeof createTutorLoopHandlers>; // memoized
export function startDefaultJobRunner(): void;  // once per process; handlers { 'report.notes': notesUploadHandler }
```

**Behavior:**
- **`submitReport`:**
  - refuses a `content-length` over `PDF_MAX_BYTES + 1 MB` with 413 before reading the body, and a missing length with 411;
  - is behind `postGuard`; a session that is not a tutor gets 403; a non-numeric id gets 404;
  - calls `fileReport`, then `kick()` on `filed`;
  - answers JSON with `Cache-Control: no-store`.

  | Result | Status |
  |---|---|
  | `filed` | 200 `{kind:'filed', reportId}` |
  | `invalid` | 400 `{kind:'invalid', errors}` |
  | `refused` `already` | 409 |
  | `refused` `not-started`, `cancelled` | 422 |
  | `refused` `forbidden` | 403 |
  | `refused` `not-found` | 404 |

- **`retryJob`:**
  - is behind `postGuard`;
  - `canRetryJob`, else 403;
  - `retryJob`, then `kick()`, then 303 to `/tutor`.
- **`reportPrompt`:**
  - `cronAuthorized(req.headers.get('x-cron-key'), cronKey)`, else 401 JSON `{error:'unauthorized'}`;
  - calls `sendReportPrompts`;
  - answers 200 with its counts, or 503 when `failed > 0` and `emailed === 0`, so the systemd unit fails and the journal shows it.
- **`default-deps.ts`:**
  - `drive` is `() => connectedDriveApi({db, config: driveConfig(), now: () => new Date()})`.
  - `kick` calls the runner started by `startDefaultJobRunner`, or does nothing.
  - `cronKey` is `CRON_KEY`.
- **`instrumentation.ts`:** inside the `nodejs` runtime check and before the `MEABECLICK_NEXT_API_ENTRY` early return, it calls `startDefaultJobRunner()` unless `MEABECLICK_JOBS === 'off'`. It is imported dynamically. A failed start is logged and does not stop the app, so the old API runtime keeps working.
- **Re-pointing** `server/meabeclick-report-prompt.service` from `/api/reports/prompt` to `/cron/report-prompt` is plan 7's cutover step. *Ruling:* the old backend's reminder keeps running until then.

- [ ] **Step 1: Write the failing tests** (`:memory:` db with sessions made by plan 2's `createSession`, a fake `kick` that counts):
  - `a filed report answers 200 and kicks the runner`: a multipart POST with a PDF, `marks` `[{"node":"alg.mid","color":"red"}]` and a note gives 200 `{kind:'filed'}`, and `kick` ran once.
  - `report results map to statuses`: one case each for `invalid` (400), `already` (409), `not-started` (422), `forbidden` (403) and a family session (403).
  - `a body that is too big is refused before reading it`: `content-length` 50 MB gives 413, and `lesson_reports` is empty.
  - `a cross-site submit is refused`: an evil Origin gives 403.
  - `retrying a failed job goes back to the dashboard`: 303 to `/tutor`, the job is `queued`, and `kick` ran. Another tutor gets 403.
  - `the report reminder needs the cron key`: a missing or wrong key gives 401 and sends nothing; the right key gives 200 `{considered, emailed, failed}`; a throwing mailer with one candidate gives 503.
  - Source checks:
    - each `route.ts` above matches `/tutorLoopHandlers\(\)\.\w+\(req/` and has at most 6 lines;
    - `submit` and `retry` and `report-prompt` export only `POST`; `files` export only `GET`;
    - `frontend/proxy.ts`'s matcher string contains `tutor/report/[^/]+/submit$`;
    - `frontend/instrumentation.ts` contains `startDefaultJobRunner` before `MEABECLICK_NEXT_API_ENTRY`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/handlers.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the handlers, the default deps, the routes, the proxy change and the instrumentation change. Route files take `{ params }` and pass `(await params).booking` or `.id`.
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** every file above with the message "Tutor loop: routes, cron reminder and the job runner at startup".

### Task 10: Dashboard sections, prep card and report page

**Files:**
- Modify: `frontend/app/tutor/page.tsx`
- Create: `frontend/app/tutor/prep-card.tsx` (client)
- Create: `frontend/app/tutor/review-list.tsx`
- Create: `frontend/app/tutor/report/[booking]/page.tsx`
- Create: `frontend/app/tutor/report/[booking]/report-form.tsx` (client)
- Test: `tests/unit/backend/tutor/pages.test.mjs`

**Interfaces:**
- Consumes: `upcomingLessons`, `reportsWaiting` (Task 3); `reportFormView` (Task 4); `sendToFamilyUrl` (Task 6); `reviewList` (Task 7); `currentSession` (plan 2); `planLabel`, `lessonWhen`.
- Produces: pages only. Plan 6 adds the fourth section (students), the calendar alert, the payment label and the tree view.

**Behavior:**
- **`/tutor`** (tutor session, else `redirect('/signin')`). Three `<section>`s in this order, each with an `<h2>`:
  1. **Upcoming lessons:** one `PrepCard` per `upcomingLessons` row.
  2. **Reports waiting:** one row per `reportsWaiting` lesson, linking to `/tutor/report/<id>`.
  3. **The review list:** `ReviewList` with `reviewList(db, tutor)`. A `job-failed` item has a POST form to `/tutor/jobs/retry` with `job`.

  Plan 3a's owner link `חיבור ל־Drive` stays.
- **`PrepCard`:**
  - shows the time, `planLabel(minutes)`, the topic and the Project name;
  - a "copy name" button and a "copy prompt" button, both using `navigator.clipboard.writeText`, and an `aria-live="polite"` line;
  - a `<details>` with the prompt in a read-only `<textarea>` as the fallback;
  - the files as links to `/files/<id>`, plus "download all" to `/tutor/bookings/<id>/files` when there is more than one.
- **`/tutor/report/[booking]`:**
  - `not-found` → `notFound()`; `forbidden` → `redirect('/tutor')`.
  - Unfiled: `ReportForm`.
  - Filed: the filed line, the notes status line, the note, and the WhatsApp button. The button is an `<a>` to `sendToFamilyUrl(...)`, with `target="_blank"` and `rel="noopener"`. It is computed on each render, so the link is fresh.
- **`ReportForm`:**
  - a file input `accept="application/pdf"`;
  - one block per strand, with its topics in order; the `preselect` topic comes first and open;
  - per topic, three toggle buttons with `aria-pressed` and a clear button, and a `<details>` with the same buttons per skill;
  - the note `<textarea maxLength={1000}>`;
  - submit with `fetch` and `FormData` (`marks` as JSON). On `filed`, `router.refresh()`. On an error, the chosen file, marks and note stay, and each field error shows under its field.
  - Show each node's current color as a dot with its name for screen readers.

**Copy, exact:**

| Where | Hebrew |
|---|---|
| section 1 heading | שיעורים קרובים |
| section 1 empty | אין שיעורים קרובים. שיעורים שיוזמנו באתר יופיעו כאן. |
| prep card heading | הכנה ב־ChatGPT |
| project name label | שם הפרויקט ב־ChatGPT |
| copy name button | העתקת השם |
| copy prompt button | העתקת הפרומפט |
| copied | הועתק. |
| copy failed | לא הצלחנו להעתיק. פתחו את הפרומפט למטה והעתיקו אותו ידנית. |
| prompt details | הצגת הפרומפט |
| files label | קבצים מהמשפחה |
| no files | המשפחה לא צירפה קבצים. |
| download all | הורדת כל הקבצים |
| section 2 heading | דיווחים שמחכים |
| section 2 empty | כל השיעורים דווחו. |
| report link | דיווח שיעור |
| section 3 heading | לבדיקה |
| section 3 empty | אין כרגע מה לבדוק. שיעורי בית לאישור ותשובות לבדיקה יופיעו כאן. |
| report title | דיווח שיעור: {studentName} |
| report subtitle | {date} בשעה {time} · {planLabel} |
| PDF label | הדף מ־Notability (PDF) |
| PDF hint | עד 40 MB |
| marks legend | מה עשינו בשיעור |
| marks hint | סמנו רק את הנושאים שעבדתם עליהם. |
| yellow button | נלמד |
| red button | קשה |
| green button | הובן |
| clear button | ניקוי |
| skills toggle | יכולות |
| color names (screen readers) | אפור / לבן / צהוב / אדום / ירוק |
| note label | הערה קצרה (לא חובה) |
| note hint | המשפחה תראה אותה בדף האישי, והיא תיכנס לפרומפט של השיעור הבא. |
| submit | שמירת הדיווח |
| submitting | שומרים את הדיווח… |
| error pdf-missing | חסר הקובץ מ־Notability. |
| error pdf-type | הקובץ הזה לא PDF. ייצאו מ־Notability כ־PDF ונסו שוב. |
| error pdf-size | הקובץ גדול מ־40 MB. ייצאו אותו שוב באיכות נמוכה יותר. |
| error note | ההערה ארוכה מ־1000 תווים. קצרו אותה. |
| error marks | אחד הנושאים לא שייך לכיתה של התלמיד/ה. רעננו את הדף ונסו שוב. |
| error already | הדיווח על השיעור הזה כבר נשמר. רעננו את הדף. |
| error not-started | אפשר לדווח רק אחרי שהשיעור התחיל. |
| error cancelled | השיעור הזה בוטל, אז אין מה לדווח. |
| error other | לא הצלחנו לשמור את הדיווח. הקובץ והסימונים עדיין כאן, נסו שוב. |
| filed | הדיווח נשמר והמפה עודכנה. |
| notes waiting | הדף מהשיעור בדרך ל־Drive. |
| notes stored | הדף מהשיעור שמור ב־Drive. |
| notes failed | הדף מהשיעור לא נשמר ב־Drive. אפשר לנסות שוב מהרשימה "לבדיקה" בלוח הבקרה. |
| WhatsApp button | שליחת הסיכום בוואטסאפ |

- [ ] **Step 1: Write the failing tests:**
  - `every report error has copy`: a source check that `report-form.tsx` contains each error string of the table, and that each `ReportFieldError` and refusal code from Task 4 has an entry in its message map.
  - `the dashboard has its three sections in order`: a source check that `page.tsx` contains `שיעורים קרובים`, `דיווחים שמחכים` and `לבדיקה` in that order.
  - `the WhatsApp button is a plain link`: a source check that the report page uses `sendToFamilyUrl` and renders `rel="noopener"`, with no `fetch`.
  - `the copy has no banned words`: the Hebrew runs in the five files (matches of `/[\u05D0-\u05EA][^"'<>{}\n]*/g`) contain none of `ניתן`, `אנא`, `בעת`, `אירעה`, `!` or `—`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/tutor/pages.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the pages. Read `frontend/DESIGN.md` first, and use `frontend/components/ui/`. The color buttons use the tree's color tokens and work at 390 px.
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`. Expected: PASS, exit 0.
- [ ] **Step 5: Smoke test.**
  1. On a scratch database, make a tutor (`scripts/backend/add-tutor.mjs`) and insert a student, a tree and a booked lesson that started an hour ago.
  2. Start `npm --prefix frontend run dev` with `SITE_URL=http://localhost:3001`, `CRON_KEY=k` and no Google env.
  3. Sign in as the tutor with a session row made by plan 2's `createSession`, and check:
     - `/tutor` lists the lesson under `דיווחים שמחכים`;
     - a `curl -F pdf=@<a small PDF> -F 'marks=[]'` POST to `/tutor/report/<id>/submit`, with the session cookie and `Origin: http://localhost:3001`, gives 200;
     - `/tutor/report/<id>` shows `הדף מהשיעור בדרך ל־Drive.` and a `https://wa.me/972…` link;
     - after 8 attempts (move `run_after` back by hand with `sqlite3`), `/tutor` shows `לנסות שוב`;
     - `curl -X POST -H 'X-Cron-Key: k' http://localhost:3001/cron/report-prompt` gives 200 JSON.
  4. Stop the server.
- [ ] **Step 6: Commit** every file above with the message "Tutor loop: dashboard sections, prep card and the report page".

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
Expected: every test passes, and the type check exits 0.

Run: `git grep -nE "from ['\"](\.\./)+src/lib/server|callmebot|BOOKING_EMAIL_TO|bookings_v2|new Date\(\)" -- frontend/lib/server/{jobs,prep,reports,review,files} frontend/lib/server/tutor/handlers.ts frontend/lib/server/cron.ts frontend/lib/tree/scope-label.ts`
Expected: no output. There is no old server code, no CallMeBot, no shared mailbox, no old tables, and no clock outside `tutor/default-deps.ts`.
