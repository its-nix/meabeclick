# Lean loop plan 5: Practice — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Practice closes the loop after each lesson:
- a filed report makes up to 3 short games and one homework draft, with a model on the server. Code checks every generated file, and no file names the student;
- each game and homework is a **library item** in Drive with immutable, fingerprinted version files, and games are also copied into the database;
- games are published to the student at once. A full play with at least 80% right turns the skill green;
- the homework waits in Nikol's review list. She reads it, edits or deletes questions, and approves one exact version;
- the student opens the homework as a page, answers each question with photos or a PDF, and submits. Nikol marks each answer, and the marks recolor the tree.

**Architecture:**
- **Ported, not rewritten.** The old game model and validator (`src/lib/learning/deck/model.ts`), the math renderer (`src/lib/learning/math.ts`, `src/lib/bidi.ts`), the Codex runner (`src/lib/server/lesson/{engine,spawn,agent-env,structured-output}.ts`) and the sample game player (`frontend/app/sample-game/sample-quiz.tsx`) are copied with their tests. Only the import paths change, plus the edits each task names.
- **Library.** One `library_items` row per `hw-`/`game-` item and one immutable `library_versions` row per saved file. Each row has the file's SHA-256 from plan 3a's `storeFile`. Version files are written through one function, `writeVersion`. It validates the file, runs the no-personal-details check, then uploads. So no other path can put a bad or personal file in `library/`.
- **Jobs.** Plan 4 already queues `report.games` and `report.homework` with payload `{reportId}`. Plan 5 registers their handlers:
  - `report.games` only chooses the skills. It then queues one `practice.game` job per skill, so each model call fits inside plan 4's 10-minute lease.
  - Model jobs run in a second runner, so a slow model never holds up the lesson-PDF uploads.
- **Grading on the server.** Answers never reach the browser. The player posts each attempt, and the server grades it with the ported `gradeDeckTask`, keeps the play's state in the database and records the result when every round is answered.
- **HTTP.** As in plans 2–4: handlers on web `Request`/`Response` in `createPracticeHandlers(deps)`, thin `route.ts` files.

**Tech Stack:** As plan 4, plus:
- the Codex CLI already in the production image (`@openai/codex@0.149.0`);
- `katex` (already in `frontend/package.json`);
- one new dependency, `heic-convert` (HEIC to JPEG in WebAssembly, because the prebuilt `sharp` cannot decode HEIC).

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`. Sections:
- "The loop" step 5;
- "Games (automatic)" and "Homework (Nikol approves, Nikol marks)";
- "A student's tree" (colors, events);
- "Drive → Layout, Rules, File formats, What the database records about Drive";
- "Tutor pages → Dashboard" section 3 (the review list);
- "Non-goals" (AI marking and answer keys).

Roadmap row 5. Code:
- plan 2: `frontend/lib/server/{db,migrations,accounts,tree-store,master}.ts`, `auth/*`, `frontend/lib/tree/*`;
- plan 3a: `frontend/lib/server/drive/*` and `http.ts`;
- plan 3b: `getBooking` and the `bookings` table;
- plan 4, from its plan text: the job queue and runner, `lesson_reports`, `REPORT_JOB_KINDS`, `JobError`, `scopeLabel`, the review list, `/files/<id>` and `tutor/default-deps.ts`.

## Global Constraints

**Carried from plans 2–4**
- Type stripping rules: no `enum`, `namespace` or constructor parameter properties; relative imports end in `.ts`; no `@/` alias under `frontend/lib/server/**`.
- `db` and the clock (`now: Date` or `now: () => Date`) are injected into every server function. No new module under `frontend/lib/server/**` calls `new Date()` or reads `process.env`, except `practice/default-deps.ts` and plan 4's `tutor/default-deps.ts`.
- Tests have no network: Drive, the model, the HEIC converter and the clock are fakes. The one subprocess a test may start is a stub script that the test itself writes to a temp dir, standing in for `codex`. Addresses are `@example.com`, names invented.
- Thin `route.ts` files only delegate to `practiceHandlers()`: at most 6 lines each.
- Server code may import the pure `src/lib/{plans,contact,dates,booking-files}.ts`, never `src/lib/server/**`. What it needs from `src/lib/learning/**` or `src/lib/server/lesson/**` is copied (ported) with its tests. Do not touch `src/**` or `templates/**`, or the old app's `frontend/app/**` pages.
  - New folders: `frontend/app/practice`, `frontend/app/tutor/homework`, `frontend/app/tutor/marking` and `frontend/app/tutor/notices`.
  - Plan 4's `frontend/app/tutor/review-list.tsx`, `frontend/lib/server/review/list.ts` and `frontend/lib/server/tutor/default-deps.ts` are modified (Tasks 11, 12 and 14).
- Hebrew copy follows `frontend/VOICE.md`. The copy in this plan is exact.
- Branch `feat/lean-tutoring-loop`. Migrations 1–8 are taken; this plan adds 9 and 10. Commit by path. Never push or merge.
- The test suite runs as `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs'`. The globs are quoted, and never replaced by directory arguments: the Node 25 on PATH fails on those.

**Practice (spec, verbatim)**
- Games: "Built from the report's marked nodes: the `basic` skills under or needed by nodes marked yellow or red." "Up to 3 games per report."
- "Reuse the existing game *kinds* (the player and its kinds are frontend code and stay). Content is generated by a model on the server … and validated by code (the "game" format below, the kind's own schema, and computed answer checks where the kind allows). Invalid content is retried, then dropped with a tutor notice — never shown to a student."
- "The database keeps a copy of each version keyed by its fingerprint, so a game loads fast and still plays when Drive is slow."
- "Published to the student page without approval (Lior's decision); the system records itself as the approver of the version."
- "A pass (≥80% correct on a full play) turns that skill green, with the game result as the event's evidence."
- Homework: "One homework per report, generated from the marked nodes; each question is tagged with the tree skills it tests."
- "She can read it, edit a question, delete a question, and approve. **Every save writes a new version file**; the database records which version she approved and its fingerprint, and the student always sees exactly that version. Approval is **per version, not per student**."
- "Up to 5 files per question; JPEG, PNG, HEIC (converted to JPEG on the server) or PDF; up to 15 MB each. The student can replace files until they submit. Answer files go to the student's folder in Drive."
- "Nikol marks each answer (correct / partly / wrong) with an optional comment. Correct → skill green; wrong → red; partly → yellow. The student sees the marks and comments."
- Library: "Library files never contain a student's name, school, booking or any other personal detail. Who an item was made for lives only in the database. The generation prompt forbids personal details, and before saving, the app rejects a file in which the student's first or last name appears."
- "Version files are **immutable**: a change is always a new `vN` file."
- "Every JSON file carries `format` and `formatVersion`." The `homework.vN.json` and `game.vN.json` shapes are the spec's "File formats" section, field for field.
- "Before showing any version file, the app checks its fingerprint against the database. A mismatch … means the file is not shown, and the tutor gets a notice."
- "Every color must trace to a dated event (a report mark, a game result, a homework mark, a manual override)."
- Non-goal: "AI marking of homework, AI-ready marking records and generated answer keys." No `solutions.vN.json` is generated, and nothing marks answers but the tutor.

**Values (builder's calls)**

| Setting | Value |
|---|---|
| Game kind generated and played | `quiz`, rounds with check kind `choice` or `number`, `model: null`, `grading: 'checked'` |
| Game rounds | 10 to 12 (the ported `GAME_MIN_ROUNDS`/`GAME_MAX_ROUNDS`), difficulty 1–3, ascending, at least two levels |
| A round counts as correct | its first attempt is correct (an attempt always comes before any hint or solution) |
| Full play, pass | every round attempted; pass when correct ÷ rounds ≥ `0.8` |
| Plays | at most 30 started per assignment per day |
| Homework, generated | 3 to 6 questions; from the report's marked nodes, all colors |
| Homework, after edits | 1 to 8 questions; prompt 1 to 1500 characters; title at most 120 |
| Question ids | `q1`…`qN` at generation; kept through edits, never renumbered |
| Answer files | at most 5 per question, 15 MB each; JPEG, PNG, HEIC (stored as JPEG), PDF; at most 100 uploads per student per day |
| Mark comment | optional; at most 500 characters after trimming |
| Generation | up to 3 model calls per item; calls 2 and 3 get the refusal reasons; a model call times out after 160 s |
| Model | Codex CLI, `codex exec` with `--output-schema`; model from `PRACTICE_MODEL`, else Codex's default for the login; reasoning effort `medium` |
| Math notation | `\( … \)` inline, `\[ … \]` or `$$ … $$` display, rendered by KaTeX (`strict: 'error'`); a single `$` is refused |
| Library ids | `libraryItemId(kind, library_items.id)`: one counter for both kinds |

- **Who may act:** a family session whose `studentId` is the assignment's student plays its games and answers its homework. The student's tutor (`students.tutor_id`), or a tutor with role `owner`, reviews, approves and marks.

## Review Focus

1. **The model is down, out of quota, or the process dies mid-job** (the Codex login expired, the usage limit hit, a deploy restarts the app). The report is not affected. Nothing half-made reaches a student. The job retries with backoff. A retry after a crash finishes the item it started, and never publishes a second game.
   → Task 6 tests `a model outage retries the job and publishes nothing` and `a retry after a crash does not publish a second game`.
2. **The model returns bad content**: wrong shape, a broken formula, a single `$`, a choice whose answer index is out of range, or a word problem that uses the student's own name. It is retried up to 3 times, then dropped with a tutor notice. It is never written to Drive and never shown.
   → Task 6 test `content naming the student is never saved`; Task 7 test `invalid homework three times is dropped with a notice`.
3. **Someone edits or deletes an approved version file in Drive by hand.** The homework page must not show it, and the tutor gets the notice. A game keeps playing only from a database copy whose fingerprint matches the approved version.
   → Task 3 tests `a changed homework file is not shown and is reported` and `a game plays from its copy, and a copy that does not match its fingerprint is refused`.
4. **A family session reaches beyond its own student.** For example, a sibling posts files to another student's homework, adds files after submitting, renames a `.docx` to `.jpg`, adds a sixth file, or posts `correct: true` instead of an answer. All are refused. The score always comes from the server's own grading.
   → Task 9 tests `only the student's own open homework takes files` and `a file that is not an image or a PDF is refused`; Task 4 test `the score is computed on the server, never taken from the browser`.
5. **Nikol saves from a stale tab, double-clicks approve, or edits after approving.** The student always sees exactly the approved version. A stale save writes nothing, and a second approval assigns nothing more.
   → Task 8 tests `a save from a stale page is refused and writes nothing` and `the student always sees the approved version, not a later draft`.

---

### Task 1: Port the math renderer and the game model

**Files:**
- Create: `frontend/lib/bidi.ts` (copy of `src/lib/bidi.ts`)
- Create: `frontend/lib/math-text.ts` (copy of `src/lib/learning/math.ts`; imports `./bidi.ts`)
- Create: `frontend/lib/practice/numeric.ts` (copy of `src/lib/learning/model.ts`)
- Create: `frontend/lib/practice/deck.ts` (copy of `src/lib/learning/deck/model.ts`; imports `../math-text.ts` and `./numeric.ts`)
- Test: `tests/unit/backend/practice/deck-fixture.mjs` (copy of `tests/visual-deck-fixture.mjs`)
- Test: `tests/unit/backend/practice/game-difficulty.test.mjs`, `tests/unit/backend/practice/lesson-control-characters.test.mjs` (copies of the `tests/unit/` files of the same names)
- Test: `tests/unit/backend/practice/math-text.test.mjs`

**Interfaces:**
- Consumes: nothing new.
- Produces (unchanged from the originals):

```ts
// math-text.ts
export function escapeHtml(value: unknown): string;
export function mathText(text: string, onError?: (error: unknown) => void): string; // HTML; a bad formula becomes <bdi data-math-error>
export function mathFormula(tex: string): string;
// bidi.ts
export function formulaRuns(text: string): { text: string; ltr: boolean }[];
// numeric.ts
export function numericAnswer(raw: unknown): number | null;
// deck.ts
export const GAME_MIN_ROUNDS = 10, GAME_MAX_ROUNDS = 12, GAME_LEVELS = 3;
export interface DeckTask { id: string; title: string; prompt: string; givens: string; objectiveId: string; support: 'guided' | 'independent';
  grading: 'checked' | 'tutor-review'; model: DeckModel | null;
  check: { kind: 'number' | 'choice' | 'region'; answer: number | number[]; options: string[] } | null;
  hints: string[]; solution: string; success: string; retry: string; difficulty: number | null }
export function visualGamesProblems(games: unknown, objectives: { id: string }[]): string[];
export function gradeDeckTask(task: DeckTask, input: unknown): boolean;
```

- [ ] **Step 1: Copy the tests.** Change only their import paths, to `frontend/lib/practice/deck.ts` and `./deck-fixture.mjs`. Then write `math-text.test.mjs`:
  - `inline and display formulas render with KaTeX`: `mathText('פתרו \\(x^2=4\\)')` contains `class="katex"` and `dir="ltr"`, and keeps `פתרו`. `mathText('\\[x\\]')` contains `katex-display`.
  - `a broken formula is marked, never thrown`: `mathText('\\(\\frac{1}\\)', e => (seen = e))` contains `data-math-error`, and `seen` is set.
  - `prose is escaped`: `mathText('<b>')` is `'&lt;b&gt;'`.
  - `a formula in Hebrew prose is one left-to-right run`: `formulaRuns('א. 8-x-3=5-x')` gives `[{text:'א. ',ltr:false},{text:'8-x-3=5-x',ltr:true}]`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/math-text.test.mjs tests/unit/backend/practice/game-difficulty.test.mjs`
  Expected: FAIL, because the modules do not exist.
- [ ] **Step 3: Copy the four modules.** Change only their import lines. Keep `visualLessonProblems` and the rest of `deck.ts` as they are: the ported tests use them.
- [ ] **Step 4: Run the suite**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs'`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add -- frontend/lib/bidi.ts frontend/lib/math-text.ts frontend/lib/practice/numeric.ts frontend/lib/practice/deck.ts tests/unit/backend/practice/deck-fixture.mjs tests/unit/backend/practice/game-difficulty.test.mjs tests/unit/backend/practice/lesson-control-characters.test.mjs tests/unit/backend/practice/math-text.test.mjs`, then `git commit -m "Practice: port the math renderer and the game model" -- <the same paths>`.

### Task 2: Library file formats and the no-personal-details check

**Files:**
- Create: `frontend/lib/practice/formats.ts`
- Create: `frontend/lib/practice/personal.ts`
- Test: `tests/unit/backend/practice/fixtures.mjs` (shared setup, not a test file)
- Test: `tests/unit/backend/practice/formats.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`visualGamesProblems`, `mathText`, `DeckTask`); `MasterTree`, `Level` (plan 1).
- Produces:

```ts
// formats.ts (pure)
export type Difficulty = 1 | 2 | 3;
export type GameKind = 'quiz' | 'region' | 'axis';
export interface LibraryTags { topics: string[]; skills: string[]; grade: number; levels: Level[]; difficulty: Difficulty }
export interface HomeworkQuestion { id: string; prompt: string; figure?: string; skills: string[] }
export interface HomeworkFile { format: 'meabeclick.homework'; formatVersion: 1; id: string; version: number; language: 'he';
  masterTreeVersion: number; tags: LibraryTags; title: string; questions: HomeworkQuestion[] }
export interface GameContent { title: string; intro: string; rounds: DeckTask[] }
export interface GameFile { format: 'meabeclick.game'; formatVersion: 1; id: string; version: number; language: 'he';
  masterTreeVersion: number; tags: LibraryTags & { kind: GameKind }; kind: GameKind; content: GameContent }
export type LibraryFile = HomeworkFile | GameFile;
export const HOMEWORK_LIMITS: { minQuestions: 1; maxQuestions: 8; promptMax: 1500; titleMax: 120 };
export const GAME_OBJECTIVE = 'skill';                 // every round's objectiveId
export function mathTextProblem(text: string, max: number): 'empty' | 'long' | 'math' | null;
export function homeworkProblems(raw: unknown, master: MasterTree): string[];
export function gameProblems(raw: unknown, master: MasterTree): string[];
export function playableProblems(file: GameFile): string[]; // what this plan's player can show
export function serializeLibraryFile(file: LibraryFile): Uint8Array; // JSON.stringify(file, null, 2) + '\n', UTF-8
// personal.ts (pure)
export function personalNameFound(text: string, names: { firstName: string; lastName: string }): boolean;
```

**Rules:**
- **`homeworkProblems`:**
  - `format`, `formatVersion` 1, `language` `'he'`;
  - `id` matches `/^hw-\d{6}$/`; `version` and `masterTreeVersion` are positive integers;
  - the title passes `mathTextProblem(title, 120)`;
  - 1–8 questions with unique ids matching `/^q[1-9]\d?$/`;
  - each prompt passes `mathTextProblem(prompt, 1500)`;
  - each question has at least one skill; every skill is a master skill key and appears in `tags.skills`;
  - `figure`, when present, matches `/^figures\/q[1-9]\d?\.png$/`;
  - tags: `topics` are master topic keys, and each owns at least one tag skill; `skills` is non-empty; `grade` is 1–12; `levels` is a subset of `[3,4,5]` and empty below grade 10; `difficulty` is 1–3;
  - no other keys at any level.
- **`gameProblems`:**
  - the envelope as above, with `id` matching `/^game-\d{6}$/`, `tags.kind === kind`, and exactly one tag skill;
  - `content` passes `visualGamesProblems([{ id: 'game', kind, ...content }], [{ id: GAME_OBJECTIVE }])`;
  - every round has `objectiveId === GAME_OBJECTIVE`.
- **`playableProblems`:** `kind === 'quiz'`, and every round has `grading 'checked'`, `model null` and check kind `choice` or `number`.
- **`mathTextProblem`:**
  - `'empty'` after trimming;
  - `'long'` over `max`;
  - `'math'` when the text has a single `$` (the ported regex) or `mathText` reports an error.
- **`personalNameFound`:**
  1. Normalize the text and the names: NFC, lower case, and drop the Hebrew points U+0591–U+05C7.
  2. Split every name on white space, `-` and `'`. Keep the parts of at least 2 letters.
  3. Split the text into words on every character that is not a letter.
  4. A word matches when it equals a name part, or equals one after removing up to two leading letters from `ו ה ב ל מ ש כ` (so `לדנה` and `ודנה` match `דנה`).

- [ ] **Step 1: Write `fixtures.mjs`.** It exports:
  - `quizContent()`: 10 rounds, `r1`…`r10`, difficulty 1,1,1,1,2,2,2,3,3,3. The odd rounds are `choice` with options `['\\(2\\)','\\(3\\)','\\(4\\)']` and answer 1; the even rounds are `number` with answer 6. Each has two hints, `success`, `retry`, `solution`, `objectiveId 'skill'`, `support 'independent'`, `grading 'checked'` and `model null`.
  - `gameFile(overrides)`: `game-000001`, version 1, master version 1, tags `{topics:['alg.mid'], skills:['alg.mid.a'], grade:8, levels:[], difficulty:2, kind:'quiz'}`, kind `quiz`, content `quizContent()`.
  - `homeworkFile(overrides)`: `hw-000002`, three questions `q1`–`q3` on `alg.mid.a`, `alg.base.a`, `alg.base.b`, with the tags they need.

  Then write the tests, using plan 2's `fixture()` master:
  - `the fixtures are valid`: `homeworkProblems(homeworkFile(), m)`, `gameProblems(gameFile(), m)` and `playableProblems(gameFile())` are all `[]`.
  - `a homework file must match the spec's format`. Each of these gives a non-empty list:
    - `formatVersion: 2`;
    - id `hw-123`;
    - an extra key `student: 'x'`;
    - question id `q0`;
    - two questions both `q1`;
    - a skill `nope`;
    - a question skill missing from `tags.skills`;
    - `levels: [5]` at grade 8;
    - `difficulty: 4`;
    - 9 questions;
    - a prompt of 1501 characters.
  - `formulas use the renderer's notation`:
    - `mathTextProblem('\\(x+1\\)', 100)` is null;
    - `'$x$'` gives `'math'`, and so does `'\\(\\frac{1}\\)'`;
    - `'  '` gives `'empty'`.
  - `a game must be a valid game of its kind`. Each gives a non-empty `gameProblems`:
    - 9 rounds;
    - a choice answer `3` with three options;
    - two equal options `\\(2\\)` and `2`;
    - descending difficulty;
    - `objectiveId 'x'`;
    - two tag skills;
    - `tags.kind 'axis'` with kind `quiz`.
  - `only quiz games with checked answers are playable here`: kind `axis` and a round with `grading 'tutor-review'` each give a non-empty `playableProblems`.
  - `the student's name is found however it is written`. For names `{firstName: 'דנה', lastName: 'בר-לב'}`, `personalNameFound` is true for:
    - `'שאלה של דנה'`;
    - `'לדנה יש 3 תפוחים'`;
    - `'ודָנָה'`;
    - `'משפחת לב'`.

    For `{firstName: 'Dana', lastName: 'Cohen'}` it is true for `'DANA has'`.
  - `other words are not names`:
    - `personalNameFound('דנהלה', {firstName: 'דנה', lastName: 'כהן'})` is false;
    - `'אופנה'` is false for first name `'אופ'`;
    - a one-letter name part never matches.
  - `serialized files are stable`: `serializeLibraryFile(f)` decodes to `JSON.stringify(f, null, 2) + '\n'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/formats.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `formats.ts` and `personal.ts`.**
- [ ] **Step 4: Run the suite** (the command in Global Constraints). Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/practice/formats.ts frontend/lib/practice/personal.ts tests/unit/backend/practice/fixtures.mjs tests/unit/backend/practice/formats.test.mjs` with the message "Practice: library file formats and the no-personal-details check".

### Task 3: The library store

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 9)
- Modify: `frontend/lib/server/drive/layout.ts`
- Create: `frontend/lib/server/library/store.ts`
- Test: `tests/unit/backend/practice/library-store.test.mjs`

**Interfaces:**
- Consumes: Task 2; `ensureFolders`, `FIXED_FOLDERS` folders, `libraryItemId` (plan 3a Task 4); `storeFile`, `readStoredFile`, `trashStoredFile`, `IntegrityError`, `sha256Hex` (plan 3a Task 5); `inTransaction`.
- Produces:

```ts
// layout.ts (added)
export function libraryItemFolder(kind: 'homework' | 'game', code: string): FolderSpec;
// { key: 'library/homework/<code>' or 'library/games/<code>', name: code, parent: 'library/homework' or 'library/games' }
export function answerFolders(s: { id: number; firstName: string; lastName: string }, code: string): FolderSpec[];
// studentFolders(s), then { key: 'students/s<id>/homework-answers/<code>', name: code, parent: 'students/s<id>/homework-answers' }
// store.ts
export type LibraryKind = 'homework' | 'game';
export type Approver = { kind: 'tutor'; tutorId: number } | { kind: 'system' };
export interface LibraryItem { id: number; code: string; kind: LibraryKind; slot: string; studentId: number | null; bookingId: number | null;
  reportId: number | null; status: 'active' | 'dismissed' | 'dropped'; createdAt: string }
export interface LibraryVersion { id: number; itemId: number; version: number; fileId: number; sha256: string; title: string; tags: LibraryTags;
  questionCount: number | null;                                   // homework only
  savedByTutorId: number | null; approvedBy: Approver | null; approvedAt: string | null; createdAt: string }
export class PersonalDetailsError extends Error { code: 'personal' }
export class InvalidLibraryFileError extends Error { code: 'invalid'; problems: string[] }
export function ensureItem(db: DatabaseSync, i: { kind: LibraryKind; slot: string; studentId: number | null; bookingId: number | null; reportId: number | null }, now: Date): LibraryItem;
export function getItem(db: DatabaseSync, id: number): LibraryItem | null;
export function setItemStatus(db: DatabaseSync, id: number, status: 'dismissed' | 'dropped'): void;
export function versionsOf(db: DatabaseSync, itemId: number): LibraryVersion[];   // by version
export function latestVersion(db: DatabaseSync, itemId: number): LibraryVersion | null;
export function getVersion(db: DatabaseSync, id: number): LibraryVersion | null;
export function writeVersion(
  deps: { db: DatabaseSync; drive: DriveApi; master: MasterTree; now: Date },
  itemId: number,
  build: (meta: { id: string; version: number }) => LibraryFile,
  o: { savedByTutorId: number | null; names: { firstName: string; lastName: string } | null },
): Promise<LibraryVersion>;
export function approveVersion(db: DatabaseSync, versionId: number, by: Approver, now: Date): boolean; // false if already approved
export function readVersion(deps: { db: DatabaseSync; drive: DriveApi; master: MasterTree; now: Date }, versionId: number): Promise<LibraryFile>;
export function loadGame(deps: { db: DatabaseSync; drive: DriveApi | null; master: MasterTree; now: Date }, versionId: number): Promise<GameFile | null>;
```

- Migration 9 `library`:

```sql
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
```

**`writeVersion`, in order** (one item at a time: a per-database, per-item promise chain in the module, as `ensureFolders` shares creations):
1. `version` = the item's highest version + 1. `id` = `libraryItemId(kind, item.id)`. `file = build({id, version})`.
2. `homeworkProblems` or `gameProblems` must be empty, else throw `InvalidLibraryFileError`.
3. With `names` given, `personalNameFound(decoded bytes, names)` must be false, else throw `PersonalDetailsError`. Nothing is uploaded on a throw.
4. `ensureFolders([libraryItemFolder(...)])`. Then trash every untrashed `drive_files` row in that folder that no version references: what a crash left behind.
5. `storeFile` with name `homework.v<N>.json` or `game.v<N>.json`, kind `homework-version` or `game-version`, MIME `application/json` and `studentId` null.
6. One `inTransaction`:
   - insert the version row, with `title` (the file's `title`, or `content.title` for a game), `tags` as JSON, `question_count` (homework: its number of questions; games: null) and the file's SHA-256;
   - for a game, `INSERT OR IGNORE` a `game_copies` row with the exact serialized text.

**Readers:**
- **`readVersion`** reads the version's file through `readStoredFile`, which checks the fingerprint and records an issue. It parses the bytes and validates them again. A file that no longer validates throws `InvalidLibraryFileError`.
- **`loadGame`** uses the `game_copies` row when `sha256Hex(content)` equals the version's `sha256`. Otherwise, with Drive, it reads the file through `readVersion` and stores the copy again. Without Drive, or on an `IntegrityError`, it gives null.

- [ ] **Step 1: Write the failing tests.** Use plan 3a's `fakeDrive` after `setUpRoot`, plan 2's tree fixture, a grade-8 student named Test Student, and Task 2's fixtures.
  - `a version is written to its item folder with a fingerprint`:
    - `ensureItem({kind:'game', slot:'t:1', …})` gives `code` `game-000001`;
    - `writeVersion` gives version 1;
    - its `drive_files` row has kind `game-version`, folder key `library/games/game-000001`, name `game.v1.json`, `student_id` null, and the version row's SHA-256;
    - `game_copies` holds the exact uploaded text, and the uploaded bytes parse to a file with `id: 'game-000001'` and `version: 1`.
  - `each save is a new file`: two writes give versions 1 and 2 with different file ids and `questionCount` 3; Drive holds `homework.v1.json` and `homework.v2.json`, neither trashed.
  - `versions are immutable`:
    - `UPDATE library_versions SET sha256 = 'x'` throws `/immutable/`, and so does a `DELETE`;
    - `approveVersion(…, {kind:'system'}, now)` gives true, then false;
    - after approval, `UPDATE … SET approved_at = NULL` throws.
  - `a file naming the student is never written`: a `build` whose question says `'Test קנה 3 עטים'`, with names `{firstName:'Test', lastName:'Student'}`, throws `PersonalDetailsError`. There is no `upload` call and no version row.
  - `an invalid file is never written`: a homework with a `$x$` prompt throws `InvalidLibraryFileError`, and nothing is uploaded.
  - `two saves at once get different version numbers`: `Promise.all` of two writes gives versions 1 and 2.
  - `a retry trashes a half-written version`: after a `drive_files` row with kind `game-version` in the item folder and no version row, the next `writeVersion` trashes it in the fake and writes version 1.
  - `a changed homework file is not shown and is reported`: after the fake's bytes change, `readVersion` rejects with `IntegrityError`, and `openIssues` has one `changed` row for the file.
  - `a game plays from its copy, and a copy that does not match its fingerprint is refused`:
    - `loadGame` with `drive: null` gives the file;
    - after `UPDATE game_copies SET content = content || ' '`, `loadGame` with `drive: null` gives null;
    - with Drive it gives the file and repairs the copy.
  - `layout keys are the spec's`:
    - `libraryItemFolder('homework', 'hw-000123')` is `{key:'library/homework/hw-000123', name:'hw-000123', parent:'library/homework'}`;
    - the last of `answerFolders({id:42, …}, 'hw-000123')` has key `students/s42/homework-answers/hw-000123`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/library-store.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** migration 9, the layout additions and `store.ts`. Plan 2's `db.test.mjs` picks up version 9 by itself.
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/migrations.ts frontend/lib/server/drive/layout.ts frontend/lib/server/library/store.ts tests/unit/backend/practice/library-store.test.mjs` with the message "Library: immutable versions in Drive, game copies by fingerprint".

### Task 4: Assignments, game plays and results

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 10)
- Create: `frontend/lib/server/practice/assignments.ts`
- Create: `frontend/lib/server/practice/play.ts`
- Test: `tests/unit/backend/practice/play.test.mjs`

**Interfaces:**
- Consumes: Task 3 (`getVersion`, `getItem`, `loadGame`); Task 1 (`gradeDeckTask`); `recordTreeEvents`, `readStudentTree` (plan 2); `allow` (plan 2's `auth/rate-limit.ts`).
- Produces:

```ts
// assignments.ts
export type AssignmentStatus = 'open' | 'submitted' | 'marked' | 'passed';
export interface Assignment { id: number; studentId: number; versionId: number; itemId: number; kind: LibraryKind; reportId: number | null;
  status: AssignmentStatus; assignedAt: string; submittedAt: string | null; markedAt: string | null }
export function assign(db: DatabaseSync, a: { studentId: number; versionId: number; reportId: number | null }, now: Date): number;
// throws Error('version not approved'); an existing (student, version) pair returns its id
export function getAssignment(db: DatabaseSync, id: number): Assignment | null;
// play.ts
export const PASS_RATIO = 0.8, PLAYS_PER_DAY = 30;
export interface PublicRound { id: string; title: string; prompt: string; givens: string; kind: 'choice' | 'number'; options: string[] }
export function publicRounds(content: GameContent): PublicRound[];          // rebuilt objects: never answer, hints, solution, success or retry
export type PlayAction = 'attempt' | 'hint' | 'solution';
export type PlayRefusal = 'not-found' | 'forbidden' | 'rate' | 'stale' | 'invalid' | 'attempt-first' | 'unavailable';
export interface PlayResult { resultId: number; correct: number; total: number; passed: boolean }
export function startPlay(deps: { db: DatabaseSync; now: () => Date }, a: { studentId: number; assignmentId: number }): { kind: 'started'; playId: number } | { kind: 'refused'; code: PlayRefusal };
export function playAction(
  deps: { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date },
  a: { studentId: number; assignmentId: number; playId: number; roundId: string; action: PlayAction; input: unknown; eventId: string },
): Promise<{ kind: 'ok'; correct: boolean | null; message: string; finished: PlayResult | null } | { kind: 'refused'; code: PlayRefusal }>;
export function bestResult(db: DatabaseSync, assignmentId: number): { correct: number; total: number; passed: boolean } | null;
```

- Migration 10 `practice`:

```sql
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
```

**Play rules** (ported from the old `actionInStore` in `src/lib/server/visual-pilot.ts`, with its state in `game_plays.state`):
- **State:** `{ rounds: Record<roundId, { attempts: number; hints: number; revealed: boolean; first: boolean | null }>, events: Record<string, Answer> }`, where `Answer` is the `ok` reply.
- **`startPlay`** checks the assignment: it exists, its kind is `game`, and its student is `studentId`. It refuses `rate` once `allow(db, 'play:<assignmentId>', PLAYS_PER_DAY, 86_400_000, now)` says no.
- **`playAction`:**
  1. The play must belong to the assignment and be under 6 hours old, else `stale`.
  2. `eventId` must match `/^[a-zA-Z0-9-]{1,80}$/`, else `invalid`. A known `round:eventId` returns its stored answer, so a repeated post does nothing more.
  3. `loadGame` must give content, else `unavailable`. `roundId` must be one of its rounds, else `invalid`.
  4. `attempt`: the input must be a number or a string of at most 80 characters, else `invalid`. Grade it with `gradeDeckTask`. Set `first` on the round's first attempt. The message is the round's `success` or `retry`.
  5. `hint` and `solution` need an earlier attempt, else `attempt-first`. A hint gives `hints[min(n, len − 1)]`; a solution gives `solution`.
  6. When every round has `first !== null` and the play has no result, one `inTransaction`:
     - set `finished_at`;
     - insert `game_results` with `correct` = rounds whose `first` is true, and `passed` = correct ÷ rounds ≥ `PASS_RATIO`;
     - on a pass, set the assignment `passed`, and, when the game's one tag skill is in the student's scope and not green now, `recordTreeEvents` with node the skill, color `green`, source `game`, actor null, ref `game-result:<id>` and `at` now.

     The reply's `finished` carries the result, and is null on every other reply.
  7. After `finished`, further actions are still answered, but write nothing.

- [ ] **Step 1: Write the failing tests.** Set up a grade-8 student. Write `gameFile()` through Task 3 with `fakeDrive`, approve it as system, and `assign` it.
  - `an assignment needs an approved version`: `assign` on an unapproved version throws `/not approved/`; on an approved one it gives an id, and a second call gives the same id.
  - `the score is computed on the server, never taken from the browser`:
    - a play that answers rounds `r1`–`r8` right (index 1 or `'6'`) and `r9`, `r10` wrong gives, on the last attempt, `finished` `{correct: 8, total: 10, passed: true}`;
    - in a second play, inputs `{correct: true}` and `'true'` give `invalid` and a wrong answer.
  - `a round counts only on its first attempt`: a wrong then a right attempt on every round finishes with `correct: 0` and `passed: false`.
  - `hint and solution need an attempt first`: `hint` before any attempt gives `attempt-first`. After one attempt, `hint` twice gives both hints, then the second again; `solution` gives the solution.
  - `a pass turns the skill green once, with the result as evidence`:
    - after a passing play, `readStudentTree` shows `alg.mid.a` green from an event with source `game`, actor null and ref `game-result:<id>`;
    - the assignment is `passed`;
    - a second passing play writes a second result and no new event.
  - `a failed play writes no tree event`: 7 of 10 gives `passed: false`, and `tree_events` is unchanged.
  - `the same event id answers once`: two posts with one `eventId` give equal replies, and `attempts` stays 1.
  - `only the student's own game can be played`: another student's id gives `forbidden`; an unknown assignment gives `not-found`.
  - `plays are limited per day`: the 31st `startPlay` in a day gives `rate`.
  - `the browser never gets answers, hints or solutions`: `JSON.stringify(publicRounds(content))` contains none of the keys `answer`, `hints`, `solution`, `success`, `retry`, and keeps `options`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/play.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** migration 10, `assignments.ts` and `play.ts`.
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/migrations.ts frontend/lib/server/practice/assignments.ts frontend/lib/server/practice/play.ts tests/unit/backend/practice/play.test.mjs` with the message "Practice: assignments, server-graded plays and game results".

### Task 5: Port the Codex runner

**Files:**
- Create: `frontend/lib/server/ai/engine.ts` (from `src/lib/server/lesson/engine.ts`: `LessonFailureKind` becomes `ModelFailure`, `LessonGenerationError` becomes `ModelError`, and `engineBin`, `codexHome` and `engineHasCredentials` take an `env` argument)
- Create: `frontend/lib/server/ai/spawn.ts` (from `spawn.ts`, without `telemetry`, `engine-health` and the `onLifecycle` option, whose timestamps would read the clock)
- Create: `frontend/lib/server/ai/agent-env.ts` (from `agent-env.ts`). In it and in `spawn.ts`, `env` becomes a required argument instead of defaulting to `process.env`, so the Final checks grep stays clean.
- Create: `frontend/lib/server/ai/structured-output.ts` (from `structured-output.ts`)
- Create: `frontend/lib/server/ai/codex.ts`
- Test: `tests/unit/backend/practice/engine-failures.test.mjs`, `tests/unit/backend/practice/agent-env.test.mjs`, `tests/unit/backend/practice/structured-output.test.mjs` (copies; `agent-env`'s cases about `ask.ts` are left out)
- Test: `tests/unit/backend/practice/codex.test.mjs`

**Interfaces:**
- Produces:

```ts
// engine.ts
export type ModelFailure = 'engine-missing' | 'engine-home-guidance' | 'engine-auth' | 'engine-quota' | 'engine-timeout' | 'engine-failed' | 'no-output' | 'bad-output';
export class ModelError extends Error { readonly kind: ModelFailure; readonly code: ModelFailure; readonly detail: string } // code === kind, for plan 4's safeErrorCode
export function engineBin(env: Record<string, string | undefined>): string;         // CODEX_BIN || 'codex'
export function codexHome(env: Record<string, string | undefined>): string;         // CODEX_HOME || ~/.codex
export function engineHasCredentials(env: Record<string, string | undefined>): boolean; // OPENAI_API_KEY, or <home>/auth.json exists
export function classifyOutput(text: string): 'engine-auth' | 'engine-quota' | null;
// structured-output.ts
export interface OutputSchema { [k: string]: unknown }
export function strictOutputSchema(schema: OutputSchema): OutputSchema;
// codex.ts
export interface StructuredModel { generate(r: { prompt: string; schema: OutputSchema; timeoutMs: number }): Promise<unknown> }
export function codexArgs(dir: string, o: { model: string | null; effort: 'low' | 'medium' | 'high' }): string[];
export function codexModel(o: { env: Record<string, string | undefined>; model: string | null; effort: 'low' | 'medium' | 'high' }): StructuredModel;
```

- **`codexArgs`**, exact order (the old booking-purpose arguments):

  ```
  exec -C <dir> --skip-git-repo-check --ephemeral --ignore-user-config --sandbox read-only
  --disable shell_tool --disable unified_exec -c web_search="disabled" -c model_reasoning_effort="<effort>"
  --output-schema <dir>/schema.json -o <dir>/answer.json [-m <model>] -
  ```

- **`codexModel.generate`:**
  1. Make a fresh temp dir and write `schema.json` (`strictOutputSchema(schema)`).
  2. Spawn `engineBin(env)` with `codexArgs`, the prompt on stdin, and `scrubAgentEnv(env)` as the child's environment.
  3. Read `answer.json`, at most 256 KiB, and parse it. Remove the dir in `finally`.
  4. The failures:
     - spawn `ENOENT` → `engine-missing`;
     - a timeout → `engine-timeout` (SIGTERM, then SIGKILL after 5 s, as ported);
     - a non-zero exit → `classifyOutput` or `engine-failed`;
     - no file → `no-output`;
     - not JSON → `bad-output`.
  5. `detail` is for the server log only; it is never stored.

- [ ] **Step 1: Copy the three tests** with their import paths changed and `env` passed explicitly. Then write `codex.test.mjs`. Each case writes a stub `codex` (a `#!/usr/bin/env node` script, `chmod 0o755`) to `mkdtemp`, and points `CODEX_BIN` at it in the injected `env`:
  - `the prompt goes in on stdin and the answer comes from the output file`: the stub writes `{"echo": <stdin>}` to the path after `-o`; `generate({prompt:'שלום', schema:{type:'object'}, timeoutMs:5000})` gives `{echo:'שלום'}`.
  - `Codex runs read-only, without tools or the web`:
    - `codexArgs('/t', {model: null, effort: 'medium'})` equals the exact list above without `-m`;
    - with model `'m1'` it ends `-m m1 -`.
  - `the output schema is strict`: the stub copies `schema.json` into its answer; every object in it has `additionalProperties: false` and all its keys in `required`.
  - `a timeout kills the run and says so`: a stub that sleeps 10 s with `timeoutMs: 200` rejects with a `ModelError` whose `code` is `engine-timeout`.
  - `credentials and quota failures are told apart`: a stub that prints `You've hit your usage limit` and exits 1 gives `engine-quota`; one that prints `Not logged in` gives `engine-auth`.
  - `an answer that is not JSON is bad output`; `a missing binary is engine-missing`.
  - `the app's secrets never reach the model`: with `env` holding `SESSION_SECRET=s` and `CODEX_HOME=<tmp>`, the stub's answer (`process.env` keys) has `CODEX_HOME` and no `SESSION_SECRET`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/codex.test.mjs tests/unit/backend/practice/engine-failures.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Port** the four modules and write `codex.ts`.
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the nine files with the message "AI: port the Codex runner for structured generation".

### Task 6: Prompts, skill choice and the game jobs

**Files:**
- Create: `frontend/lib/server/practice/prompts.ts`
- Create: `frontend/lib/server/practice/selection.ts`
- Create: `frontend/lib/server/practice/game-job.ts`
- Test: `tests/unit/backend/practice/fakes.mjs` (a fake model, not a test file)
- Test: `tests/unit/backend/practice/selection.test.mjs`
- Test: `tests/unit/backend/practice/game-job.test.mjs`

**Interfaces:**
- Consumes: Tasks 2–5; plan 4's `enqueueJob`, `JobHandler`, `JobError` (`reports/notes-job.ts`) and `scopeLabel` (`frontend/lib/tree/scope-label.ts`); `readStudentTree`, `StudentTree`, `getStudent`; `inScope`.
- Produces:

```ts
// prompts.ts
export const GAME_PROMPT: string, HOMEWORK_PROMPT: string;
export const GAME_PLACEHOLDERS: readonly ['scope', 'topic', 'skill', 'gloss', 'problems'];
export const HOMEWORK_PLACEHOLDERS: readonly ['scope', 'skills', 'problems'];
export const GAME_OUTPUT_SCHEMA: OutputSchema, HOMEWORK_OUTPUT_SCHEMA: OutputSchema;
export function fillPrompt(template: string, values: Record<string, string>): string; // one pass; throws Error('unknown placeholder <name>')
export function problemsBlock(problems: string[]): string; // '' for []; else the refusal lines
// selection.ts
export interface ReportMarkRow { nodeKey: string; color: 'yellow' | 'red' | 'green' }
export function reportMarks(db: DatabaseSync, reportId: number): ReportMarkRow[]; // tree_events with source 'report' and ref 'report:<id>', by id
export function gameSkills(master: MasterTree, tree: StudentTree, marks: ReportMarkRow[], skip: ReadonlySet<string>): string[]; // at most 3; scope and colors from tree
export function homeworkSkills(master: MasterTree, tree: StudentTree, marks: ReportMarkRow[]): string[]; // at most 8
export function openGameSkills(db: DatabaseSync, studentId: number): Set<string>; // tag skills of the student's 'open' game assignments
// game-job.ts
export const GENERATION_ATTEMPTS = 3, MODEL_TIMEOUT_MS = 160_000;
export interface PracticeJobDeps { master: MasterTree; drive: () => DriveApi | null; model: StructuredModel }
export function reportGamesHandler(deps: PracticeJobDeps): JobHandler;   // kind 'report.games', payload { reportId }
export function practiceGameHandler(deps: PracticeJobDeps): JobHandler;  // kind 'practice.game', payload { reportId, skillKey }
```

**Skill choice:**
- **`gameSkills`** takes, in this order and without repeats:
  1. the skills of the red marks;
  2. the skills of the yellow marks;
  3. the skills of the topics the red marks build on;
  4. the skills of the topics the yellow marks build on.

  A topic mark brings its skills in master order. A skill mark brings itself. "Build on" means the marked topic's direct `needs`, or for a skill mark, its topic's `needs`.

  It keeps only skills that are `basic`, in the student's scope, not green now, and not in `skip`. It returns the first 3.
- **`homeworkSkills`** takes the in-scope skills of the red, then yellow, then green marks, in the same way, without needs. It returns the first 8.

**`reportGamesHandler`:**
- It reads the report and its student's tree.
- It runs `gameSkills(…, openGameSkills(db, studentId))`.
- For each skill, it calls `enqueueJob` with kind `practice.game`, key `report:<id>:game:<skillKey>`, the student id and payload `{ reportId, skillKey }`.

**`practiceGameHandler`, for slot `report:<reportId>:game:<skillKey>`:**
1. If the slot has a notice, or its item has an approved version with an assignment, return.
2. `drive()` null → throw `JobError('drive-unavailable')`, before any model call.
3. `ensureItem({kind:'game', slot, studentId, bookingId, reportId})`.
4. **A crash after the upload:** if the item has an unapproved version that passes `playableProblems`, skip to step 6.
5. **Generate.** Up to `GENERATION_ATTEMPTS` calls of `model.generate({ prompt, schema: GAME_OUTPUT_SCHEMA, timeoutMs: MODEL_TIMEOUT_MS })`.
   - The prompt is `GAME_PROMPT` filled with:
     - `scope`: `scopeLabel(scope)`;
     - `topic`: the topic's title;
     - `skill`: the skill's title;
     - `gloss`: `' (<gloss>)'`, or `''`;
     - `problems`: `problemsBlock(the last attempt's problems)`.
   - The output becomes the content. Each round gets id `r<n>`, `objectiveId 'skill'`, `support 'independent'`, `grading 'checked'` and `model null`.
   - The file's tags: `topics: [topic]`, `skills: [skill]`, the student's grade and levels (`[]` below grade 10), `difficulty` the rounded mean of the round difficulties, and `kind: 'quiz'`.
   - The file is written with `writeVersion` (names: the student's). An `InvalidLibraryFileError`, a `PersonalDetailsError`, a non-empty `playableProblems` or a `ModelError` of kind `bad-output` or `no-output` counts as an invalid attempt. Its problems are the error's list, `['personal-details']` or `['bad-output']`.
   - Any other `ModelError` is rethrown, so the job retries later.
6. **Publish:** one `inTransaction` runs `approveVersion(…, {kind:'system'})` and `assign({studentId, versionId, reportId})`.
7. **After `GENERATION_ATTEMPTS` invalid attempts:** `setItemStatus(…, 'dropped')`, then insert a `practice_notices` row with kind `game-dropped`, the slot and `node_key` the skill. The job then finishes.

**`GAME_PROMPT`, exact:**

```
Write one short Hebrew practice game for a private maths student in Israel.

Student: {{scope}}.
Topic: {{topic}}.
The one skill every round practises: {{skill}}{{gloss}}.

Return only the schema object.
- title: at most 8 Hebrew words saying what is practised. intro: one or two short sentences telling the student what to do.
- rounds: 10 to 12 rounds, all on this one skill. Each round has difficulty 1 (warm-up), 2 (core) or 3 (stretch). Difficulty never goes down from one round to the next, and at least two levels appear.
- Every round stands alone: prompt is the question, givens holds the numbers or expression it uses, and check is graded by the computer:
  - kind "choice": 2 to 4 options, and answer is the ZERO-based index of the one correct option. No two options have the same value. Vary where the correct option sits.
  - kind "number": answer is the exact number and options is []. Use it only when the answer is a whole number, a terminating decimal or a fraction a/b.
- hints: exactly 2, graduated, and neither gives the answer away. retry: feedback after a wrong answer that does not reveal it. success: one short encouraging sentence. solution: a short worked solution.
- Before returning, solve every round yourself and check its answer.

{{rules}}
{{problems}}
```

**`HOMEWORK_PROMPT`, exact:**

```
Write Hebrew homework for a private maths student in Israel: about 15 minutes of written work at home after today's lesson.

Student: {{scope}}.
The skills the lesson worked on, most important first (key: skill, in topic):
{{skills}}

Return only the schema object.
- title: at most 8 Hebrew words. difficulty: 1, 2 or 3 for the homework as a whole.
- questions: 3 to 6, easier first. Each is one task the student solves on paper and photographs. prompt holds the whole question with all its givens. skills lists the keys, from the list above only, that the question tests.
- Cover the skills near the top of the list first. Do not write answers or solutions.
- No question may refer to a picture, diagram or table that is not written out in its own text.

{{rules}}
{{problems}}
```

`{{rules}}` is not a placeholder. `prompts.ts` substitutes it into both templates when it builds them from one `SHARED_RULES` constant, exact:

```
Language: Hebrew a 13-year-old reads on the first try. Short sentences. Address the student in the plural ("מצאו", "בחרו").
Math: every formula, expression or variable in any text goes between \( and \), for example \(x^2-5x+6=0\). Never use single $ signs. Inside the delimiters use Latin letters and standard TeX only. Hebrew never goes inside TeX, not even inside \text{}.
Privacy: this goes into a library shared across students. Use no person's name, school, city or any other detail about a real person. Word problems describe objects and quantities, not named people.
```

**The other pieces:**
- **`problemsBlock`** gives `The previous answer was refused for these reasons. Fix every one:\n- <p>` for each problem. For `personal-details` it says `- It used a person's name. Use no names at all.`
- **`GAME_OUTPUT_SCHEMA`:**
  - `{title: string, intro: string, rounds: array (minItems 10, maxItems 12) of …}`;
  - each round is `{id: string, title: string, prompt: string, givens: string, check: {kind: enum ['choice','number'], answer: number, options: string[] (maxItems 4)}, hints: string[] (minItems 2, maxItems 2), solution: string, success: string, retry: string, difficulty: integer 1–3}`.
- **`HOMEWORK_OUTPUT_SCHEMA`:** `{title: string, difficulty: integer 1–3, questions: array (minItems 3, maxItems 6) of {prompt: string, skills: string[] (minItems 1)}}`.
- **The prompt never names the student.** It receives no booking, no family text and no report note.

- [ ] **Step 1: Write `fakes.mjs`** with `fakeModel(answers)`. `answers` is an array of values, `Error`s or functions of the request, used in turn. The fake keeps `calls`, the requests it got. Then write the tests, using plan 2's fixture master and a grade-8 student:
  - `selection.test.mjs`:
    - `games come from basic skills under red, then yellow, then what they build on`: marks `alg.mid` red and `alg.base.b` yellow, with `alg.base.a` set to `basic: false`, give `['alg.mid.a', 'alg.base.b']`.
    - `at most three games, never a gray, green or already open skill`:
      - with `alg.top` red, the result has at most 3 keys;
      - `hs.four.a` never appears;
      - a skill made green by an event is skipped;
      - a skill in `skip` is skipped.
    - `a report without yellow or red marks makes no games`: green marks only give `[]`.
    - `homework takes every marked node`: `homeworkSkills` with `alg.mid` green and `alg.base.a` red gives `['alg.base.a', 'alg.mid.a']`.
    - `the prompts use their placeholders and no other`:
      - every name in `GAME_PLACEHOLDERS` occurs in `GAME_PROMPT`, and every `{{…}}` in it is listed; the same holds for homework;
      - neither template contains `{{rules}}` after it is built;
      - `fillPrompt('{{nope}}', {})` throws.
  - `game-job.test.mjs`. Each case files a report with plan 4's `fileReport`, or inserts `lesson_reports` and its `report` events directly. Then it runs `runDueJobs` with handlers `{ 'report.games': …, 'practice.game': … }`, `fakeDrive` after `setUpRoot`, and a fake model.
    - `the planning job queues one game job per skill`: a report with `alg.mid` red gives a `practice.game` job with key `report:<id>:game:alg.mid.a` and payload `{reportId, skillKey: 'alg.mid.a'}`.
    - `a generated game is published to the student without approval`:
      - with the fake answering `quizContent()`-shaped output, the student has one `open` assignment;
      - its version is 1, `approved_by_system` 1, the item `game-0000NN`;
      - `game_copies` has its text;
      - the model's one prompt contains `כיתה ח׳` and `alg.mid.a`, and contains neither `Test` nor `Student`.
    - `invalid content is retried, then dropped with a notice`:
      - one invalid answer (a choice answer 7), then a valid one: published, with 2 model calls, and the second prompt contains `The previous answer was refused`;
      - three invalid answers: no assignment, the item `dropped`, and one `practice_notices` row with kind `game-dropped` and `node_key` `alg.mid.a`.
    - `content naming the student is never saved`: three answers whose first round prompt contains `Test` give no `upload` call of a `game.v1.json`. The notice is written, and each retry prompt contains `Use no names at all`.
    - `a model outage retries the job and publishes nothing`: the fake throws a `ModelError` of kind `engine-quota`. The `practice.game` job is `queued` with `lastError` `'engine-quota'`, and `library_versions` is empty.
    - `without Drive nothing is generated`: `drive: () => null` gives `lastError` `'drive-unavailable'` and no model call.
    - `a retry after a crash does not publish a second game`:
      - a trigger makes the first `assignments` insert raise;
      - after the trigger is dropped and the clock moves past `runAfter`, the next run makes no model call;
      - one version row and one assignment exist.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/selection.test.mjs tests/unit/backend/practice/game-job.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the six files with the message "Practice: generate and publish games after a report".

### Task 7: The homework draft job

**Files:**
- Create: `frontend/lib/server/practice/homework-job.ts`
- Test: `tests/unit/backend/practice/homework-job.test.mjs`

**Interfaces:**
- Consumes: Task 6 (`PracticeJobDeps`, `HOMEWORK_PROMPT`, `HOMEWORK_OUTPUT_SCHEMA`, `homeworkSkills`, `reportMarks`, `GENERATION_ATTEMPTS`, `MODEL_TIMEOUT_MS`); Task 3.
- Produces:

```ts
export function reportHomeworkHandler(deps: PracticeJobDeps): JobHandler; // kind 'report.homework', payload { reportId }
```

**Behavior, for slot `report:<reportId>:homework`:**
1. If the slot has a notice or its item has any version, return. A draft is made once.
2. `homeworkSkills` gives `[]` → return; a report without marks has no homework.
3. `drive()` null → `JobError('drive-unavailable')`.
4. `ensureItem({kind:'homework', …})`, then up to `GENERATION_ATTEMPTS` model calls.
   - `skills` lines are `- <key>: <skill title>, in <topic title>`, in the order `homeworkSkills` gives.
   - The output becomes questions `q1`…`qN`. A question skill not in the list is a problem: `question <n> uses a skill that is not in the list`.
   - Tags: `topics` are the topics of the skills the questions use; `skills` is the union of the question skills, in list order; the student's grade and levels; the model's `difficulty`.
   - `writeVersion` gets `savedByTutorId: null` and the student's names. Nothing is approved and nothing is assigned.
5. Invalid attempts count as in Task 6. After 3, `setItemStatus('dropped')` and a `homework-dropped` notice.

- [ ] **Step 1: Write the failing tests** (Task 6's setup):
  - `a homework draft is saved for review, not shown to the student`:
    - marks `alg.mid` red and `alg.base.a` yellow, and a fake answer with three questions;
    - one `homework-version` file `homework.v1.json` in `library/homework/hw-0000NN`;
    - the version is unapproved, and `assignments` is empty;
    - question ids are `q1`–`q3`; the title is in the version row;
    - the prompt lists `- alg.mid.a: alg.mid.a, in alg.mid` before `alg.base.a`.
  - `questions may only test the lesson's skills`: a first answer whose question tags `geo.only.a` is refused, and the second prompt contains `uses a skill that is not in the list`.
  - `invalid homework three times is dropped with a notice`: three answers with a `$x$` prompt give no version, the item `dropped` and a `homework-dropped` notice.
  - `a report with no marks makes no homework`: no model call and no item.
  - `a second run does not make a second draft`: calling the handler twice for one report gives one item and one version.
  - `a model outage retries the job and publishes nothing`: as in Task 6, for kind `report.homework`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/homework-job.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `homework-job.ts`.**
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Practice: generate the homework draft for review".

### Task 8: Homework review: edit, approve, dismiss

**Files:**
- Create: `frontend/lib/server/practice/review.ts`
- Test: `tests/unit/backend/practice/homework-review.test.mjs`

**Interfaces:**
- Consumes: Tasks 3, 4 and 7; `Tutor`, `getStudent`.
- Produces:

```ts
export interface HomeworkEdit { baseVersion: number; questions: { id: string; prompt: string }[]; approve: boolean }
export type EditErrorCode = 'empty' | 'long' | 'math' | 'personal' | 'none' | 'unknown-question';
export type SaveHomeworkResult =
  | { kind: 'saved'; version: number; approved: boolean }
  | { kind: 'invalid'; errors: { questionId: string | null; code: EditErrorCode }[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'stale' | 'approved' | 'dismissed' | 'drive' | 'unreadable' };
export function parseHomeworkEdit(raw: unknown): HomeworkEdit | null; // JSON body; null on any bad shape or more than 8 questions
export function canReview(db: DatabaseSync, tutor: Tutor, item: LibraryItem): boolean; // homework, its student's tutor or the owner
export function saveHomework(deps: { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date },
  a: { tutor: Tutor; itemId: number; edit: HomeworkEdit }): Promise<SaveHomeworkResult>;
export function dismissHomework(db: DatabaseSync, tutor: Tutor, itemId: number): boolean; // only before approval
export interface HomeworkReviewView { itemId: number; code: string; studentName: string; lessonStart: string | null; version: number;
  approved: boolean; status: 'active' | 'dismissed' | 'dropped'; title: string;
  questions: { id: string; number: number; prompt: string; skills: { key: string; title: string }[] }[] }
export function homeworkReviewView(deps: { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date },
  tutor: Tutor, itemId: number): Promise<HomeworkReviewView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'>;
```

**`saveHomework`, in order:**
1. **The item.** No item or not homework → `not-found`; `!canReview` → `forbidden`; `dismissed` → `dismissed`. A latest version that is approved → `approved`, except as in step 4. `edit.baseVersion` other than the latest → `stale`.
2. **The current file.** No Drive → `drive`. Read it with `readVersion`; an `IntegrityError` or `InvalidLibraryFileError` → `unreadable`.
3. **The edit.**
   - Its question ids must be the current ids with some left out, in the same order: `unknown-question` otherwise.
   - At least one question must remain: `none` otherwise.
   - Each prompt must pass `mathTextProblem(prompt, 1500)`: the code it gives otherwise.
   - A prompt with `personalNameFound` gives `personal`.

   Every error is listed with its question id.
4. **The same questions and prompts as the current file:** no new version.
   - With `approve`, and the version not yet approved, approve it as in step 6.
   - With `approve`, and the version already approved, return `saved` with `approved: true`: a double click writes nothing.
5. **Otherwise:** `writeVersion` with the kept questions, each with its new prompt and its old skills and figure, the same title and tags, and `savedByTutorId` the tutor.
6. **With `approve`:** one `inTransaction` runs `approveVersion(…, {kind:'tutor', tutorId})` and `assign({studentId: item.studentId, versionId, reportId: item.reportId})`.

- [ ] **Step 1: Write the failing tests.** Make a draft with Task 7's handler and a fake model. Set up the student's tutor, another tutor and an owner.
  - `the tutor reads the draft with its skills`: `homeworkReviewView` gives version 1, three questions numbered 1–3, `skills[0].title` `alg.mid.a` and `approved: false`.
  - `an edit writes a new version and leaves the old one`:
    - edit q1's prompt and leave out q2: `saved` with version 2;
    - version 2's questions are `q1` (new prompt) and `q3`, with their old skills;
    - `homework.v1.json` is still in Drive, untrashed;
    - `saved_by_tutor_id` is the tutor.
  - `approving publishes exactly that version to the student`: `approve: true` with an edit gives version 2, approved by the tutor, and one `open` assignment of version 2 for the student.
  - `approving twice writes once`: a second identical `approve` call gives `saved`, with no new version, no upload and one assignment.
  - `the student always sees the approved version, not a later draft`: after approving version 1, an edit gives `refused/approved`, and the assignment is still on version 1.
  - `a save from a stale page is refused and writes nothing`: `baseVersion: 1` when version 2 exists gives `stale`, and there is no upload.
  - `edits that break the homework are refused`. Each gives `invalid` and nothing is uploaded:
    - an empty prompt gives `empty`, with its question id;
    - `$x$` gives `math`;
    - leaving out every question gives `none`;
    - an id `q9` gives `unknown-question`;
    - 1501 characters give `long`.
  - `an edit naming the student is refused with the question`: q2's prompt `'Student פותר'` gives `[{questionId:'q2', code:'personal'}]`.
  - `only the student's tutor or the owner can review`: another tutor gets `forbidden` from both functions; the owner gets the view.
  - `a dismissed draft leaves the list`: after `dismissHomework` gives true, the status is `dismissed` and `saveHomework` gives `refused/dismissed`. Dismissing an approved item gives false.
  - `a changed file cannot be edited`: after the fake's bytes change, both functions give `unreadable`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/homework-review.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `review.ts`.**
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Practice: tutor edits and approves one homework version".

### Task 9: Homework answers: upload, remove, submit

**Files:**
- Create: `frontend/lib/server/practice/answers.ts`
- Test: `tests/unit/backend/practice/answers.test.mjs`

**Interfaces:**
- Consumes: Tasks 3 and 4; `sniffBookingFile` (plan 3b's `booking/sniff.ts`); `ensureFolders`, `answerFolders`, `storeFile`, `trashStoredFile`; `allow`.
- Produces:

```ts
export const ANSWER_MAX_BYTES = 15 * 1024 * 1024, ANSWER_FILES_PER_QUESTION = 5, ANSWER_UPLOADS_PER_DAY = 100;
export type AnswerRefusal = 'not-found' | 'forbidden' | 'closed' | 'question' | 'type' | 'size' | 'empty' | 'count' | 'rate' | 'heic' | 'drive' | 'unreadable';
export interface AnswerDeps { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; convertHeic: (bytes: Uint8Array) => Promise<Uint8Array>; now: () => Date }
export interface AnswerFileRow { id: number; questionId: string; seq: number; fileId: number; name: string; mimeType: string }
export function addAnswerFile(deps: AnswerDeps, a: { studentId: number; assignmentId: number; questionId: string; bytes: Uint8Array }):
  Promise<{ kind: 'added'; file: AnswerFileRow } | { kind: 'refused'; code: AnswerRefusal }>;
export function removeAnswerFile(deps: AnswerDeps, a: { studentId: number; assignmentId: number; answerFileId: number }):
  Promise<'removed' | 'not-found' | 'forbidden' | 'closed'>;
export function submitHomework(deps: { db: DatabaseSync; now: () => Date }, a: { studentId: number; assignmentId: number }):
  'submitted' | 'empty' | 'not-found' | 'forbidden' | 'closed';
export function answerFiles(db: DatabaseSync, assignmentId: number): AnswerFileRow[]; // not removed, by question then seq
export interface HomeworkPageView { assignmentId: number; title: string; lessonStart: string | null; status: AssignmentStatus;
  questions: { id: string; number: number; prompt: string; files: AnswerFileRow[];
    mark: null | { mark: 'correct' | 'partly' | 'wrong'; comment: string } }[] }
export function homeworkPageView(deps: AnswerDeps, studentId: number, assignmentId: number):
  Promise<HomeworkPageView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'>; // marks only once status is 'marked'
```

**`addAnswerFile`, in order:**
1. **The assignment.** It must exist and be homework (`not-found`) and belong to `studentId` (`forbidden`). Its status must be `open` (`closed`). The question must be in its version (`question`), read with `readVersion`: no Drive → `drive`, an `IntegrityError` → `unreadable`.
2. **The bytes.**
   - empty → `empty`;
   - over `ANSWER_MAX_BYTES` → `size`;
   - `sniffBookingFile` must give `jpeg`, `png`, `heic` or `pdf`, else `type`. A `docx` is refused.
3. **The count.** Fewer than 5 current files for the question, else `count`. Then `allow(db, 'answer:<studentId>', 100, 86_400_000, now)`, else `rate`.
4. **HEIC:** `convertHeic(bytes)`. A throw, or a result that does not sniff as `jpeg`, → `heic`. The stored file is `.jpg`, `image/jpeg`.
5. **Store.**
   - `seq` is the highest `seq` for the question + 1, removed ones included, so names never repeat.
   - `ensureFolders(answerFolders(student, code))`, then `storeFile` with name `q<question number>-<seq>.<ext>`, kind `answer-file` and the student's id. The question number is the digits of the question id.
   - Insert `answer_files`.
   - A `DriveError` → `drive`.

**The rest:**
- **`removeAnswerFile`** sets `removed_at` first, then calls `trashStoredFile`. A Drive failure there is logged and ignored: the row is already gone from the page.
- **`submitHomework`** needs at least one current file (`empty`). Then `open` → `submitted`, with `submitted_at`.

- [ ] **Step 1: Write the failing tests.** Approve a homework draft from Task 8 for a grade-8 student. Use `fakeDrive`, and a fake `convertHeic` that returns JPEG bytes (`ff d8 ff e0 …`) and counts calls.
  - `a photo is stored in the student's answers folder`: JPEG bytes for `q1` give `added`. The `drive_files` row has kind `answer-file`, folder key `students/s<id>/homework-answers/hw-0000NN`, name `q1-1.jpg`, MIME `image/jpeg` and the student's id.
  - `a HEIC photo is stored as JPEG`:
    - HEIC bytes (`00 00 00 18 66 74 79 70 68 65 69 63 …`) give name `q1-2.jpg` and MIME `image/jpeg`, and the converter ran once;
    - a converter that throws gives `heic`, and nothing is uploaded.
  - `a file that is not an image or a PDF is refused`. Nothing is uploaded for any of these:
    - a `.docx` ZIP gives `type`, and so do random bytes;
    - zero bytes give `empty`;
    - `ANSWER_MAX_BYTES + 1` bytes starting with JPEG magic give `size`.
  - `at most five files per question`: the sixth gives `count`. After one is removed, the next is named `q1-6.jpg`.
  - `only the student's own open homework takes files`:
    - another student's id gives `forbidden`;
    - question `q9` gives `question`;
    - a game assignment gives `not-found`;
    - after `submitHomework`, an upload gives `closed` and `removeAnswerFile` gives `closed`.
  - `without Drive the student is told to try again`:
    - `drive: () => null` gives `drive`;
    - `fail.upload = 'network'` gives `drive`, and no `answer_files` row exists.
  - `uploads are limited per day`: the 101st upload in a day gives `rate`.
  - `submitting needs at least one file and locks the homework`:
    - with no files, `submitHomework` gives `empty`;
    - with one file it gives `submitted`, and the row has `submitted_at`;
    - a second call gives `closed`.
  - `the page shows questions and their files, never another student's`:
    - `homeworkPageView` lists 3 questions with their prompts, the `q1` files, and `mark: null`;
    - another student gets `forbidden`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/answers.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `answers.ts`.**
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Practice: homework answers with photos or PDFs".

### Task 10: Marking

**Files:**
- Create: `frontend/lib/server/practice/marking.ts`
- Test: `tests/unit/backend/practice/marking.test.mjs`

**Interfaces:**
- Consumes: Tasks 3, 4, 8 (`canReview`) and 9 (`answerFiles`, `AnswerDeps`); `recordTreeEvents`, `readStudentTree`, `inScope`.
- Produces:

```ts
export type Mark = 'correct' | 'partly' | 'wrong';
export const MARK_COLOR: Readonly<Record<Mark, 'green' | 'yellow' | 'red'>>; // correct → green, partly → yellow, wrong → red
export const COMMENT_MAX = 500;
export interface MarkInput { questionId: string; mark: Mark; comment: string }
export function parseHomeworkMarks(raw: unknown): MarkInput[] | null; // JSON body; null on bad shape, duplicate question or bad mark
export type SaveMarksResult =
  | { kind: 'saved'; remaining: number }
  | { kind: 'invalid'; errors: { questionId: string; code: 'unanswered' | 'unknown-question' | 'comment' }[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'not-submitted' | 'drive' | 'unreadable' };
export function saveMarks(deps: AnswerDeps, a: { tutor: Tutor; assignmentId: number; marks: MarkInput[] }): Promise<SaveMarksResult>;
export interface MarkingView { assignmentId: number; studentName: string; title: string; submittedAt: string; status: AssignmentStatus;
  questions: { id: string; number: number; prompt: string; files: AnswerFileRow[]; mark: MarkInput | null }[] }
export function markingView(deps: AnswerDeps, tutor: Tutor, assignmentId: number): Promise<MarkingView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'>;
export function latestMarks(db: DatabaseSync, assignmentId: number): Map<string, MarkInput>;
```

**`saveMarks`, in order:**
1. **The assignment.** It must exist and be homework (`not-found`). The tutor must pass `canReview` on its item (`forbidden`). Its status must be `submitted` or `marked` (`not-submitted`). Read the version as in Task 9.
2. **The marks.**
   - each question must be in the version (`unknown-question`) and have a current answer file (`unanswered`);
   - each trimmed comment must be at most 500 characters (`comment`).

   All errors are listed, and nothing is written.
3. **One `inTransaction`, per mark:**
   - when the mark or the comment differs from that question's latest mark, insert a `homework_marks` row;
   - when the mark itself differs, or there was none, `recordTreeEvents` for each of the question's skills that is in the student's current scope: color `MARK_COLOR[mark]`, source `homework`, actor the tutor, ref `homework:<assignmentId>:<questionId>`, `at` now.
4. **`remaining`** is the answered questions without a mark. At 0, the status becomes `marked`, with `marked_at`.

- [ ] **Step 1: Write the failing tests.** Make a submitted homework from Task 9's setup, with files on `q1`, `q2` and `q3`, whose skills are `alg.mid.a`, `alg.base.a` and `alg.base.b`.
  - `marks recolor the tree: correct green, partly yellow, wrong red`:
    - `q1` correct, `q2` wrong and `q3` partly give `saved` with `remaining: 0`;
    - `readStudentTree` shows `alg.mid.a` green, `alg.base.a` red and `alg.base.b` yellow;
    - each change comes from an event with source `homework`, the tutor's id and ref `homework:<a>:q<n>`.
  - `the homework is marked when every answered question has a mark`:
    - marking `q1` only gives `remaining: 2`, and the status stays `submitted`;
    - marking the rest gives `marked`, with `marked_at`.
  - `an unanswered question cannot be marked`: with no file on `q3`, a mark on `q3` gives `invalid` `[{questionId:'q3', code:'unanswered'}]`, and `remaining` after the others is 0.
  - `changing a mark writes a new event; a comment change alone does not`:
    - `q1` correct, then `q1` wrong: two events;
    - then `q1` wrong with a comment: a new `homework_marks` row and no new event.
  - `only the student's tutor or the owner can mark, and only submitted homework`: another tutor gets `forbidden`, and an `open` assignment gives `not-submitted`.
  - `a comment longer than 500 characters is refused`.
  - `the student sees marks only once the homework is marked`:
    - after `q1` alone, Task 9's `homeworkPageView` gives `mark: null` everywhere;
    - after all three, each question has its mark and comment.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/marking.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `marking.ts`.**
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit** the two files with the message "Practice: the tutor marks answers and the tree follows".

### Task 11: The review list and the practice list

**Files:**
- Modify: `frontend/lib/server/review/list.ts` (plan 4 Task 7)
- Create: `frontend/lib/server/practice/list.ts`
- Test: `tests/unit/backend/practice/lists.test.mjs`

**Interfaces:**
- Consumes: Tasks 3, 4 (`bestResult`) and 10; plan 4's `reviewList`, `ReviewItem` and `JOB_FAILED_TEXT`.
- Produces:

```ts
// review/list.ts (added members and entries)
export type ReviewItem =
  | /* plan 4's 'job-failed' and 'file-issue' */
  | { kind: 'homework-approval'; itemId: number; studentId: number; studentName: string; title: string; questionCount: number; text: string; at: string }
  | { kind: 'answers-to-mark'; assignmentId: number; studentId: number; studentName: string; title: string; text: string; at: string }
  | { kind: 'practice-dropped'; noticeId: number; studentId: number; studentName: string; what: 'game' | 'homework'; text: string; at: string };
// JOB_FAILED_TEXT gains 'practice.game'.
export function dismissNotice(db: DatabaseSync, tutor: Tutor, noticeId: number, now: Date): boolean;
// practice/list.ts
export interface PracticeEntry { assignmentId: number; kind: LibraryKind; title: string; status: AssignmentStatus; assignedAt: string;
  best: { correct: number; total: number; passed: boolean } | null }
export function practiceFor(db: DatabaseSync, studentId: number): PracticeEntry[]; // newest first; approved, assigned items only
```

**Behavior:**
- **`homework-approval`:** an `active` homework item whose latest version is unapproved. `at`, `title` and `questionCount` come from that version's row, so the list never reads Drive.
- **`answers-to-mark`:** assignments with status `submitted`, oldest first by `submitted_at`.
- **`practice-dropped`:** undismissed notices.
- **Visibility:** each new kind goes to the item's student's tutor and to the owner, like a failed job.
- **Library file issues:** plan 4 shows these to the owner only. Now a `file-issue` on a library version file also goes to the tutor of the student the item was made for.

**Copy, exact (`text`):**

| Item | Hebrew |
|---|---|
| `homework-approval` | שיעורי בית מחכים לאישור: <bdi>{studentName}</bdi>, {questionCount} שאלות. |
| `answers-to-mark` | שיעורי בית הוגשו לבדיקה: <bdi>{studentName}</bdi>. |
| `practice-dropped`, game | משחק תרגול בשביל <bdi>{studentName}</bdi> לא פורסם, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותו. |
| `practice-dropped`, homework | טיוטת שיעורי הבית בשביל <bdi>{studentName}</bdi> לא נוצרה, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותה. |
| `practice.game` failed | משחק תרגול מהשיעור לא נוצר. |

- [ ] **Step 1: Write the failing tests:**
  - `homework waiting for approval shows to its student's tutor`: a draft gives one `homework-approval` item for the tutor and the owner, with `questionCount: 3` (from the version row's `question_count`) and the table's text. Another tutor gets none. After approval, there are none.
  - `submitted homework shows as answers to mark until marked`.
  - `a dropped game or homework shows until dismissed`: a `game-dropped` notice is listed. `dismissNotice` by another tutor gives false; by the student's tutor it gives true, and then the notice is gone.
  - `a changed library file of a tutor's student shows to that tutor`: an open `changed` issue on a homework version file is listed for the tutor of the student it was made for.
  - `practice.game failures have their own text`: `JOB_FAILED_TEXT['practice.game']` is the table's text.
  - `the practice list shows the student's games and homework, newest first`:
    - a game assigned yesterday and a homework approved today give `[homework, game]`;
    - an unapproved draft, a dismissed item and another student's game are left out;
    - after a passing play, the game's `best` is `{correct: 8, total: 10, passed: true}`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/lists.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the list changes and `practice/list.ts`.
- [ ] **Step 4: Run the suite.** Expected: PASS, including plan 4's `review-list.test.mjs`.
- [ ] **Step 5: Commit** `frontend/lib/server/review/list.ts frontend/lib/server/practice/list.ts tests/unit/backend/practice/lists.test.mjs` with the message "Review list: homework to approve, answers to mark, dropped practice".

### Task 12: HTTP handlers, routes and the job handlers at startup

**Files:**
- Create: `frontend/lib/server/practice/handlers.ts`
- Create: `frontend/lib/server/practice/default-deps.ts`
- Create: `frontend/lib/server/practice/heic.ts`
- Create: `frontend/types/heic-convert.d.ts`
- Modify: `frontend/package.json` (`"heic-convert": "2.1.0"` in `dependencies`), `frontend/package-lock.json`
- Modify: `frontend/lib/server/tutor/default-deps.ts` (plan 4 Task 9)
- Modify: `frontend/proxy.ts` (exclude `practice/homework/[^/]+/files$` from the matcher)
- Create: `frontend/app/practice/game/[assignment]/play/route.ts`
- Create: `frontend/app/practice/game/[assignment]/action/route.ts`
- Create: `frontend/app/practice/homework/[assignment]/files/route.ts`
- Create: `frontend/app/practice/homework/[assignment]/remove/route.ts`
- Create: `frontend/app/practice/homework/[assignment]/submit/route.ts`
- Create: `frontend/app/tutor/homework/[item]/save/route.ts`
- Create: `frontend/app/tutor/homework/[item]/dismiss/route.ts`
- Create: `frontend/app/tutor/marking/[assignment]/save/route.ts`
- Create: `frontend/app/tutor/notices/dismiss/route.ts`
- Test: `tests/unit/backend/practice/handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 4–11; `postGuard`, `respond`, `seeOther`; `readSession`, `readCookie`, `SESSION_COOKIE`; plan 4's `startJobRunner` and `notesUploadHandler`; `connectedDriveApi`, `driveConfig`, `database`, `masterTree`.
- Produces:

```ts
// handlers.ts
export interface PracticeDeps { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null;
  convertHeic: (bytes: Uint8Array) => Promise<Uint8Array>; now: () => Date; siteUrl: string }
export const ANSWER_BODY_MAX = ANSWER_MAX_BYTES + 1024 * 1024, JSON_BODY_MAX = 256 * 1024;
export function createPracticeHandlers(deps: PracticeDeps): {
  startPlay(req: Request, assignmentId: string): Promise<Response>;      // POST
  playAction(req: Request, assignmentId: string): Promise<Response>;     // POST JSON { playId, roundId, action, input, eventId }
  addFile(req: Request, assignmentId: string): Promise<Response>;        // POST multipart: question, file
  removeFile(req: Request, assignmentId: string): Promise<Response>;     // POST JSON { file }
  submit(req: Request, assignmentId: string): Promise<Response>;         // POST
  saveHomework(req: Request, itemId: string): Promise<Response>;         // POST JSON HomeworkEdit
  dismissHomework(req: Request, itemId: string): Promise<Response>;      // POST form → 303 /tutor
  saveMarks(req: Request, assignmentId: string): Promise<Response>;      // POST JSON { marks }
  dismissNotice(req: Request): Promise<Response>;                        // POST form: notice → 303 /tutor
};
// default-deps.ts
export function practiceHandlers(): ReturnType<typeof createPracticeHandlers>; // memoized
export function practiceJobHandlers(): Record<'report.games' | 'report.homework' | 'practice.game', JobHandler>;
// model: codexModel({ env: process.env, model: process.env.PRACTICE_MODEL?.trim() || null, effort: 'medium' })
// heic.ts
export function heicToJpeg(bytes: Uint8Array): Promise<Uint8Array>; // heic-convert, format 'JPEG', quality 0.9
```

**Behavior:**
- **Every POST** is behind `postGuard`. Family routes need a family session (else 403); tutor routes need a tutor session (else 403). A non-numeric id gives 404. JSON answers carry `Cache-Control: no-store`.
- **Body limits:**
  - `addFile` refuses a `content-length` over `ANSWER_BODY_MAX` with 413, and a missing one with 411, before reading the body;
  - JSON bodies over `JSON_BODY_MAX` give 413;
  - a body that does not parse gives 400 `{error:'invalid'}`.

| Result | Status |
|---|---|
| `started`, `ok`, `added`, `removed`, `submitted`, `saved` | 200 with the result as JSON |
| `invalid` (edits, marks), refusals `invalid`, `question`, `type`, `size`, `empty`, `count`, `heic`, `attempt-first` | 400 `{error: code}`, or `{kind:'invalid', errors}` |
| `forbidden` | 403 |
| `not-found` | 404 |
| `stale`, `closed`, `approved`, `dismissed`, `not-submitted`, `unreadable` | 409 `{error: code}` |
| `rate` | 429 |
| `drive`, `unavailable` | 503 |

- **`tutor/default-deps.ts`:**
  - `startDefaultJobRunner()` now starts two runners on the same database:
    - one with plan 4's `{ 'report.notes': notesUploadHandler(...) }`;
    - one with `practiceJobHandlers()`.
  - `kick` kicks both.
  - `MEABECLICK_JOBS=off` still stops both.

- [ ] **Step 1: Write the failing tests** (`:memory:` db, sessions from plan 2's `createSession`, `fakeDrive`, a fake converter):
  - `a family plays its own game through the routes`:
    - `startPlay` gives 200 `{kind:'started', playId}`;
    - ten `playAction` posts with the right answers give, on the last, `finished.passed: true`;
    - a tutor session gets 403.
  - `answers upload through the routes and are refused with their codes`:
    - a multipart JPEG gives 200;
    - a `.docx` gives 400 `{error:'type'}`;
    - `content-length` 17 MB gives 413 with no row;
    - after `submit`, `addFile` gives 409 `{error:'closed'}`.
  - `a cross-site post is refused`: an evil `Origin` on each family and tutor route gives 403.
  - `the tutor saves and approves through the routes`: `saveHomework` gives 200 `{kind:'saved', approved:true}`; a stale save gives 409; another tutor gets 403.
  - `marks save through the route`: 200 `{kind:'saved', remaining: 0}`; an unanswered mark gives 400.
  - `dismissing goes back to the dashboard`: `dismissNotice` and `dismissHomework` give 303 to `/tutor`.
  - `the practice jobs are registered`:
    - `practiceJobHandlers()` has exactly the keys `report.games`, `report.homework` and `practice.game`;
    - a source check finds both runners in `tutor/default-deps.ts`.
  - Source checks:
    - each `route.ts` above matches `/practiceHandlers\(\)\.\w+\(req/`, exports only `POST`, and has at most 6 lines;
    - `frontend/proxy.ts`'s matcher contains `practice/homework/[^/]+/files$`;
    - `frontend/package.json` has `"heic-convert": "2.1.0"`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/handlers.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Install** with `npm --prefix frontend install heic-convert@2.1.0 --save-exact`, then implement the handlers, the default deps, `heic.ts`, the type declaration, the routes and the proxy change. Route files take `{ params }` and pass `(await params).assignment` or `.item`.
- [ ] **Step 4: Run** the suite, then `npm --prefix frontend run check`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** every file above with the message "Practice: routes, HEIC conversion and the job handlers at startup".

### Task 13: Family pages: practice list, game, homework

**Files:**
- Create: `frontend/components/math-text.tsx`
- Create: `frontend/app/practice/copy.ts`
- Create: `frontend/app/practice/practice-list.tsx`
- Create: `frontend/app/practice/page.tsx`
- Create: `frontend/app/practice/game/[assignment]/page.tsx`
- Create: `frontend/app/practice/game/[assignment]/game-player.tsx` (client; ported from `frontend/app/sample-game/sample-quiz.tsx`)
- Create: `frontend/app/practice/homework/[assignment]/page.tsx`
- Create: `frontend/app/practice/homework/[assignment]/homework-answers.tsx` (client)
- Test: `tests/unit/backend/practice/family-pages.test.mjs`

**Interfaces:**
- Consumes: `practiceFor` (Task 11); `loadGame`, `getAssignment`, `publicRounds`, `PASS_RATIO` (Tasks 3–4); `homeworkPageView` (Task 9); `currentSession`; `mathText` (Task 1); `lessonWhen`.
- Produces:

```tsx
export function MathText({ text }: { text: string }): JSX.Element;            // components/math-text.tsx
export function PracticeList({ entries }: { entries: PracticeEntry[] }): JSX.Element; // plan 6 mounts it in the תרגול tab
export const PRACTICE_COPY: Readonly<Record<string, string>>;               // copy.ts: every string below
```

**Behavior:**
- **Every page** needs a family session with a student, else `redirect('/signin')` or `redirect('/signin/pick')`. An assignment that is not the session's student's is `notFound()`. Each page imports `katex/dist/katex.min.css`.
- **`/practice`:** `PracticeList` over `practiceFor`.
  - a game row shows its title, its state and a link `/practice/game/<id>`;
  - a homework row shows its title, its state and a link `/practice/homework/<id>`.
- **`/practice/game/[assignment]`:** the title, the intro and `GamePlayer` with `publicRounds(content)` only, the assignment id and `Math.ceil(PASS_RATIO × rounds)`. Null content shows the unavailable line.
- **`GamePlayer`** is the sample player with these edits:
  - it calls `/practice/game/<id>/play` once, then `/practice/game/<id>/action`;
  - the `reasoning` kind is gone;
  - the finish card shows the server's `finished`;
  - "סיום" on the last round with rounds still unanswered shows the missing-rounds line and the jump button;
  - 409 and 503 show their lines and keep the input.
- **`/practice/homework/[assignment]`:** a view of `drive` or `unreadable` shows the unavailable line.
  - **Open:** `HomeworkAnswers` shows each question with `MathText`, its files (images as `<img src="/files/<fileId>">`, PDFs as links), a file input `accept="image/jpeg,image/png,image/heic,image/heif,application/pdf"` with `capture` left unset (so phones offer camera and files), a remove button per file, and the submit button with its confirmation dialog.
  - **Submitted:** the submitted line, and files without remove buttons.
  - **Marked:** each question's mark and comment.
  - Each upload is its own `fetch` with `FormData`. An error shows under its question, and the other files stay.

**Copy, exact (`PRACTICE_COPY`):**

| Where | Hebrew |
|---|---|
| list heading | תרגול |
| games heading | משחקי תרגול |
| homework heading | שיעורי בית |
| empty | משחקי תרגול ושיעורי בית יופיעו כאן אחרי השיעור. |
| game open | עוד לא עברתם |
| game passed | עברתם · {correct} מתוך {total} |
| game link | פתיחת המשחק |
| homework open | לפתור ולשלוח |
| homework submitted | נשלח לבדיקה |
| homework marked | נבדק |
| homework link | פתיחת שיעורי הבית |
| back link | חזרה לתרגול |
| position | שאלה {n} מתוך {total} |
| check answer | בדיקת התשובה |
| hint | רמז |
| show solution | הצגת הפתרון |
| previous | לשאלה הקודמת |
| next | לשאלה הבאה |
| finish | סיום |
| choices label | אפשרויות לתשובה |
| number label | התשובה שלי |
| number placeholder | 1/2 או 0.5 |
| answer first | קודם בחרו או כתבו תשובה. |
| no connection | אין חיבור כרגע. התשובה שלכם לא נמחקה, נסו שוב. |
| missing rounds | נשארו {k} שאלות בלי תשובה. ענו עליהן כדי לסיים. |
| to first unanswered | לשאלה הראשונה בלי תשובה |
| passed heading | עברתם את המשחק! |
| finished heading | סיימתם את המשחק. |
| result line | {correct} מתוך {total} נכונות בניסיון הראשון. |
| passed line | במפה זה מסומן עכשיו בירוק. |
| not passed line | כדי לעבור צריך {needed} נכונות בניסיון הראשון. אפשר לשחק שוב מההתחלה. |
| play again | מההתחלה |
| game stale | המשחק פתוח כבר הרבה זמן. רעננו את הדף. |
| game rate | שיחקתם במשחק הזה הרבה היום. נסו שוב מחר. |
| game unavailable | המשחק לא זמין כרגע. נסו שוב בעוד כמה דקות, או כתבו לנו בוואטסאפ. |
| homework subtitle | שיעורי בית מהשיעור של {date} |
| homework intro | פתרו כל שאלה על דף, צלמו אותו או העלו PDF, ובסוף שלחו לבדיקה. |
| question heading | שאלה {n} |
| add file | צילום או העלאת קובץ |
| file hint | תמונה (JPG, PNG, HEIC) או PDF, עד 15 MB. עד 5 קבצים לשאלה. |
| uploading | מעלים את הקובץ… |
| remove file | הסרה |
| file alt | התשובה לשאלה {n}, קובץ {k} |
| submit | שליחה לבדיקה |
| submit confirm | לשלוח את שיעורי הבית לבדיקה? אחרי השליחה אי אפשר להחליף קבצים. |
| submit unanswered | {k} שאלות עוד בלי תשובה. |
| submit cancel | עוד לא |
| submitting | שולחים לבדיקה… |
| submitted | שיעורי הבית נשלחו לבדיקה. הסימונים וההערות יופיעו כאן אחרי הבדיקה. |
| marked heading | שיעורי הבית נבדקו. |
| mark correct | נכון |
| mark partly | נכון בחלקו |
| mark wrong | לא נכון |
| comment label | הערה: |
| no answer | לא נשלחה תשובה לשאלה הזאת. |
| homework unavailable | שיעורי הבית לא זמינים כרגע. נסו שוב בעוד כמה דקות, או כתבו לנו בוואטסאפ. |
| error type | הקובץ לא נשמר כי אנחנו מקבלים רק תמונה (JPG, PNG, HEIC) או PDF. |
| error size | הקובץ לא נשמר כי הוא גדול מ־15 MB. צלמו שוב או בחרו קובץ קטן יותר. |
| error empty | הקובץ ריק ולכן לא נשמר. בחרו קובץ אחר. |
| error count | אפשר לצרף עד 5 קבצים לשאלה. הסירו קובץ כדי לצרף אחר. |
| error heic | לא הצלחנו לקרוא את התמונה. צלמו אותה שוב או שמרו אותה כ־JPG. |
| error rate | העליתם הרבה קבצים היום. נסו שוב מחר, או שלחו את הקובץ בוואטסאפ. |
| error drive | לא הצלחנו לשמור את הקובץ כרגע. נסו שוב בעוד כמה דקות, או שלחו אותו בוואטסאפ. |
| error closed | שיעורי הבית כבר נשלחו, אז אי אפשר להחליף קבצים. |
| error empty submit | עוד לא צירפתם אף תשובה. צרפו לפחות קובץ אחד ושלחו שוב. |
| error other | לא הצלחנו לשמור. נסו שוב. |

- [ ] **Step 1: Write the failing tests** (source checks and pure checks):
  - `every refusal a family can meet has copy`: each `AnswerRefusal` and `PlayRefusal` reachable from the family routes maps to a `PRACTICE_COPY` key in `homework-answers.tsx` or `game-player.tsx`.
  - `answers never reach the browser`:
    - the game `page.tsx` passes `publicRounds(` to `GamePlayer`, and its source has no `content.rounds` prop;
    - `game-player.tsx` contains none of `solution:`, `answer:` or `hints:`.
  - `the copy has no banned words`: the Hebrew runs (as in plan 4 Task 10) in `copy.ts` and the seven page files contain none of `ניתן`, `אנא`, `בעת`, `אירעה` or `—`, and `!` appears once, in `עברתם את המשחק!`.
  - `math is rendered, not printed`: `practice-list.tsx`, `game-player.tsx` and `homework-answers.tsx` import `MathText` or `mathText`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/family-pages.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the pages. Read `frontend/DESIGN.md` first, and use `frontend/components/ui/`. Work at 390 px; wrap names, numbers and Latin in `<bdi>`.
- [ ] **Step 4: Run** the suite, then `npm --prefix frontend run check`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** every file above with the message "Practice: the family's games and homework pages".

### Task 14: Tutor pages: review list items, homework review, marking

**Files:**
- Modify: `frontend/app/tutor/review-list.tsx` (plan 4 Task 10)
- Create: `frontend/app/tutor/practice-copy.ts`
- Create: `frontend/app/tutor/homework/[item]/page.tsx`
- Create: `frontend/app/tutor/homework/[item]/homework-editor.tsx` (client)
- Create: `frontend/app/tutor/marking/[assignment]/page.tsx`
- Create: `frontend/app/tutor/marking/[assignment]/marking-form.tsx` (client)
- Test: `tests/unit/backend/practice/tutor-pages.test.mjs`

**Interfaces:**
- Consumes: `homeworkReviewView` (Task 8); `markingView` (Task 10); `ReviewItem` (Task 11); `MathText` (Task 13); `currentSession`; `lessonWhen`.
- Produces: pages only.

**Behavior:**
- **`ReviewList`** gains three items:
  - `homework-approval`: the text and a link `/tutor/homework/<itemId>`;
  - `answers-to-mark`: the text and a link `/tutor/marking/<assignmentId>`;
  - `practice-dropped`: the text and a POST form to `/tutor/notices/dismiss` with `notice`.
- **`/tutor/homework/[item]`:** a tutor session, else `redirect('/signin')`. `not-found` → `notFound()`; `forbidden` → `redirect('/tutor')`; `drive` and `unreadable` show their lines.
  - **Not approved:** `HomeworkEditor`, with per question the number, the prompt rendered with `MathText`, a `<textarea>` of the prompt (`maxLength={1500}`), its skill titles and a remove/restore toggle.
    - "save" posts `{baseVersion, questions, approve: false}`; "approve" posts the same with `approve: true`;
    - after `saved`, `router.refresh()`;
    - errors show under their question, and the edits stay.
    - The dismiss form has a confirmation dialog.
  - **Approved:** the approved line and the read-only questions.
- **`/tutor/marking/[assignment]`:** the same session rules. `MarkingForm` shows per question:
  - the prompt, and the files (images inline from `/files/<id>`, PDFs as links);
  - three mark buttons with `aria-pressed`;
  - the comment `<textarea maxLength={500}>`.

  An unanswered question shows the no-answer line and no buttons. "save" posts the chosen marks only, and shows the saved or the remaining line.

**Copy, exact (`practice-copy.ts`):**

| Where | Hebrew |
|---|---|
| approval link | קריאה ואישור |
| marking link | בדיקת התשובות |
| dismiss notice | הסרה מהרשימה |
| review title | שיעורי בית: {studentName} |
| review subtitle | גרסה {version} · מהשיעור ב־{date} |
| question heading | שאלה {n} |
| skills label | יכולות: |
| prompt label | נוסח השאלה |
| remove question | הסרת השאלה |
| restore question | החזרת השאלה |
| removed note | השאלה הזאת תוסר בשמירה. |
| save | שמירת השינויים |
| approve | אישור ופרסום בדף האישי |
| saving | שומרים… |
| saved | נשמרה גרסה {version}. |
| approved | שיעורי הבית אושרו ומופיעים בדף האישי. |
| dismiss | ויתור על שיעורי הבית |
| dismiss confirm | לוותר על שיעורי הבית האלה? הם לא יופיעו בדף האישי. |
| dismiss yes | ויתור על שיעורי הבית |
| dismiss no | לא, להשאיר |
| dismissed | שיעורי הבית האלה לא יישלחו. |
| error empty | שאלה {n} ריקה. כתבו אותה או הסירו אותה. |
| error long | שאלה {n} ארוכה מ־1500 תווים. קצרו אותה. |
| error math | בשאלה {n} יש נוסחה שלא מוצגת נכון. כתבו נוסחאות בין \( ל־\), למשל \(x^2\). |
| error personal | בשאלה {n} מופיע השם של התלמיד/ה. שיעורי הבית נשמרים בלי שמות, אז הורידו אותו ושמרו שוב. |
| error none | צריך להשאיר לפחות שאלה אחת. |
| error unknown-question | הטיוטה השתנתה בינתיים. רעננו את הדף. |
| error stale | מישהו שמר גרסה חדשה בינתיים. רעננו את הדף. |
| error approved | שיעורי הבית האלה כבר אושרו. רעננו את הדף. |
| error dismissed | ויתרו על שיעורי הבית האלה, אז אין מה לשמור. |
| error drive | לא הצלחנו לשמור, כי האתר לא מחובר ל־Drive כרגע. השינויים עדיין כאן, נסו שוב בעוד כמה דקות. |
| error unreadable | הקובץ של שיעורי הבית שונה או נמחק ב־Drive, ולכן אנחנו לא מציגים אותו. |
| error other | לא הצלחנו לשמור. השינויים עדיין כאן, נסו שוב. |
| marking title | בדיקת שיעורי בית: {studentName} |
| marking subtitle | הוגש ב־{date} |
| mark correct | נכון |
| mark partly | חלקית |
| mark wrong | לא נכון |
| comment label | הערה לתלמיד/ה (לא חובה) |
| no answer | לא הוגשה תשובה. |
| save marks | שמירת הבדיקה |
| saving marks | שומרים את הבדיקה… |
| marks saved | הבדיקה נשמרה והמפה עודכנה. |
| marks remaining | נשמר. נשארו {k} תשובות לבדוק. |
| error comment | ההערה בשאלה {n} ארוכה מ־500 תווים. |
| error unanswered | לשאלה {n} לא הוגשה תשובה, אז אין מה לסמן. |
| error not-submitted | שיעורי הבית עוד לא הוגשו. |
| error marks other | לא הצלחנו לשמור את הבדיקה. הסימונים עדיין כאן, נסו שוב. |

- [ ] **Step 1: Write the failing tests:**
  - `every editor and marking error has copy`: each `EditErrorCode`, `SaveHomeworkResult` refusal and `SaveMarksResult` code maps to a `practice-copy.ts` entry used by `homework-editor.tsx` or `marking-form.tsx`.
  - `the review list renders every item kind`: a source check that `review-list.tsx` handles `homework-approval`, `answers-to-mark` and `practice-dropped`, and links `/tutor/homework/` and `/tutor/marking/`.
  - `the copy has no banned words`: as in Task 13, for `practice-copy.ts` and the five page files, with no `!`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/practice/tutor-pages.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** the pages. Read `frontend/DESIGN.md`, and use `frontend/components/ui/` and the tree's color tokens for the mark buttons (green, yellow, red). Work at 390 px.
- [ ] **Step 4: Run** the suite, then `npm --prefix frontend run check`. Expected: PASS, exit 0.
- [ ] **Step 5: Smoke test.**
  1. **The scratch database:** a tutor (`scripts/backend/add-tutor.mjs`), a grade-8 student with a tree, a booked lesson that started an hour ago, and a filed report with one red mark on a `basic` skill (plan 4's form or `curl`).
  2. **A stub `codex`** in the scratch dir: a Node script that writes a valid game or homework answer to the path after `-o`, chosen by whether `schema.json` has `rounds`. Start `npm --prefix frontend run dev` with `SITE_URL=http://localhost:3001`, `CODEX_BIN=<the stub>` and plan 3a's Drive connected to a test Google account, or skip the Drive parts and check that the jobs wait with `drive-unavailable`.
  3. **Check:**
     - `/tutor` lists `שיעורי בית מחכים לאישור`;
     - the editor saves version 2 and approves it;
     - as the family, `/practice` lists the game and the homework;
     - the game finishes with `עברתם את המשחק!` after correct answers;
     - one JPEG and one HEIC (from an iPhone) upload, and submit works;
     - `/tutor/marking/<id>` saves marks, and the student's tree (`readStudentTree` in a REPL) shows the colors.
  4. Stop the server.
- [ ] **Step 6: Commit** every file above with the message "Practice: tutor review and marking pages".

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs' && npm --prefix frontend run check`
Expected: every test passes, and the type check exits 0.

Run: `git grep -nE "from ['\"](\.\./)+src/lib/(server|learning)|new Date\(\)|process\.env" -- frontend/lib/server/{library,practice,ai} frontend/lib/practice frontend/lib/math-text.ts frontend/lib/bidi.ts ':!frontend/lib/server/practice/default-deps.ts'`
Expected: no output. Nothing imports the old server or the old learning code; there is no clock and no environment read outside `practice/default-deps.ts`.

Run: `git grep -nE "solutions\.v|answerKey|aiMark" -- frontend/lib frontend/app/practice frontend/app/tutor`
Expected: no output. No answer key is generated, and nothing marks answers but the tutor.
