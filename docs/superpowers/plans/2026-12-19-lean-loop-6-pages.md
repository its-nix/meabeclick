# Lean loop plan 6: Pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The people-facing pages of the new site:
- the tree view: emoji bubbles in the five colors, a strict tree per strand with linked copies, and a sheet per topic that says where each color came from;
- the student page with four tabs, המפה, תרגול, שיעורים and תשלומים, where only the payer sees תשלומים;
- the tutor dashboard's four sections, a tutor's page for each student (the same tree, with color buttons and history), the payments tab and the calendar settings page.

**Architecture:**
- **Pure tree code** (`frontend/lib/tree/`): drop the topics outside the student's exam level, unfold each strand with plan 1's `unfoldStrand`, and lay it out on a grid. A tree laid out this way never has crossing lines.
- **Server views** (`frontend/lib/server/views/`): one function per page section. It reads the database and returns plain, serializable data, so tests call it directly with `:memory:` databases.
- **One client component** (`frontend/components/tree/`) draws the tree for families and tutors. The tutor gets the color buttons through one `editable` prop.
- **HTTP** is as in plans 2–5: handlers on web `Request`/`Response` in `createPageHandlers(deps)`, thin `route.ts` files, plain HTML forms that answer 303. Only the tree's color buttons use `fetch`.

**Tech Stack:** As plan 5. Next.js 16 app router (layouts, route handlers), React 19, Tailwind 4, `radix-ui` (already installed) for the sheet. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`. The sections this plan builds:
- "The tree on screen" and "Who sees it";
- "A student's tree" (the colors and what each one means);
- "Student page" and "Tutor pages";
- "Payments" and "Accounts and sign-in" ("add another email").

Roadmap row 6 (`docs/superpowers/plans/2026-12-19-lean-loop-roadmap.md`).

Code this plan consumes:
- Plans 1–4 are built and merged on `feat/lean-tutoring-loop`: `frontend/lib/tree/*`, `frontend/lib/server/**` and `frontend/app/{signin,student,tutor,files,book}`.
- Plan 5 is being built in parallel. This plan is written against plan 5's **Interfaces blocks**: `practiceFor`, `PracticeEntry` and `PracticeList`, the `game_results` and `assignments` tables, and the `/practice/*` and `/tutor/{homework,marking}/*` pages. Plan 6 starts after plan 5 lands. If plan 5's merged code names something differently, use the merged name and keep this plan's behavior.

## Global Constraints

**Carried from plans 2–5**
- Type stripping rules: no `enum`, `namespace` or constructor parameter properties. Relative imports end in `.ts`. No `@/` alias under `frontend/lib/server/**` or `frontend/lib/tree/**`; pages may use it.
- `db` and the clock are injected into every server function. Only `pages/default-deps.ts` and the pages themselves call `new Date()` or read `process.env`.
- Tests have no network. Addresses are `@example.com`, names invented.
- Thin `route.ts` files only delegate to `pageHandlers()`: at most 6 lines each, exporting only `POST`.
- Server code may import the pure `src/lib/{plans,contact,lesson-mode,teaching-hours,dates}.ts`, never `src/lib/server/**`. Do not touch `src/**`, `templates/**` or the old app's pages (`frontend/app/app/**`, `frontend/app/(auth)/**` except importing `auth-card.tsx`).
- Hebrew copy follows `frontend/VOICE.md`. The copy in this plan is exact. Read `frontend/DESIGN.md` before any page. Every page works at 390 px. Wrap names, numbers, emails and Latin in `<bdi>`.
- Next.js 16: before writing pages, read the layout, page (`params` and `searchParams` are Promises), `redirect`/`notFound` and route handler docs under `frontend/node_modules/next/dist/docs/`.
- Migrations 1–10 are taken. This plan adds **11**.
- The test command quotes its globs (Node 25.5 fails on directory arguments): `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-timeout=20000 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs'`. The type check is `npm --prefix frontend run check`.
- Branch `feat/lean-tutoring-loop`. Commit by path. Never push or merge.
- Privacy (public repo): never read `mea-beclick-kb/students/`, `mea-beclick-kb/pricing/`, `kb/students/` or `kb/pricing/`.

**Pages (spec, verbatim)**
- "Emoji bubbles, one per topic, filled with the topic's color; the name and grade under it."
- "A strict tree per strand, shown as tabs (one tab per strand). Every bubble hangs from exactly one parent line, so lines never cross. Advanced topics at the top, what they build on below, basics at the bottom."
- "Copies are the same topic: one color, one history, the same games. The main copy is the one in the topic's own strand, and only it is unfolded … Every other copy is folded, drawn with a dashed ring and a 🔗 badge; tapping the badge jumps to the main copy … Tapping any copy highlights all copies at once."
- Roadmap row 6: "a student's strands are unfolded after dropping the topics outside the student's level, so no main copy sits under a topic that level never studies."
- "Tapping a bubble opens a sheet: the topic's skills, each with its color and where the color came from (lesson date, game score, homework, tutor), plus a note when the topic appears in several places. For the tutor, the sheet adds color buttons per topic and per skill."
- "The view opens on the student's own grade. Pan and zoom for the rest."
- Colors: gray "not expected yet", white "assumed known", yellow "taught, not yet checked", red "struggling", green "proven".
- Student page tabs: המפה (the tree), תרגול (games and the current homework), שיעורים (next lesson, book again, past lessons with their Notability PDFs and notes), תשלומים (each lesson's charge and status, the PayBox button, "שילמתי").
- "The תשלומים tab appears only when signed in with the account's payer email … A child signed in with their own email sees three tabs and never receives payment data."
- "The WhatsApp-to-tutor button stays at the top. 'Add another email' lives in the account menu."
- Tutor dashboard, "exactly four sections": today and upcoming lessons with prep cards; reports waiting; the review list; students, with search. "A calendar alert shows only while a calendar write has failed."
- "Payments tab: charges waiting for confirmation (the family tapped 'שילמתי'), unpaid charges, and each student's balance; the tutor taps confirm or not received. Each lesson row on the dashboard and the student's tree page shows a small 'שולם לפי המשפחה' label while a claim waits."
- "A student's page for the tutor: the tree with color buttons, manual override and history." "Each tutor sees the same tree for every student they teach."
- "Calendar settings, on their own page (today's tutor setup: hours, iCal feed, lesson calendar, `זמין להוראה` mode)." "Lior connects [Drive] once from an owner-only control on the calendar settings page."
- "No receipts." Amounts are in agorot.

**Rulings (builder's calls in this plan)**

| # | Question | Ruling |
|---|---|---|
| R1 | Which topics does a student's tree drop? | A skill stays when a placement has grade ≤ 9, **or** the student is below grade 10, **or** the placement's level is one of the student's levels. A topic stays when one of its skills stays. Its `skills` and `needs` keep only kept entries. A student below grade 10 keeps every topic: high-school topics show gray ("not expected yet"). Colors are still computed by `computeTree` on the whole master. |
| R2 | Layout | Leaves in consecutive columns in depth-first order. A parent is centered over its first and last child. Rows are depths, roots on top. The canvas is mirrored, so the first root is on the right. |
| R3 | "Opens on the student's own grade" | The first strand in `STRANDS` order whose tree has a main bubble whose grade range holds the student's grade. Its focus bubble is the one with the smallest depth, then the smallest column, scrolled to the center. Every strand tab has its own focus bubble. |
| R4 | Pan and zoom | Native scrolling (touch and wheel) on the canvas, plus zoom buttons from 50% to 150% in steps of 25% and a "back to my grade" button. No gesture library. |
| R5 | Real color tokens | `--tree-<color>`, `--tree-<color>-ink`, `--tree-<color>-edge` for the five colors, in light and dark. They map to Tailwind's `bg-tree-red`, `text-tree-red-ink` and similar classes. One module, `color-classes.ts`, holds the class strings. Plan 4's report form, plan 5's marking form and the tree all use it. |
| R6 | Dates | Family copy uses words: `familyDay` gives `יום חמישי, 15 באפריל`. Tutor pages use `DD/MM/YYYY`: `tutorDate` gives `15/04/2027`, built on `formatDateTime` from `src/lib/dates.ts`. The new pages, plan 4's and plan 5's pages switch to these. Server emails keep their own formats. |
| R7 | Which students a tutor sees | `canSeeStudent` = owner, or `teaches(db, tutorId, studentId)` from `files/serve.ts` (the student's tutor or any tutor with a booking for them). The dashboard's student list, the tutor's student page, overrides and adding an email all use it. |
| R8 | Override colors | The tutor may set `green`, `yellow`, `red` or `white` ("מניחים שידוע", a reset). Gray comes only from the grade rule. One tap writes one `override` event, with no confirmation, since the next tap can change it. |
| R9 | When "שילמתי" shows | Only for an `owed` charge whose lesson has started, as the terms say families pay at the end of each lesson. A future lesson's charge reads "to pay after the lesson". |
| R10 | Payments the family did not claim | The tutor's unpaid list has "התקבל תשלום", for cash and Bit. "לא התקבל" applies only to a claim. It sets the charge back to `owed` and records `declined_at`. The family then sees a line saying the payment was not found, until they claim again. |
| R11 | Who settles a charge | The booking's tutor, or the owner. Balances add up `owed` (started) plus `claimed`, per student, over the charges the tutor sees. |
| R12 | Busy iCal addresses on the settings page | They are never rendered back. The page shows their count. An empty "new addresses" field keeps them, and a checkbox deletes them all. |
| R13 | Owner on the calendar page | Each tutor edits their own settings. The owner can pick another tutor (`?tutor=<id>`). The Drive connection link moves here from the dashboard header (owner only). |
| R14 | Calendar alert | Lessons that have not ended, with `calendar_failed_at` set and no event id. A tutor sees their own; the owner sees all. Each has "לנסות שוב", which reruns only the calendar write (never a second event). |
| R15 | The standalone `/practice` | It redirects to `/student/practice`. Plan 5's game and homework pages point their back links there. |
| R16 | Adding an email | Only the payer adds one, from the account menu's page, while the account has one email. A tutor who can see the student may add one from the tutor's student page. The added email is never the payer. Nothing is emailed. |
| R17 | The parent dashboard | Plan 6 builds no parent view. Deleting the old `frontend/app/app/parent` with the rest of the old app is plan 7. |
| R18 | The sheet's games | Copies share games because games are keyed by skill. The sheet does not list games. Games are on the תרגול tab. |
| R19 | The WhatsApp-to-tutor button | `whatsappUrl(TUTOR_PHONE, …)`, the business number, as today. Per-tutor numbers are later work. |

## Review Focus

1. **A child's session reaching payment data.** The child is signed in with the student's own email. The tab is hidden, `/student/payments` is a 404, and a POST to claim is refused. No payment view function runs for a non-payer.
   → Task 6 test `only the payer claims`; Task 8 test `a non-payer claim is refused`; Task 10 test `payments are gated on the payer before any data is read`.
2. **A tutor reaching a student they do not teach.** For example, they type `/tutor/students/<id>`, post an override, or add an email. Each is refused, and nothing is written. A tutor who taught one booking can see the student, and the owner sees everyone.
   → Task 5 tests `a tutor sees the students they teach or have booked` and `an override by a tutor who does not teach the student writes nothing`.
3. **A 4 יח״ל student's tree with a 5-only topic in it.** The 5-only topic is never drawn, and no main copy hangs under it.
   → Task 3 test `no main copy sits under a topic outside the level`.
4. **A double tap or stale tab on "שילמתי", confirm or not received.** The second action changes nothing and gets a clear answer. A tutor cannot settle another tutor's lesson.
   → Task 6 tests `a payer claims a started lesson's charge once` and `a charge is settled once, by its tutor or the owner`.
5. **A bubble that cannot be seen or told apart.** For example, a white bubble on the white page in light mode, or ink on a bubble that is too faint in dark mode. Every fill or edge has at least 3:1 against the page and the card, and every ink has at least 4.5:1 on its fill, in both themes. Color names are also in text for screen readers.
   → Task 1 test `every tree color is visible in both themes`.

---

### Task 1: Tree color tokens

**Files:**
- Modify: `frontend/app/globals.css`
- Create: `frontend/lib/tree/color-classes.ts`
- Modify: `frontend/app/tutor/report/[booking]/report-form.tsx`
- Modify: `frontend/app/tutor/marking/[assignment]/marking-form.tsx` (plan 5), if it uses palette classes
- Test: `tests/unit/tree/color-tokens.test.mjs`

**Interfaces:**
- Consumes: `Color` (`frontend/lib/tree/colors.ts`).
- Produces:

```ts
export const COLOR_NAME: Readonly<Record<Color, string>>;     // 'אפור' 'לבן' 'צהוב' 'אדום' 'ירוק'
export const COLOR_MEANING: Readonly<Record<Color, string>>;  // the legend lines below
export const BUBBLE_CLASS: Readonly<Record<Color, string>>;   // fill, ink and edge, e.g. 'bg-tree-red text-tree-red-ink border-tree-red-edge'
export const DOT_CLASS: Readonly<Record<Color, string>>;      // a small dot: fill and edge
export const ON_CLASS: Readonly<Record<'yellow' | 'red' | 'green' | 'white', string>>; // a pressed color button
```

**Token values** (`:root` and `:root[data-theme="dark"]`), as fill / ink / edge:

| Color | Light | Dark |
|---|---|---|
| gray | `#d4d4d4` / `#222222` / `#767676` | `#3a3a3a` / `#f3f3f3` / `#8a8a8a` |
| white | `#ffffff` / `#222222` / `#767676` | `#f3f3f3` / `#191919` / `#f3f3f3` |
| yellow | `#f6d34a` / `#222222` / `#8a6d00` | `#e8c33a` / `#191919` / `#e8c33a` |
| red | `#b12436` / `#ffffff` / `#b12436` | `#ff8f87` / `#191919` / `#ff8f87` |
| green | `#287563` / `#ffffff` / `#287563` | `#65d6a8` / `#191919` / `#65d6a8` |

`@theme inline` gains `--color-tree-<c>`, `--color-tree-<c>-ink` and `--color-tree-<c>-edge` for each color.

**Copy, exact (`COLOR_MEANING`):**

| Color | Hebrew |
|---|---|
| white | לבן: לפי הכיתה, מניחים שזה כבר ידוע |
| yellow | צהוב: נלמד בשיעור, עוד לא נבדק |
| red | אדום: עוד קשה, נחזור על זה |
| green | ירוק: הובן |
| gray | אפור: עוד לא בתכנית לכיתה הזאת |

- [ ] **Step 1: Write the failing tests** in `tests/unit/tree/color-tokens.test.mjs`. Read `globals.css` as text and pull each block's custom properties with a regex.
  - `every tree color is visible in both themes`. For each theme and color:
    - the WCAG contrast of ink on fill is ≥ 4.5;
    - the contrast of the edge against `--background` and against `--card` is ≥ 3.
  - `the tokens reach Tailwind`: `@theme inline` defines `--color-tree-<c>`, `-ink` and `-edge` for all five colors.
  - `every color has a name, a meaning and a class`: the keys of `COLOR_NAME`, `COLOR_MEANING`, `BUBBLE_CLASS` and `DOT_CLASS` are exactly the five colors, and each `BUBBLE_CLASS` value contains `bg-tree-<c>`.
  - `no page paints tree colors from the palette`: every `.tsx` under `frontend/app/{tutor,student,practice}` and `frontend/components/tree` has no match for `/\b(bg|border|text)-(yellow|red|green|zinc)-\d{2,3}\b/`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/tree/color-tokens.test.mjs`. Expected: FAIL, the module is missing.
- [ ] **Step 3: Implement.**
  - Add the tokens and the module.
  - In `report-form.tsx`, delete the local `DOT`, `COLOR_NAME` and `MARKS[].on` classes and use `DOT_CLASS`, `COLOR_NAME` and `ON_CLASS`. The copy does not change.
  - Do the same for any tree-color palette classes in plan 5's `marking-form.tsx`.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** the files above with the message "Tree color tokens for light and dark".

### Task 2: Dates as people read them

**Files:**
- Create: `frontend/lib/when.ts`
- Modify: `frontend/app/tutor/report/[booking]/page.tsx`
- Modify, if they show `lessonWhen` dates (plan 5's pages): `frontend/app/practice/homework/[assignment]/page.tsx`, `frontend/app/tutor/homework/[item]/page.tsx`, `frontend/app/tutor/marking/[assignment]/page.tsx`
- Test: `tests/unit/backend/pages/when.test.mjs`

**Interfaces:**
- Consumes: `formatDateTime`, `israelTime` (`src/lib/dates.ts`).
- Produces:

```ts
export function familyDay(iso: string): string;   // 'יום חמישי, 15 באפריל' (he-IL, Asia/Jerusalem, weekday long, day numeric, month long)
export function familyWhen(iso: string): string;  // 'יום חמישי, 15 באפריל בשעה 14:00'
export function tutorDate(iso: string): string;   // '15/04/2027'
export function tutorWhen(iso: string): string;   // '15/04/2027 בשעה 14:00'
```

- [ ] **Step 1: Write the failing tests:**
  - `family dates read as words`: `familyDay('2027-04-15T11:00:00.000Z')` is `'יום חמישי, 15 באפריל'`. `familyWhen` of the same is `'יום חמישי, 15 באפריל בשעה 14:00'`.
  - `tutor dates are DD/MM/YYYY in Israel`: `tutorDate('2027-04-15T22:30:00.000Z')` is `'16/04/2027'`, because it is already the next day in Israel. `tutorWhen('2027-04-15T11:00:00.000Z')` is `'15/04/2027 בשעה 14:00'`.
  - `no page prints an ISO date`: no `.tsx` under `frontend/app/{student,tutor,practice}` imports `lessonWhen`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** `when.ts`. In each listed page, replace the date part of `lessonWhen`:
  - tutor pages use `tutorDate`/`tutorWhen`;
  - family pages use `familyDay`/`familyWhen`.

  The dashboard page is rewritten in Task 11. Until then, keep its import, but add it to the test's allow-list with the comment `// Task 11 removes this`, and Task 11 removes the entry.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Dates in words for families, DD/MM/YYYY for tutors".

### Task 3: A student's strands, laid out

**Files:**
- Create: `frontend/lib/tree/student-view.ts`
- Create: `frontend/lib/tree/layout.ts`
- Test: `tests/unit/tree/student-view.test.mjs`
- Test: `tests/unit/tree/layout.test.mjs`

**Interfaces:**
- Consumes: `MasterTree`, `MasterTopic`, `MasterSkill`, `StrandKey`, `STRANDS` (plan 1); `unfoldStrand`, `DisplayNode` (plan 1); `StudentScope` (plan 2); `gradeLabel` (plan 4's `scope-label.ts`).
- Produces:

```ts
// student-view.ts
export function skillInLevel(skill: MasterSkill, scope: StudentScope): boolean;              // ruling R1
export function levelTree(master: MasterTree, scope: StudentScope): MasterTree;            // kept topics, skills and needs only; master order
export interface StudentStrand { key: StrandKey; title: string; roots: DisplayNode[] }
export function studentStrands(master: MasterTree, scope: StudentScope): StudentStrand[];  // STRANDS order; strands with no kept topic left out
export function topicGrades(topic: MasterTopic, scope: StudentScope): { from: number; to: number } | null; // over kept placements
export function gradesText(range: { from: number; to: number }): string;                   // 'כיתה ח׳', 'כיתה ט׳–י׳'
export function placesCount(strands: StudentStrand[]): Record<string, number>;             // every appearance, main and copies
// layout.ts
export interface LaidNode { id: string; topicKey: string; copy: boolean; column: number; depth: number; parent: string | null }
export interface StrandLayout { nodes: LaidNode[]; columns: number; rows: number }        // nodes in depth-first preorder
export function layoutStrand(roots: DisplayNode[]): StrandLayout;                          // ruling R2; ids '0', '0.1', '0.1.0'
export function focusNode(layout: StrandLayout, atGrade: (topicKey: string) => boolean): string | null; // ruling R3
```

- [ ] **Step 1: Write the failing tests.** Use `fixture()` from `tests/unit/backend/tree-fixture.mjs`, and define `S(grade, levels = [])` locally as plan 2's `colors.test.mjs` does.
  - `a student below grade 10 keeps every topic`: `levelTree(fixture(), S(8)).topics.length` equals the fixture's topic count.
  - `a high-school student keeps only their level`. With `levelTree(fixture(), S(11,[4]))`:
    - there is no `hs.five`;
    - `hs.four.skills` are only `hs.four.a`;
    - `hs.four.needs` deep-equals `['alg.top']`;
    - with `S(11,[3])` there is neither `hs.four` nor `hs.five`, and `studentStrands` has no `functions` strand.
  - `no main copy sits under a topic outside the level`. Use an inline master with strand `functions`:
    - `f.five` (skill at 10/5) needs `f.base` (grade 9);
    - `f.four` (skill at 10/4) needs `f.base`.

    Then:
    - unfolded from the whole master, `f.base`'s main copy is under `f.five`;
    - `studentStrands(m, S(10,[4]))` gives `[{topicKey:'f.four', copy:false, children:[{topicKey:'f.base', copy:false, children:[]}]}]` as the `functions` roots.
  - `every kept topic is main exactly once`: on the committed master, for each of `S(4)`, `S(8)`, `S(10,[3])`, `S(11,[4])` and `S(12,[3,4,5])`, every topic of `levelTree` appears exactly once with `copy: false` across `studentStrands`.
  - `grades read as a range for the student`. `gradesText(topicGrades(…))` gives:
    - `num.band` at `S(8)`: `'כיתה ג׳–ד׳'`;
    - `hs.four` at `S(11,[4])`: `'כיתה י׳'`;
    - `hs.four` at `S(11,[5])`: `'כיתה י׳–י״א'`.
  - `copies are counted`: in the fixture at `S(9)`, `placesCount` gives `alg.top` 2 (its main copy in algebra and a copy under `hs.four`).
  - Layout, on plan 1's unfold fixture (`A` needs `B`, `C`; `B` needs `D`; `C` needs `B`): `layoutStrand` gives the nodes below, with `columns: 2` and `rows: 3`:

    | id | topic | column | depth |
    |---|---|---|---|
    | `0` | A | 0.5 | 0 |
    | `0.0` | B | 0 | 1 |
    | `0.0.0` | D (copy) | 0 | 2 |
    | `0.1` | C | 1 | 1 |
    | `0.1.0` | B (copy) | 1 | 2 |

  - `lines never cross on the real tree`. For every strand of the committed master at each scope above:
    - no two nodes share `(column, depth)`;
    - at each depth, the nodes sorted by column have parents with non-decreasing columns.
  - `focus picks the shallowest bubble at the grade`. With a predicate true for `B` and `C`, the focus is `'0.0'`. With a predicate that is always false, it is `null`. A copy is never the focus.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/tree/student-view.test.mjs tests/unit/tree/layout.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules. `studentStrands` is `unfoldStrand(levelTree(master, scope), key)` for each strand.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Tree: a student's strands, filtered by level and laid out".

### Task 4: Student views: the tree, its history, the lessons

**Files:**
- Create: `frontend/lib/server/views/tree.ts`
- Create: `frontend/lib/server/views/lessons.ts`
- Test: `tests/unit/backend/pages/tree-view.test.mjs`
- Test: `tests/unit/backend/pages/lessons-view.test.mjs`

**Interfaces:**
- Consumes: Task 3; Task 2's `familyDay`, `tutorDate`; `readStudentTree`, `StoredTreeEvent`, `getStudent` (plan 2); `scopeLabel` (plan 4); `lessonTopic` (plan 4's `prep/prompt.ts`); plan 5's `game_results` table.
- Produces:

```ts
// views/tree.ts
export interface TreeSkillView { key: string; title: string; color: Color; origin: string }
export interface TreeTopicView { key: string; title: string; emoji: string; color: Color; grades: string; hint: boolean; places: number; skills: TreeSkillView[] }
export interface TreeStrandView { key: StrandKey; title: string; layout: StrandLayout; focus: string | null }
export interface TreeViewData { studentId: number; firstName: string; scope: string; strands: TreeStrandView[];
  topics: Record<string, TreeTopicView>; initialStrand: StrandKey | null }
export function studentTreeView(db: DatabaseSync, master: MasterTree, studentId: number): TreeViewData | null; // null: no student or no tree
export interface HistoryRow { eventId: number; date: string; node: string; color: MarkColor; source: string }
export function treeHistory(db: DatabaseSync, master: MasterTree, studentId: number, limit?: number): HistoryRow[]; // newest first; default 100
// views/lessons.ts
export interface FamilyLesson { bookingId: number; start: string; minutes: number; topic: string; tutorName: string;
  report: null | { note: string; notesFileId: number | null } }
export function familyLessons(db: DatabaseSync, master: MasterTree, studentId: number, now: Date): { upcoming: FamilyLesson[]; past: FamilyLesson[] };
// upcoming: booked, end > now, soonest first. past: booked, end <= now, newest first. Cancelled bookings are left out.
```

**Behavior (`studentTreeView`):**
- `topics` holds every topic of `levelTree`. Its skills are the kept skills, in master order. `color` comes from `computeTree` on the **whole** master.
- `hint` means the topic key is in `computed.hints`.
- `grades` is `gradesText(topicGrades(...))`, and `places` comes from `placesCount`.
- `focus` uses `topicGrades(...)` holding `scope.grade`. `initialStrand` follows ruling R3.
- **`origin`** of a skill depends on its `Cause`:

| Cause | Hebrew |
|---|---|
| grade, white | לפי הכיתה |
| grade, gray | עוד לא בתכנית |
| event `report`, ref `report:<id>` | מהשיעור ב{familyDay(booking start)} |
| event `game`, ref `game-result:<id>` | ממשחק תרגול, {correct} מתוך {total} |
| event `game`, no result row | ממשחק תרגול |
| event `homework` | מבדיקת שיעורי הבית ב{familyDay(at)} |
| event `override` | סימון של {tutorName} ב{familyDay(at)} |
| event `import` | מהמעקב שלנו לפני האתר החדש |
| spread | ירוק כי הנושא {title of fromTopic} הובן |

**History (`treeHistory`):**
- `date` is `tutorDate(at)`. `node` is `{emoji} {title}` for a topic and the skill's title for a skill.
- `source` is one of: `דיווח שיעור`, `משחק תרגול`, `שיעורי בית`, `סימון ידני: {tutorName}` or `ייבוא`.

- [ ] **Step 1: Write the failing tests** with plan 4's `loopDb`, `addBooking` and `NOW` (`tests/unit/backend/tutor/loop-fixture.mjs`).
  - `a report mark colors the topic and names the lesson`:
    1. Insert a `lesson_reports` row for a past booking.
    2. Record `alg.mid` red with ref `report:<id>`.
    3. Then:
       - `topics['alg.mid'].color` is `'red'`;
       - its skill's `origin` is `` `מהשיעור ב${familyDay(start)}` ``;
       - `topics['alg.base'].hint` is true;
       - a white skill's origin is `לפי הכיתה`, and a gray one's is `עוד לא בתכנית`.
  - `an override names its tutor, a spread names its topic`. For a grade 9 student, an override sets `alg.top` green:
    - `alg.top.a`'s origin is `` `סימון של Test Tutor ב${familyDay(at)}` ``;
    - `alg.mid.a`'s origin is `ירוק כי הנושא <alg.top title> הובן`.
  - `a game result shows its score`:
    1. With `PRAGMA foreign_keys = OFF`, insert a `game_results` row with 9 of 10.
    2. Record a `game` event with ref `game-result:<id>`.
    3. The origin is `ממשחק תרגול, 9 מתוך 10`. With an unknown result id, it is `ממשחק תרגול`.
  - `the view follows the student's level`: for a grade 11 student at level 4, `topics` has no `hs.five`, and `strands` has no strand without topics.
  - `the view opens on the student's grade`: for a grade 8 student, `initialStrand` is a strand whose `focus` node's topic has a grade range holding 8.
  - `history lists events newest first with their source`: an override, then a report mark, give the report first, with `source` `דיווח שיעור` and `date` in `DD/MM/YYYY`.
  - `no tree, no view`: a student id with no row gives `null`.
  - Lessons:
    - `lessons split into upcoming and past`: one past booking with a report and a stored notes file, one past booking with no report, one future booking and one cancelled booking give:
      - `upcoming` with the future booking;
      - `past` newest first, with the report's note and `notesFileId`, and `report: null` for the other;
      - no cancelled booking in either list.
    - `a report whose PDF is still uploading has no file yet`: `notesFileId` is `null`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** both modules. Read the tutors' names, the reports' bookings and the game results once per call into maps, not once per skill.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Student views: tree with color origins, history, lessons".

### Task 5: A tutor's students and manual overrides

**Files:**
- Create: `frontend/lib/server/views/students.ts`
- Test: `tests/unit/backend/pages/students.test.mjs`

**Interfaces:**
- Consumes: `teaches` (`frontend/lib/server/files/serve.ts`); `Tutor`, `getStudent` (plan 2); `recordTreeEvents`, `readStudentTree` (plan 2); `scopeLabel` (plan 4).
- Produces:

```ts
export function canSeeStudent(db: DatabaseSync, tutor: Tutor, studentId: number): boolean;   // ruling R7
export interface StudentRow { id: number; name: string; scope: string; nextLesson: string | null } // nextLesson: start ISO of the soonest booked lesson not ended
export function tutorStudents(db: DatabaseSync, tutor: Tutor, query: string, now: Date): StudentRow[];
export type OverrideResult = 'saved' | 'forbidden' | 'not-found' | 'invalid';
export function overrideNode(db: DatabaseSync, master: MasterTree, tutor: Tutor, a: { studentId: number; node: unknown; color: unknown }, now: Date): OverrideResult;
```

**Behavior:**
- **`tutorStudents`:**
  - For the owner, every student; otherwise the students `teaches` allows.
  - `query` is trimmed, lowercased, NFC-normalized and cut to 100 characters. An empty query matches all. Otherwise it matches a substring of `first last` or of any of the student's emails.
  - Ordered by `first last` with `localeCompare(…, 'he')`.
- **`overrideNode`:**
  - an unknown student or one without a tree → `not-found`;
  - `!canSeeStudent` → `forbidden`;
  - a color outside `green`, `yellow`, `red`, `white`, or a node not in the master → `invalid`;
  - otherwise one `recordTreeEvents` call with source `override`, actor the tutor, ref `null` and `at` now.

- [ ] **Step 1: Write the failing tests** (`loopDb`, `addStudent`, `addBooking`):
  - `a tutor sees the students they teach or have booked`:
    - the student's tutor sees them;
    - after `other` gets a booking for the student, `other` sees them too;
    - a fourth tutor does not;
    - the owner sees every student.
  - `search matches part of a name or an email`: students `Dana Levi` (payer `dana.parent@example.com`) and `Noa Cohen`:
    - `'lev'` finds Dana;
    - `'DANA.PARENT'` finds Dana;
    - `''` finds both, in name order;
    - `'zzz'` finds none.
  - `the next lesson is the soonest one not ended`.
  - `an override writes one event with the tutor as actor`: `overrideNode(... {node:'alg.mid', color:'green'})` gives `saved`, and the newest event has source `override` and `actor_tutor_id` = the tutor.
  - `an override by a tutor who does not teach the student writes nothing`: it gives `forbidden`, and the `tree_events` count is unchanged.
  - `gray and unknown nodes are refused`: color `'gray'` gives `invalid`, and so does node `'gone.key'`. Both write nothing.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement `students.ts`.**
- [ ] **Step 4: Run** the full test command. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Tutor's students: access, search and manual overrides".

### Task 6: Payments

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 11)
- Create: `frontend/lib/server/payments.ts`
- Test: `tests/unit/backend/pages/payments.test.mjs`

**Interfaces:**
- Consumes: `isPayer`, `Tutor` (plan 2); the `charges` table (plan 3b).
- Produces:

```ts
export type FamilyChargeState = 'later' | 'owed' | 'claimed' | 'paid';
export interface FamilyCharge { chargeId: number; bookingId: number; start: string; minutes: number; amountAgorot: number; state: FamilyChargeState; declined: boolean }
export function familyCharges(db: DatabaseSync, studentId: number, now: Date): { items: FamilyCharge[]; dueAgorot: number };
// newest lesson first; cancelled left out; 'later' = owed and not started; dueAgorot = sum of 'owed'
export type ClaimResult = 'claimed' | 'not-found' | 'not-payer' | 'not-owed' | 'not-started';
export function claimCharge(db: DatabaseSync, family: { studentId: number; email: string }, chargeId: number, now: Date): ClaimResult;
export type SettleResult = 'paid' | 'not-received' | 'not-found' | 'forbidden' | 'not-claimed' | 'not-owed';
export function settleCharge(db: DatabaseSync, tutor: Tutor, chargeId: number, outcome: 'paid' | 'not-received', now: Date): SettleResult;
export interface TutorChargeRow { chargeId: number; bookingId: number; studentId: number; studentName: string; start: string; amountAgorot: number; claimedAt: string | null }
export interface TutorPayments { claimed: TutorChargeRow[]; unpaid: TutorChargeRow[];
  balances: { studentId: number; studentName: string; owedAgorot: number; claimedAgorot: number }[] }
export function tutorPayments(db: DatabaseSync, tutor: Tutor, now: Date): TutorPayments;
// claimed: oldest claim first; unpaid: owed and started, oldest lesson first; balances: non-zero, largest total first
export function claimsWaiting(db: DatabaseSync, bookingIds: number[]): Set<number>;          // bookings whose charge is 'claimed'
export function claimCountFor(db: DatabaseSync, studentId: number): number;
```

- Migration 11 `payments`:

```sql
ALTER TABLE charges ADD COLUMN claimed_at TEXT;
ALTER TABLE charges ADD COLUMN declined_at TEXT;
ALTER TABLE charges ADD COLUMN paid_at TEXT;
ALTER TABLE charges ADD COLUMN settled_by_tutor_id INTEGER REFERENCES tutors(id);
```

**Behavior:**
- **`claimCharge`.** It refuses with these results, in this order:
  - `not-found`: the charge is not this student's, or is cancelled;
  - `not-payer`: the email is not the payer;
  - `not-owed`: the status is not `owed`;
  - `not-started`: the lesson has not started.

  Otherwise it sets `status = 'claimed'`, `claimed_at` and `updated_at`, and clears `declined_at`. The update is guarded by `WHERE status = 'owed'`, so two taps claim once.
- **`settleCharge`.** It checks visibility first (ruling R11): the booking's tutor or the owner, else `forbidden`. A missing charge is `not-found`.
  - `paid` from `claimed`, or from `owed` with a started lesson (ruling R10): it sets `status = 'paid'`, `paid_at` and `settled_by_tutor_id`. From any other state → `not-owed`.
  - `not-received` from `claimed` only: it sets `status = 'owed'`, clears `claimed_at` and sets `declined_at`. Otherwise → `not-claimed`.
  - Each update is guarded by its expected status.
- **Visibility for `tutorPayments`** is the same as for `settleCharge`.

- [ ] **Step 1: Write the failing tests.** Use `loopDb` and a local helper `addCharge(db, {studentId, tutorId, startMs, amount = 21500, status = 'owed'})`, which calls `addBooking` and inserts the `charges` row.
  - `a payer claims a started lesson's charge once`:
    - the first call gives `claimed`, and the row is `claimed` with `claimed_at` set;
    - the second call gives `not-owed`.
  - `only the payer claims`: the student's second, non-payer email gives `not-payer`, and the row is unchanged.
  - `a future lesson cannot be claimed yet`: it gives `not-started`, and `familyCharges` shows it as `later`.
  - `another student's charge is not found`.
  - `a charge is settled once, by its tutor or the owner`:
    - `other` gets `forbidden`;
    - the tutor's `paid` on a claim gives `paid`;
    - a second `paid` gives `not-owed`;
    - the owner can settle another tutor's lesson.
  - `not received sends the claim back`:
    - `not-received` gives `owed`;
    - `familyCharges` shows `declined: true`;
    - a new claim clears it;
    - `not-received` on an `owed` charge gives `not-claimed`.
  - `cash can be recorded without a claim`: `paid` on an owed, started charge gives `paid`.
  - `the family sees each charge and what is due`:
    - one each of later, owed, claimed, paid and cancelled gives four items, newest first;
    - `dueAgorot` equals the owed amount.
  - `the tutor sees claims, unpaid charges and balances`:
    - only charges for the tutor's lessons, and all for the owner;
    - balances add owed and claimed per student, and a fully paid student is left out.
  - `labels show only while a claim waits`: `claimsWaiting` holds the claimed booking only, and `claimCountFor` counts it.
  - `migration 11 adds the columns`: `PRAGMA table_info(charges)` lists the four new columns.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** migration 11 and `payments.ts`.
- [ ] **Step 4: Run** the full test command. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Payments: claims, confirmation and balances".

### Task 7: Calendar alert, retry and the settings form

**Files:**
- Create: `frontend/lib/server/booking/calendar-admin.ts`
- Modify: `frontend/lib/server/booking/after.ts`
- Test: `tests/unit/backend/pages/calendar-admin.test.mjs`

**Interfaces:**
- Consumes: `markCalendar`, `getBooking`, `Booking` (plan 3b); `readTutorCalendar`, `setTutorCalendar`, `bookableTutors` (plan 3b); `bookingEvent`, `lessonFacts` (plan 3b); `WEEKDAYS` (`src/lib/teaching-hours.ts`).
- Produces:

```ts
// after.ts: the calendar step moves out, unchanged in behavior
export type CalendarDeps = Pick<SubmitDeps, 'db' | 'master' | 'calendar' | 'now'>;
export function lessonFacts(deps: Pick<SubmitDeps, 'db' | 'master'>, b: Booking): LessonFacts;
export function writeLessonEvent(deps: CalendarDeps, b: Booking): Promise<boolean>;  // afterBooking calls it
// calendar-admin.ts
export interface CalendarAlert { bookingId: number; studentName: string; start: string }
export function calendarAlerts(db: DatabaseSync, tutor: Tutor, now: Date): CalendarAlert[];   // ruling R14; soonest first
export function retryCalendarEvent(deps: CalendarDeps, tutor: Tutor, bookingId: number): Promise<'ok' | 'failed' | 'forbidden' | 'not-found'>;
export type CalendarField = 'availabilitySource' | 'teachingHours' | 'calendarId' | 'busyIcs' | 'meetUrl';
export function parseCalendarForm(form: FormData): { ok: true; patch: Parameters<typeof setTutorCalendar>[2] } | { ok: false; field: CalendarField };
export interface CalendarPageView { tutorId: number; tutorName: string; source: 'hours' | 'calendar'; hours: TeachingHours;
  calendarId: string | null; busyCount: number; meetUrl: string | null; missing: ('calendar' | 'busy')[];
  others: { id: number; name: string }[] }   // others: the owner's tutor picker; [] for a tutor
export function calendarPageView(db: DatabaseSync, viewer: Tutor, tutorId: number): CalendarPageView | 'forbidden' | 'not-found';
```

**Behavior:**
- **`retryCalendarEvent`:**
  - The booking's tutor or the owner, else `forbidden`.
  - A booking that already has an event id gives `ok` with no write.
  - Otherwise `writeLessonEvent`: `true` → `ok`, `false` → `failed`.
- **`parseCalendarForm`.** The fields are:
  - `availabilitySource`;
  - for each weekday `d`: `day-<d>` (checkbox), `from-<d>` and `to-<d>`, which build `teachingHours` (checked days only, through `parseTeachingHours`);
  - `calendarId` (empty → `null`);
  - `busyIcs`, a textarea split on newlines, trimmed, empties dropped. Left out of the patch when empty, unless `clearBusy` is on, which gives `[]` (ruling R12);
  - `meetUrl` (empty → `null`).

  It returns the first failing field in that order. It also runs the patch through the same checks `setTutorCalendar` uses: call `setTutorCalendar` inside a transaction that is always rolled back, or share its validators. The form must never half-save.
- **`calendarPageView`** never returns the busy addresses, only `busyCount`.

- [ ] **Step 1: Write the failing tests** (`loopDb`, a fake `calendar.insert`):
  - `a failed calendar write shows until it is fixed`:
    - a future booking marked with `markCalendar(... {error})` is in the tutor's `calendarAlerts`, and in the owner's, but not in `other`'s;
    - a past one is not listed;
    - after a successful `retryCalendarEvent`, the list is empty.
  - `a retry that fails again keeps the alert`: an `insert` that throws gives `failed`, and the alert stays.
  - `a lesson already in the calendar is not written twice`: with an event id set, `insert` is never called.
  - `the after-booking steps still write the event`: plan 3b's `tests/unit/backend/booking/submit.test.mjs` passes unchanged.
  - `the settings form becomes a patch`:
    - days 0 and 4 checked, `calendar`, an id, two https addresses and a Meet room give the matching patch;
    - an empty busy field gives no `busyIcs` key;
    - `clearBusy=on` gives `busyIcs: []`.
  - `a bad field is named and nothing is written`. Each of these gives the named field, and the tutor's row is unchanged:
    - `to-0` before `from-0` → `teachingHours`;
    - `http://` → `busyIcs`;
    - a bad Meet room → `meetUrl`.
  - `the page never shows a busy address`: `JSON.stringify(calendarPageView(...))` does not contain the saved address, and `busyCount` is 2.
  - `only the owner opens another tutor's settings`: a tutor opening `other` gives `forbidden`; the owner gets the view and a non-empty `others`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Move the calendar block of `afterBooking` into `writeLessonEvent`, without changing its log lines or its `markCalendar` calls. Then write `calendar-admin.ts`.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Calendar: failed-write alert, retry and the settings form".

### Task 8: Page handlers and routes

**Files:**
- Create: `frontend/lib/server/pages/handlers.ts`
- Create: `frontend/lib/server/pages/default-deps.ts`
- Create the route files:
  - `frontend/app/student/payments/claim/route.ts`
  - `frontend/app/student/emails/add/route.ts`
  - `frontend/app/tutor/payments/settle/route.ts`
  - `frontend/app/tutor/students/[student]/tree/route.ts`
  - `frontend/app/tutor/students/[student]/emails/route.ts`
  - `frontend/app/tutor/calendar/save/route.ts`
  - `frontend/app/tutor/calendar/retry/route.ts`
- Test: `tests/unit/backend/pages/handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 5–7; `addStudentEmail`, `AccountError`, `normalizeEmail` (plan 2); `readSession`, `readCookie`, `SESSION_COOKIE` (plan 2); `postGuard`, `respond`, `seeOther` (`http.ts`); `serviceAccount`, `createLessonEvent` (plan 3b).
- Produces:

```ts
export interface PageDeps { db: DatabaseSync; master: MasterTree; now: () => Date; siteUrl: string;
  calendar: { insert: (calendarId: string, event: object) => Promise<string> } | null }
export function createPageHandlers(deps: PageDeps): {
  claim(req: Request): Promise<Response>;                         // form: charge
  addFamilyEmail(req: Request): Promise<Response>;                // form: email
  settle(req: Request): Promise<Response>;                        // form: charge, outcome=paid|not-received
  override(req: Request, studentId: string): Promise<Response>;   // JSON {node, color}
  addTutorEmail(req: Request, studentId: string): Promise<Response>; // form: email
  saveCalendar(req: Request): Promise<Response>;                  // form, see Task 7; optional tutor
  retryCalendar(req: Request): Promise<Response>;                 // form: booking
};
export function pageHandlers(): ReturnType<typeof createPageHandlers>; // default-deps.ts, memoized; calendar as in booking/default-deps.ts
```

**Behavior.** Every handler is behind `postGuard`. A missing or wrong session kind gives 403. A non-numeric id gives 404.

| Handler | Session | Outcome → answer |
|---|---|---|
| `claim` | family with a student | `claimed` → 303 `/student/payments?claimed=1`; `not-payer` → 403; other refusals → 303 `/student/payments?error=claim` |
| `addFamilyEmail` | family, payer (else 403) | added → 303 `/student/emails?added=1`; `AccountError` → 303 `/student/emails?error=<invalid-email\|duplicate-email\|too-many-emails>` |
| `settle` | tutor | `paid` → 303 `/tutor/payments?done=paid`; `not-received` → `?done=not-received`; `forbidden` → 403; others → `?error=handled` |
| `override` | tutor | JSON `{kind:'saved'}` 200; `invalid` 400; `forbidden` 403; `not-found` 404. Bodies over 4 KB → 413 |
| `addTutorEmail` | tutor; `canSeeStudent`, else 403 | 303 `/tutor/students/<id>?added=1` or `?error=<code>` |
| `saveCalendar` | tutor; another `tutor` id only for the owner (else 403) | 303 `/tutor/calendar?saved=1`, or `?error=<field>`, with `&tutor=<id>` when the owner edits another tutor |
| `retryCalendar` | tutor | `ok` → 303 `/tutor?calendar=ok`; `failed` → `/tutor?calendar=failed`; `forbidden` → 403 |

- [ ] **Step 1: Write the failing tests** (`:memory:` db, sessions from `createSession`, a fake calendar):
  - `a payer claims through the route`: 303 to `?claimed=1`, and the charge is `claimed`.
  - `a non-payer claim is refused`: a family session on the student's second email gets 403, and the row is unchanged.
  - `a payer adds a second email; a third is refused`: first 303 `?added=1`, then `?error=too-many-emails`. A non-payer gets 403.
  - `the tutor settles through the route`: `paid` gives 303 `?done=paid`; `other` gets 403.
  - `an override posts JSON and refuses strangers`: 200 `{kind:'saved'}`; `other` 403; `color:'gray'` 400; a 5 KB body 413.
  - `the calendar form saves or names the bad field`: 303 `?saved=1`; a bad hour gives `?error=teachingHours`; a tutor posting `tutor=<other>` gets 403.
  - `a calendar retry goes back to the dashboard`: 303 `/tutor?calendar=ok`.
  - `a cross-site post is refused`: an evil `Origin` on each handler gives 403.
  - Source checks: each listed `route.ts` matches `/pageHandlers\(\)\.\w+\(req/`, exports only `POST`, and has at most 6 lines.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the handlers, the default deps and the routes. Route files take `{ params }` and pass `(await params).student`.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Pages: claim, settle, override, emails and calendar routes".

### Task 9: The tree view component

**Files:**
- Create: `frontend/components/tree/copy.ts`
- Create: `frontend/components/tree/tree-view.tsx` (client)
- Create: `frontend/components/tree/tree-sheet.tsx` (client)
- Test: `tests/unit/backend/pages/tree-component.test.mjs`

**Interfaces:**
- Consumes: `TreeViewData` (Task 4, types only); `COLOR_NAME`, `COLOR_MEANING`, `BUBBLE_CLASS`, `DOT_CLASS`, `ON_CLASS` (Task 1); `Dialog` from `radix-ui`.
- Produces:

```tsx
export function TreeView({ data, editable }: { data: TreeViewData; editable?: { overrideUrl: string } }): JSX.Element;
export const TREE_COPY: Readonly<Record<string, string>>;
```

**Behavior:**
- **The legend.** Above the tabs, a collapsed `<details>` lists the five `COLOR_MEANING` lines, each with its dot.
- **Strand tabs.** One `role="tab"` button per strand in `data.strands`, inside a `role="tablist"`. Arrow keys move between tabs. The selected tab starts as `initialStrand`.
- **The canvas** is a scroll container with `dir="ltr"`:
  - Each node sits at `left = (columns − 1 − column) × 104px` and `top = depth × 136px`. The canvas is `columns × 104` wide and `rows × 136` tall.
  - An `<svg>` behind the nodes draws one line from each parent's bottom center to the child's top center.
  - Zoom scales the inner canvas with `transform: scale(z)` (origin top right) and sizes the outer box to match.
  - On mount and on each tab change, the canvas scrolls the strand's `focus` node to its center.
- **A bubble:**
  - a `<button>` with a 64 px circle in `BUBBLE_CLASS[color]` and the emoji inside (`aria-hidden`);
  - below it, the title (two lines at most) and `grades`;
  - its accessible name is `{title}, {COLOR_NAME[color]}`, plus `, כדאי לבדוק` when `hint` is set;
  - a copy has a dashed edge (`border-dashed`). A main copy has a solid 2 px edge;
  - a hinted topic has a small marker in the corner.
- **Copies:**
  - A copy has a separate 🔗 `<button>` overlapping its corner (never nested in the bubble button). It switches to the main copy's strand, scrolls to it and highlights it.
  - Tapping a bubble selects its topic. Every node of that topic gets a `ring-2 ring-ring`, in this strand and in any strand the viewer switches to while it stays selected, and the sheet opens.
- **The sheet** is a Radix `Dialog`. It is a bottom sheet under 640 px and a side panel from the start edge above that. It shows:
  - `{emoji} {title}` and `grades`;
  - the hint line, and the places line when `places > 1`;
  - the skills, each with a dot, its color name and `origin`.

  For `editable`, it adds:
  - a "whole topic" row of four color buttons (`ON_CLASS` when pressed);
  - the same four buttons per skill.

  A tap posts `{node, color}` to `overrideUrl` with `fetch`. While it saves, the buttons are disabled and the saving line shows. After `saved`, `router.refresh()` and the saved line. On an error, the error line, and the selection stays.

**Copy, exact (`TREE_COPY`):**

| Where | Hebrew |
|---|---|
| legend summary | מה הצבעים אומרים |
| strand tabs label | תחומים |
| zoom in | הגדלה |
| zoom out | הקטנה |
| back to grade | חזרה לכיתה שלי |
| hint (screen readers) | כדאי לבדוק |
| copy badge label | מעבר לנושא {title} במקום הראשי שלו |
| sheet skills heading | יכולות |
| sheet places | הנושא הזה מופיע במפה ב־{n} מקומות. בכולם אותו צבע ואותם משחקים. |
| sheet hint | כדאי לבדוק: נושא שנשען על הנושא הזה מסומן באדום. |
| sheet close | סגירה |
| override heading | סימון ידני |
| override whole topic | כל הנושא |
| button green | הובן |
| button yellow | נלמד |
| button red | קשה |
| button white | מניחים שידוע |
| saving | שומרים… |
| saved | נשמר. המפה עודכנה. |
| save error | לא הצלחנו לשמור את הסימון. נסו שוב. |
| empty strand set | המפה עוד ריקה לכיתה הזאת. כתבו לנו בוואטסאפ ונסדר את זה. |

- [ ] **Step 1: Write the failing tests** (source checks):
  - `the tree view is a client component built on the layout`: `tree-view.tsx` starts with `"use client";`, has `role="tablist"` and `dir="ltr"`, contains `columns - 1 -` (the mirror), and uses `BUBBLE_CLASS[` and `border-dashed`.
  - `copy badges are not nested in bubbles`: no `<button` opens between a bubble button's open and close tag. Check the JSX by a regex over the bubble component's return.
  - `only the tutor gets color buttons`: `tree-sheet.tsx` renders the override block only under `editable`, and posts with `fetch(` to `editable.overrideUrl`.
  - `every string is in the copy table`: each value of the table above is in `copy.ts`, and the two components import `TREE_COPY`.
  - `the copy has no banned words`: the Hebrew runs (as in plan 4 Task 10) in the three files contain none of `ניתן`, `אנא`, `בעת`, `אירעה`, `!` or `—`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the component. Read `frontend/DESIGN.md` and the `rtl-design` guidance in it. Every tap target is at least 44 px.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Tree view: strand tabs, bubbles, copies and the sheet".

### Task 10: The student page

**Files:**
- Create: `frontend/app/student/family.ts` (server helper)
- Create: `frontend/app/student/copy.ts`
- Create: `frontend/app/student/layout.tsx`
- Create: `frontend/app/student/student-tabs.tsx` (client)
- Modify: `frontend/app/student/page.tsx` (המפה)
- Create: `frontend/app/student/practice/page.tsx`
- Create: `frontend/app/student/lessons/page.tsx`
- Create: `frontend/app/student/payments/page.tsx`
- Create: `frontend/app/student/emails/page.tsx`
- Modify: `frontend/app/practice/page.tsx` (plan 5), to redirect
- Modify: the back links in plan 5's `frontend/app/practice/game/[assignment]/page.tsx` and `frontend/app/practice/homework/[assignment]/page.tsx`
- Test: `tests/unit/backend/pages/student-pages.test.mjs`

**Interfaces:**
- Consumes:
  - Task 4 (`studentTreeView`, `familyLessons`), Task 6 (`familyCharges`) and Task 9 (`TreeView`);
  - plan 5's `practiceFor` and `PracticeList`;
  - `currentSession`, `getStudent`, `studentsForEmail` (plan 2);
  - `whatsappUrl` (plan 4); `TUTOR_PHONE`, `PAYBOX_LINK` (`src/lib/contact.ts`); `formatAgorot`, `planLabel` (`src/lib/plans.ts`); `familyDay`, `familyWhen` (Task 2).
- Produces:

```ts
// family.ts
export function requireFamily(): Promise<{ session: Extract<Session, { kind: 'family' }> & { studentId: number }; student: Student }>;
// redirect('/signin') without a family session; redirect('/signin/pick') without a student; redirect('/signin') for a missing student
```

**Behavior:**
- **The layout** calls `requireFamily()`. Every page also calls it, because a layout does not guard its pages. From top to bottom, the layout shows:
  1. `<h1>` with `<bdi>{first} {last}</bdi>`, and the scope line;
  2. the next lesson line (`familyLessons(...).upcoming[0]`), when there is one;
  3. the WhatsApp button `WhatsAppButton` to `whatsappUrl(TUTOR_PHONE, <prefilled>)`;
  4. the account menu, a `<details>`;
  5. `StudentTabs` with `showPayments={session.isPayer}`.

  `StudentTabs` is a `<nav>` with links to `/student`, `/student/practice`, `/student/lessons` and, for the payer only, `/student/payments`. The current one gets `aria-current="page"` (from `usePathname`).
- **The account menu** shows:
  - the email it signed in with;
  - "add another email" (payer only, while the account has one email) → `/student/emails`;
  - "another personal page" when `studentsForEmail(email).length > 1` → `/signin/pick`;
  - the sign-out form.
- **`/student`:** `TreeView` with `studentTreeView(...)`, no `editable`. A `null` view shows the no-tree line.
- **`/student/practice`:** `PracticeList` over `practiceFor(db, student.id)`. `/practice` becomes `redirect('/student/practice')`.
- **`/student/lessons`:**
  - the upcoming list, each row `familyWhen(start)`, `planLabel(minutes)`, `עם {tutorName}` and the topic;
  - the "book a lesson" link to `/book`;
  - the past list, each row with the day, the topic and the tutor, the note, and the PDF link `/files/<notesFileId>` or the waiting line.
- **`/student/payments`:**
  - It calls `notFound()` when `!session.isPayer`, **before** `familyCharges` is called.
  - It shows the due line, the PayBox link (`PAYBOX_LINK`, `target="_blank"`, `rel="noopener noreferrer"`), the hint, and one row per item with its state.
  - An `owed` row has a POST form to `/student/payments/claim` with `charge`.
  - `?claimed=1` and `?error=claim` show their lines, with `role="status"`.
- **`/student/emails`:**
  - Payer only, else `redirect('/student')`.
  - It lists the account's emails, then the form (POST `/student/emails/add`, `type="email"`, `autocomplete="email"`), or the full line.
  - `?added=1` and `?error=` show their lines.

**Copy, exact (`STUDENT_COPY`):**

| Where | Hebrew |
|---|---|
| tabs label | הדף האישי |
| tab map | המפה |
| tab practice | תרגול |
| tab lessons | שיעורים |
| tab payments | תשלומים |
| next lesson | השיעור הבא: {familyWhen} |
| WhatsApp button | כתבו לנו בוואטסאפ |
| WhatsApp text | שלום, כתבתי מהדף האישי של {firstName}. |
| account menu | החשבון |
| signed in as | נכנסתם עם {email} |
| add email link | הוספת מייל נוסף |
| switch page | מעבר לדף אישי אחר |
| sign out | יציאה |
| no tree | המפה עוד לא מוכנה. כתבו לנו בוואטסאפ ונסדר את זה. |
| upcoming heading | שיעורים קרובים |
| upcoming empty | אין שיעור קבוע כרגע. |
| with tutor | עם {tutorName} |
| book link | קביעת שיעור |
| past heading | שיעורים קודמים |
| past empty | סיכומי השיעורים והדפים מהשיעורים יופיעו כאן אחרי השיעור הראשון. |
| note label | הערה מהשיעור: |
| notes link | הדף מהשיעור (PDF) |
| notes waiting | הדף מהשיעור יעלה לכאן בקרוב. |
| no report | סיכום השיעור יופיע כאן אחרי שנדווח עליו. |
| payments heading | תשלומים |
| due | לתשלום עכשיו: {amount} |
| nothing due | אין כרגע מה לשלם. |
| PayBox button | תשלום ב־PayBox |
| PayBox hint | אחרי התשלום ב־PayBox, לחצו "שילמתי" ליד השיעור. |
| state later | לתשלום אחרי השיעור |
| state owed | לתשלום |
| claim button | שילמתי |
| state claimed | שילמתם, ואנחנו מאשרים את התשלום |
| state paid | שולם |
| declined | לא מצאנו את התשלום הזה. אם שילמתם, כתבו לנו בוואטסאפ. |
| claimed | תודה. נאשר את התשלום אחרי שנראה אותו ב־PayBox. |
| claim error | לא הצלחנו לסמן את התשלום. רעננו את הדף ונסו שוב. |
| payments empty | חיובים יופיעו כאן אחרי השיעור הראשון. |
| emails title | הוספת מייל נוסף |
| emails intro | עוד מייל שייכנס לאותו דף אישי, למשל של התלמיד/ה. אפשר עד שני מיילים. |
| emails list | המיילים בחשבון: |
| email label | המייל הנוסף |
| add email button | הוספת המייל |
| email added | המייל נוסף. אפשר להיכנס איתו מעכשיו. |
| emails full | בחשבון כבר יש שני מיילים, וזה המקסימום. |
| error invalid-email | כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com |
| error duplicate-email | המייל הזה כבר בחשבון. |
| error too-many-emails | בחשבון כבר יש שני מיילים, וזה המקסימום. |
| back | חזרה לדף האישי |

- [ ] **Step 1: Write the failing tests** (source checks):
  - `the four tabs, payments only for the payer`:
    - `student-tabs.tsx` has the four hrefs, and the payments link is rendered only under `showPayments`;
    - `layout.tsx` passes `showPayments={session.isPayer}`.
  - `payments are gated on the payer before any data is read`: in `payments/page.tsx`, the index of `isPayer` (followed by `notFound()`) is before the index of `familyCharges(`.
  - `every page checks the session itself`: each `page.tsx` under `frontend/app/student` calls `requireFamily()`.
  - `the map is the tree, the practice tab is plan 5's list`: `page.tsx` renders `<TreeView` without `editable`; `practice/page.tsx` renders `<PracticeList` with `practiceFor(`; `frontend/app/practice/page.tsx` calls `redirect("/student/practice")`.
  - `PayBox is a plain link and nothing prints a receipt`: `payments/page.tsx` contains `PAYBOX_LINK`, and no file under `frontend/app/student` contains `קבלה` or `receipt`.
  - `every string is in the copy table`, and `the copy has no banned words` as in Task 9 (one `/ה` is allowed, in `emails intro`).
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the pages. Use `Card`, `Button` and `buttonVariants` from `frontend/components/ui/`. Read the Next 16 layout docs first.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Smoke test.** On a scratch database (as in plan 4 Task 10), make a grade 8 student with two emails, one past lesson with a report and its charge, and one future lesson. Start `npm --prefix frontend run dev`. Then:
  1. Signed in as the payer:
     - all four tabs show;
     - the map opens on a grade 8 bubble;
     - a tap opens the sheet with origins;
     - "שילמתי" turns the row into the claimed line.
  2. Signed in as the second email: three tabs show, and `/student/payments` gives 404.
  3. At 390 px, nothing scrolls sideways except the tree canvas.
  4. Stop the server.
- [ ] **Step 6: Commit** with the message "Student page: map, practice, lessons and payments tabs".

### Task 11: Tutor dashboard and a tutor's student page

**Files:**
- Create: `frontend/app/tutor/tutor.ts` (server helper)
- Create: `frontend/app/tutor/pages-copy.ts`
- Create: `frontend/app/tutor/layout.tsx`
- Create: `frontend/app/tutor/tutor-nav.tsx` (client)
- Modify: `frontend/app/tutor/page.tsx`
- Modify: `frontend/app/tutor/prep-card.tsx` (the claim label)
- Create: `frontend/app/tutor/students/[student]/page.tsx`
- Modify: `tests/unit/backend/tutor/pages.test.mjs` (plan 4)
- Modify: `tests/unit/backend/pages/when.test.mjs` (remove the Task 2 allow-list entry)
- Test: `tests/unit/backend/pages/tutor-pages.test.mjs`

**Interfaces:**
- Consumes:
  - Task 2 (`tutorWhen`, `tutorDate`), Task 4 (`studentTreeView`, `treeHistory`), Task 5 (`tutorStudents`, `canSeeStudent`), Task 6 (`claimsWaiting`, `claimCountFor`), Task 7 (`calendarAlerts`) and Task 9 (`TreeView`);
  - plan 4's `upcomingLessons`, `reportsWaiting`, `reviewList`, `PrepCard`, `ReviewList`;
  - `getStudent`.
- Produces: `requireTutor(): Promise<{ tutor: Tutor }>` in `tutor.ts` (`redirect('/signin')` without a tutor session), and the pages.

**Behavior:**
- **The layout** holds `TutorNav`, a `<nav>` with:
  - links to `/tutor`, `/tutor/payments` and `/tutor/calendar`, with `aria-current="page"` by `usePathname`, as a bottom bar under 640 px (DESIGN.md);
  - the sign-out form.

  Plan 4's header greeting stays on the dashboard page. Its Drive link moves to the calendar page (ruling R13).
- **`/tutor`.** The calendar alert comes first, only when `calendarAlerts` is non-empty: a `role="status"` box with one row per lesson and a POST form to `/tutor/calendar/retry` with `booking`. `?calendar=ok|failed` shows its line. Then exactly four `<section>`s, in order:
  1. upcoming lessons;
  2. reports waiting;
  3. the review list;
  4. students.

  Rows in sections 1 and 2 show the claim label when `claimsWaiting(db, ids)` holds their booking. Dates use `tutorWhen`. Section 4 has:
  - a GET form (`q`, `type="search"`);
  - one row per `tutorStudents(db, tutor, q, now)` with `<bdi>{name}</bdi>`, the scope, `השיעור הבא: {tutorWhen}` or the no-lesson line, and a link to `/tutor/students/<id>`.
- **`/tutor/students/[student]`:**
  - a non-numeric or unknown id → `notFound()`; `!canSeeStudent` → `redirect('/tutor')`.
  - It shows the name, the scope and the emails (the payer marked).
  - The claim label shows when `claimCountFor > 0`, linking to `/tutor/payments`.
  - The add-email form shows when the student has one email. `?added=1` and `?error=` show STUDENT_COPY's email lines.
  - Then `TreeView` with `editable={{ overrideUrl: '/tutor/students/<id>/tree' }}`, and the history table from `treeHistory`.

**Copy, exact (`TUTOR_PAGES_COPY`):**

| Where | Hebrew |
|---|---|
| nav label | ניווט |
| nav dashboard | לוח הבקרה |
| nav payments | תשלומים |
| nav calendar | הגדרות יומן |
| claim label | שולם לפי המשפחה |
| alert heading | שיעורים שלא נכנסו ליומן |
| alert row hint | הוסיפו את השיעור ליומן ידנית, או נסו שוב. |
| alert retry | לנסות שוב |
| alert ok | השיעור נכנס ליומן. |
| alert failed | עדיין לא הצלחנו לכתוב ליומן. הוסיפו את השיעור ידנית. |
| students heading | תלמידים |
| search label | חיפוש תלמיד/ה |
| search placeholder | שם או מייל |
| search button | חיפוש |
| no students | עוד אין תלמידים. תלמידים חדשים מגיעים מקביעת שיעור באתר. |
| no results | לא מצאנו תלמידים בשם הזה. נסו חלק מהשם או מייל. |
| next lesson | השיעור הבא: {tutorWhen} |
| no next lesson | אין שיעור קבוע |
| map link | המפה |
| emails label | מיילים: |
| payer mark | מייל התשלומים |
| claims waiting | שולם לפי המשפחה: {n} מחכים לאישור |
| to payments | לתשלומים |
| add email label | מייל נוסף |
| add email button | הוספת המייל |
| history heading | היסטוריה |
| history date | תאריך |
| history node | נושא או יכולת |
| history color | צבע |
| history source | מקור |
| history empty | עוד אין סימונים. סימונים מדיווחים, משחקים ושיעורי בית יופיעו כאן. |
| history limit | מוצגים 100 הסימונים האחרונים. |

- [ ] **Step 1: Write the failing tests.**
  - Update plan 4's `the dashboard has its three sections in order`:
    - rename it `the dashboard has its four sections in order`;
    - add `תלמידים` after `לבדיקה`;
    - replace the Drive link assertion with one on `frontend/app/tutor/calendar/page.tsx` (Task 12). Mark it `{ todo: 'Task 12' }` until Task 12 lands; Task 12 removes the mark.
  - New tests in `tutor-pages.test.mjs`:
    - `the dashboard has exactly four sections`: `page.tsx` has exactly four `<section`.
    - `the dashboard uses the shared rules`: `page.tsx` calls `tutorStudents(`, `calendarAlerts(` and `claimsWaiting(`, and the alert block is guarded by `.length`.
    - `the tutor's student page checks access before reading`: in `students/[student]/page.tsx`, `canSeeStudent(` comes before `studentTreeView(` and `treeHistory(`, and it passes `editable=`.
    - `no ISO dates on tutor pages`: no `lessonWhen` in `frontend/app/tutor/**/*.tsx`, and the allow-list is gone from `when.test.mjs`.
    - Copy coverage and banned words, as in Task 10. Each `/ה` slash form is allowed once, in `search label`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the layout, the nav, the dashboard changes and the student page.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Tutor dashboard: students, calendar alert, claim labels; tutor's student page".

### Task 12: Tutor payments and calendar settings pages

**Files:**
- Create: `frontend/app/tutor/payments/page.tsx`
- Create: `frontend/app/tutor/calendar/page.tsx`
- Modify: `frontend/app/tutor/pages-copy.ts`
- Modify: `tests/unit/backend/tutor/pages.test.mjs` (remove the `todo` mark)
- Test: `tests/unit/backend/pages/tutor-pages.test.mjs` (add)

**Interfaces:**
- Consumes: Task 6 (`tutorPayments`), Task 7 (`calendarPageView`, `CalendarField`), `requireTutor` (Task 11), `formatAgorot`, `tutorDate`, `WEEKDAYS`, `WEEKDAY_NAMES`, `TeachingHours` (`src/lib/teaching-hours.ts`).
- Produces: pages only.

**Behavior:**
- **`/tutor/payments`.** Three sections:
  1. waiting confirmation: student, `tutorDate(start)`, amount, and two POST forms to `/tutor/payments/settle` (`outcome=paid`, `outcome=not-received`);
  2. unpaid: the same row, with only `outcome=paid`;
  3. balances: a table.

  `?done=` and `?error=` show their lines with `role="status"`.
- **`/tutor/calendar`** (`?tutor=` read as a number):
  - `forbidden` → `redirect('/tutor/calendar')`; `not-found` → `notFound()`.
  - A plain HTML form (POST `/tutor/calendar/save`), no client JS:
    - a hidden `tutor` when the owner edits another tutor;
    - the owner's tutor picker (a GET form with a `<select name="tutor">`), only when `others` is non-empty;
    - the bookable status line;
    - two radios for the source;
    - per weekday a checkbox and two `type="time"` inputs (`dir="ltr"`);
    - the calendar id;
    - the busy count, the new-addresses textarea and the clear checkbox;
    - the Meet room;
    - save.
  - Under it, for the owner only, a "Drive" box with `<a href="/tutor/drive">חיבור ל־Drive</a>`.
  - `?saved=1` and `?error=<field>` show their lines.

**Copy, exact (added to `TUTOR_PAGES_COPY`):**

| Where | Hebrew |
|---|---|
| payments title | תשלומים |
| claimed heading | מחכים לאישור |
| claimed empty | אין תשלומים שמחכים לאישור. |
| confirm button | אישור התשלום |
| decline button | לא התקבל |
| unpaid heading | לא שולמו |
| unpaid empty | כל השיעורים שולמו. |
| mark paid button | התקבל תשלום |
| balances heading | יתרות |
| balances student | תלמיד/ה |
| balances owed | לתשלום |
| balances claimed | מחכה לאישור |
| balances empty | אין יתרות פתוחות. |
| done paid | התשלום נרשם. |
| done not-received | סימנו שהתשלום לא התקבל. המשפחה תראה את זה בדף האישי. |
| error handled | התשלום הזה כבר טופל. רעננו את הדף. |
| calendar title | הגדרות יומן |
| settings of | הגדרות של |
| show button | הצגה |
| bookable | אפשר לקבוע שיעורים. |
| not bookable | עוד אי אפשר לקבוע שיעורים: {missing} |
| missing calendar | אין יומן שיעורים |
| missing busy | אין כתובת יומן פרטית |
| source legend | מתי אפשר לקבוע שיעורים |
| source hours | שעות הוראה |
| source calendar | לפי אירועי "זמין להוראה" ביומן |
| hours legend | שעות הוראה |
| from (screen readers) | {day} משעה |
| to (screen readers) | {day} עד שעה |
| calendar id label | יומן השיעורים (מזהה היומן ב־Google) |
| busy count | {n} כתובות יומן פרטיות שמורות |
| busy label | כתובות חדשות במקום השמורות (iCal) |
| busy hint | כתובת אחת בכל שורה. שדה ריק משאיר את השמורות. אחרי השמירה הן לא מוצגות שוב. |
| busy clear | מחיקת כל הכתובות השמורות |
| meet label | חדר ה־Meet הקבוע |
| meet hint | אפשר להשאיר ריק אם אין. |
| save | שמירה |
| saved | ההגדרות נשמרו. |
| error availabilitySource | בחרו מאיפה מגיעות השעות. |
| error teachingHours | אחת השעות לא תקינה. בכל יום, שעת הסיום צריכה להיות אחרי שעת ההתחלה. |
| error calendarId | מזהה היומן ארוך מדי. העתיקו אותו מהגדרות היומן ב־Google. |
| error busyIcs | כתובת יומן צריכה להתחיל ב־https://. אפשר עד 10 כתובות. |
| error meetUrl | הקישור לחדר ה־Meet לא תקין. העתיקו אותו מ־Google Meet, למשל https://meet.google.com/abc-defg-hij |
| drive heading | Drive |

- [ ] **Step 1: Write the failing tests:**
  - `settle forms post the charge and an outcome`: `payments/page.tsx` has `action="/tutor/payments/settle"`, `name="charge"`, and the `paid` and `not-received` values. The `not-received` value appears in the waiting section only.
  - `the calendar page never prints a busy address`: `calendar/page.tsx` uses `busyCount` and not `busyIcs`, and its textarea has no `defaultValue`.
  - `every calendar field has an error line`: each `CalendarField` is a key under `error` in the copy.
  - `the Drive link is the owner's, on the calendar page`: `calendar/page.tsx` contains `חיבור ל־Drive` inside a `role === "owner"` guard. Plan 4's test loses its `todo` mark and passes.
  - Copy coverage and banned words, as in Task 11. `/ה` is allowed once more, in `balances student`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** both pages.
- [ ] **Step 4: Run** the full test command and the type check. Expected: PASS.
- [ ] **Step 5: Smoke test.** On the scratch database from Task 10, as the tutor:
  1. Check the dashboard:
     - it shows four sections;
     - the past lesson row shows `שולם לפי המשפחה` after the family's claim;
     - the student search finds the student;
     - the student page's color buttons recolor a bubble.
  2. On `/tutor/payments`, "אישור התשלום" moves the row out of the waiting list.
  3. On `/tutor/calendar`:
     - a save with a bad hour shows the hours error and changes nothing;
     - a good save shows `ההגדרות נשמרו.`;
     - the page source has no saved address.
  4. A booking marked with a calendar error shows the alert. "לנסות שוב" with no service account shows the failed line.
  5. Stop the server.
- [ ] **Step 6: Commit** with the message "Tutor payments tab and calendar settings page".

### Task 13: A tutor cancels a lesson

Owner ruling 2026-12-19: only tutors cancel, at any time; families ask on WhatsApp. The spec's "cancelling the lesson cancels its charge" is built here.

**Files:**
- Create: `frontend/lib/server/booking/cancel.ts`
- Modify: `frontend/lib/server/pages/handlers.ts`, `frontend/lib/server/pages/default-deps.ts` (Task 8): add `cancelLesson` and a `calendarCancel` dependency
- Create: `frontend/app/tutor/bookings/[booking]/cancel/route.ts`
- Modify: the lesson rows on the dashboard and on a tutor's student page (Task 11)
- Test: `tests/unit/backend/booking/cancel.test.mjs`

**Interfaces:**
- Consumes: `Tutor` (plan 2); `bookings`, `charges` (plan 3b); `cancelLessonEvent(sa, calendarId, eventId, fetchImpl)` from `booking/calendar-write.ts`; `lesson_reports` (plan 4).
- Produces:

```ts
export type CancelResult = 'cancelled' | 'not-found' | 'forbidden' | 'already' | 'reported';
export async function cancelBooking(
  deps: { db: DatabaseSync; now: () => Date; calendarCancel: ((calendarId: string, eventId: string) => Promise<unknown>) | null },
  tutor: Tutor, bookingId: number,
): Promise<{ result: CancelResult; paidStays: boolean }>;
```

**Behavior:**
- Checks, in order: no such booking → `not-found`; not the booking's tutor and not the owner → `forbidden`; already `cancelled` → `already`; a filed report for it → `reported` (a taught lesson is not cancelled).
- One transaction: `bookings.status = 'cancelled'` guarded by `WHERE status = 'booked'`; its charge becomes `cancelled` unless it is `paid`. A paid charge stays paid and `paidStays` is true; any refund is by hand.
- After the transaction, when the booking has `calendar_id` and `calendar_event_id`, call `calendarCancel`. A failure is logged and does not undo the cancel.
- Nothing is emailed: the tutor tells the family on WhatsApp.
- The freed time is offered again, because `busyFor` counts only `booked` lessons. Check this; do not change it.
- Route: POST, `postGuard`, a tutor session. Answers 303 to the `back` form field when it is a `/tutor` path, else `/tutor`, with `?cancelled=1`, or `?cancelled=paid` when `paidStays`. Refusals answer 303 with `?error=<result>`.
- UI: a "ביטול השיעור" button on each future or today's lesson row opens an inline confirm, "לבטל את השיעור? החיוב שלו יבוטל.", with "כן, לבטל" and "לא". After a cancel, the page shows "השיעור בוטל." or "השיעור בוטל. התשלום עליו כבר התקבל, ואת ההחזר עושים ידנית." Copy follows VOICE.md.

- [ ] **Step 1: Write the failing tests** (`loopDb`, `addBooking`, a local `addCharge`):
  - `the lesson's tutor cancels it and its charge`: the result is `cancelled`, the booking is `cancelled`, the charge is `cancelled`, and `calendarCancel` was called once with the booking's calendar and event ids.
  - `another tutor cannot cancel; the owner can`: `other` gets `forbidden` and nothing changes; `owner` gets `cancelled`.
  - `a paid lesson keeps its payment`: the charge stays `paid` and `paidStays` is true.
  - `a cancelled or reported lesson is refused`: a second cancel gives `already`; a booking with a `lesson_reports` row gives `reported`.
  - `a calendar failure does not undo the cancel`: `calendarCancel` throws, the result is still `cancelled`, and the booking is `cancelled`.
  - `the freed time is offered again`: after a cancel, `availableSlots` contains the slot again.
  - In `tests/unit/backend/pages/handlers.test.mjs`: `cancel answers 303 back to the tutor page`, and a family session answers 403.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** `cancel.ts`, the handler and route, and the buttons.
- [ ] **Step 4: Run** the full test command. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: a tutor cancels a lesson and its charge".

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-timeout=20000 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs' && npm --prefix frontend run check`
Expected: every test passes, and the type check exits 0.

Run: `git grep -nE "from ['\"](\.\./)+src/lib/server|new Date\(\)|process\.env" -- frontend/lib/server/views frontend/lib/server/payments.ts frontend/lib/server/booking/calendar-admin.ts frontend/lib/server/pages/handlers.ts frontend/lib/tree`
Expected: no output. There is no old server code, and no clock or environment read outside `pages/default-deps.ts` and the pages.

Run: `git grep -nE "lessonWhen" -- 'frontend/app/student' 'frontend/app/tutor' 'frontend/app/practice'`
Expected: no output.

Run: `git grep -nE "\b(bg|border|text)-(yellow|red|green|zinc)-[0-9]{2,3}\b" -- frontend/app/tutor frontend/app/student frontend/app/practice frontend/components/tree`
Expected: no output.

## Left to plan 7

- Deleting the old pages: the parent dashboard `frontend/app/app/parent`, the rest of `frontend/app/app/**` and `(auth)/{enter,portal,login,onboarding}`. Also pointing the old links (`/booking`, `/app/student`, `/app/dashboard`) at `/book`, `/student` and `/tutor`.
- Per-tutor WhatsApp numbers (ruling R19), and moving tutor emails (the report reminder) to `DD/MM/YYYY`.
- The `PRODUCT.md` rewrite, which describes these pages.
