# Lean tutoring loop: one tree per student, lessons in ChatGPT

Status: design approved by Lior on 2026-12-19, then grilled with him the
same day (Drive, dashboards, homework, payments; see "Grilling decisions").
Calls marked *(builder's call)* or *(Claude's call)* are not Lior's
decisions.

## Intent and the why

Nikol, the main tutor, already has a working flow that does not use the site:

1. A parent or student writes to her on WhatsApp, books a lesson, and sends
   name, grade, subject, photos of homework and free text.
2. She opens a ChatGPT Project named after the student (creates it if new),
   pastes the photos and a prompt: "make a lesson for X minutes" plus what she
   knows about the student. ChatGPT renders the lesson in the chat with rich,
   interactive visuals. She can keep asking it questions during prep or the
   lesson.
3. She copies the visuals into Notability and teaches there. The student
   writes the solutions. The handwritten Notability PDF is the lesson's
   artifact.

ChatGPT's in-chat visuals are better than anything the site's generated Google
Slides produce. The site, as built, asks families and the tutor to go to Drive,
Sheets and Slides — places they do not work. This design rebuilds the site
around Nikol's real flow, keeps her in WhatsApp, ChatGPT and Notability, and
adds the one thing her flow lacks: a durable, per-student map of what the
student knows (the tree), and practice that closes the loop after each lesson.

Lior's north star (unchanged from `PRODUCT.md`): Nikol's prep time. A feature
that adds a manual step for her is a net loss. Second: a parent (and the
student) sees evidence of progress without asking. The tree is that evidence.

Lior wants a **stable, robust MVP he can scale from** — not a throwaway.

## The loop

1. **Booking.** Nikol's WhatsApp Business greeting message sends new contacts
   the booking link; the link is also in her Instagram bio for returning
   families. The family books on the site: first name\*, last name\*, grade\*,
   subject\*, files, free text, lesson length (45/90/135) and a real slot from
   the tutor's calendar. The booking writes the event into the tutor's
   calendar. A first booking creates the student account, the student's tree
   and the student's Drive folder.
2. **Prep in ChatGPT.** The tutor dashboard shows a "Prepare in ChatGPT" card
   per upcoming booking: the ChatGPT Project name to use, a "copy prompt"
   button and the family's files. Nikol opens/creates the Project, pastes,
   attaches files. The lesson lives in that chat.
3. **Lesson.** Nikol teaches in Notability.
4. **Report.** After the lesson Nikol opens one form: upload the Notability
   PDF, tap the tree topics she covered and set each one's color, write a
   short note. Submitting:
   - stores the PDF in the student's Drive folder and shows it on the
     student page;
   - recolors the tree;
   - generates and publishes short games for the basic skills involved;
   - generates a homework draft into Nikol's review list;
   - ends with a "send on WhatsApp" button that opens her chat with the
     student/parent with a prefilled message and link.
5. **Practice.** The student plays the games (a passed game turns its skill
   green automatically). Once Nikol approves the homework, the student opens
   it as a page on the site and answers each question by taking a photo or
   uploading a PDF of the written solution. Nikol marks each answer in her
   review list; marks recolor the tree.
6. The next lesson's prompt carries the updated tree. The loop closes.

## Goals

- The six steps above work end to end in production for Nikol and Lior.
- Every student has a tree from their first booking, visible to parent and
  student on one shared student page.
- Nikol's only site touches per lesson: copy the prompt (≈1 min), fill the
  report (≈2 min), approve the homework, mark answers.
- Stable enough to grow past two tutors without a second rewrite.

## Non-goals

- Generating lessons on the site. ChatGPT does it.
- Automatic WhatsApp sending (needs Meta's WhatsApp Business Platform:
  business verification, per-message fees, fixed templates). Later.
- A ChatGPT add-on (custom MCP connector). Nikol has ChatGPT **Plus**; OpenAI's
  pages disagree on whether Plus may add custom connectors. Later, if ever.
- Automatic payment collection, and receipts (until Lior registers an
  עוסק פטור). Payments **are tracked** by hand (see "Payments").
- AI marking of homework, AI-ready marking records and generated answer
  keys. Lior, 2026-12-19: overengineering for now; AI checking will come
  later, "pareto style", without a verification layer.
- Reusing library items across students (on-demand games, homework
  marathons). The Drive library is **designed for it** (student-free,
  tagged, approved per version) but nothing reuses items in the MVP.
- The marketing content system. It is shut down here and rebuilt later,
  separately, as a T3 Code automation on a server.
- Subjects other than mathematics in the tree.

## Anti-goals (failure even if it "works")

- Any new step for Nikol that she did not have before, beyond the ones listed
  in Goals.
- Sending families or Nikol to Google Sheets/Slides/Docs to do their job.
- Personal details of a student inside the shared library.
- A tree whose colors no one can explain: every color must trace to a dated
  event (a report mark, a game result, a homework mark, a manual override).
- Losing booking or tree data during the cutover.
- Student or payment PII in the repository (the repo is public).

## Constraints

- `PRODUCT.md` is binding and must be rewritten in the same change to match
  this design (see "PRODUCT.md").
- Every merge to `main` deploys to production. The rewrite lives on its own
  branch and lands as one cutover (see "Cutover").
- The frontend (Next.js, `frontend/`) is kept: its visual design, components,
  copy voice (`frontend/VOICE.md`, `frontend/DESIGN.md`), RTL Hebrew. Pages are
  reworked or deleted as listed below; new pages follow the same design.
- Hebrew UI; children read the student page.
- One VPS, Docker, Caddy, as today.

## Approaches considered

### How the ChatGPT chat gets the student's context

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Copy-prompt card on the tutor dashboard, template filled from booking + tree | ≈1 minute of manual paste per lesson; nothing on OpenAI's side can break |
| B | ChatGPT add-on (custom MCP connector) that fetches booking, files and tree | No paste, could write notes back; Plus eligibility unclear, needs its own OAuth and security surface |
| C | Generate lessons through OpenAI's API | Rejected: the API does not produce ChatGPT's in-chat interactive visuals, which are the reason for the change |

Lior picked A. The prompt template lives in one place on the server so B can
be added on top later.

### Backend

The old backend (SvelteKit server routes and `src/lib/server/**`, reached by
the Next.js frontend through `backendFetch`) is replaced. Lior authorized
discarding it entirely. *(Claude's call)* the new backend is built **inside
the Next.js app** (route handlers / server actions, server-only modules), one
container. This also completes the Svelte removal: its parts already on `main` (#348)
stay, its remaining local parts and the other open PRs against the old
backend are closed, not merged. Rejected: pruning the old backend in place (keeps the complexity the
rewrite exists to remove); a separate API service (two deployables for no
gain at this size).

### Where data lives

Agreed with Lior: **records in SQLite, files and content in Drive.**
Records: accounts, students, emails, tutors, bookings and slots, trees and
their event history, library items and their approved versions, assignments,
game results, homework answers and marks, charges. Drive: booking
attachments, Notability PDFs, homework answer files, the homework and game
JSON library, and the nightly database backup. Drive as the record store was
rejected: no atomic writes (double-booked slots, half-applied color changes)
and too slow per page. The tutor's UI is the webapp, not Google Sheets. The
Drive schema is defined in "Drive".

## The tree

### Master tree

- One tree for all of school mathematics, grades א–יב. A repo config file
  (like today's `templates/plans/*.json`), validated in CI. Not PII.
- Two kinds of links in one tree (Lior's choice, "both"):
  - **Parts**: a *topic* (one bubble on screen) holds its *skills* (listed
    in the bubble's sheet). A mark on a topic applies to its skills.
  - **Needs** (prerequisites) between topics: "X builds on Y", may cross
    grades and strands. Drives the drawn tree, green propagation and
    "worth checking" hints.
- **The needs links must form a DAG** (no topic may, through any chain,
  build on itself). CI fails the master tree on a cycle (Lior, 2026-12-19).
- Every topic belongs to one **strand** (e.g. מספרים ואלגברה, פונקציות,
  גאומטריה, הסתברות וסטטיסטיקה) and has an **emoji**, approved with the tree.
- Every topic and skill has: stable key, Hebrew title, grade, and for grades י–יב the
  exam levels it belongs to (3/4/5 יח"ל). *(Claude's call)* A node shared by
  several levels may sit in a different grade per level, so grade is stored
  per level for י–יב nodes. Grades א–ו stay in today's two-grade bands
  (א–ב, ג–ד, ה–ו): for a student in such a band, the whole band counts as
  their grade. Splitting the bands is later curriculum work. *(Claude's call)* a flag
  `basic` marking skills shallow enough for an auto-generated game.
- *(Claude's call)* Built by merging the nine existing grade templates
  (≈330 skills, none tutor-reviewed) and adding missing `needs` links, then
  read once end to end and signed off by Lior or Nikol. No student tree is
  created from an unsigned master. **The launch waits for this sign-off**
  (Lior, 2026-12-19): merging and reviewing the master tree is the first
  milestone, ahead of the cutover.
- *(Claude's call)* Versioned. A student tree records the master version it
  came from; adding nodes to the master later adds them to existing student
  trees (colored by the grade rule); removing or re-keying a node needs an
  explicit migration.

### A student's tree

Created at the student's first booking, from the master and the student's
grade (and level, grades י–יב):

| Color | Meaning | Set by |
|---|---|---|
| Gray | Above the student's grade (or outside their exam level) — not expected yet | Grade rule |
| White | At or below the grade — assumed known until we find out | Grade rule (Lior confirmed white = "assumed known") |
| Yellow | Taught, not yet checked | Report |
| Red | Struggling, or no time to check | Report, homework mark |
| Green | Proven | Passed game, homework mark, report, override |

*(Claude's call)* Topics in the student's own grade start white.

Rules:
- *(Claude's call)* A topic's color is a summary of its skills: red if any
  skill is red, else yellow if any is yellow, else green if every non-gray
  skill is green, else white; gray if all its skills are gray.
- A mark on a node applies to all its parts (descendants), **except parts
  that are gray for this student** — they stay gray. *(Claude's call: one
  tap must never recolor skills from years ahead.)*
- **Green** also spreads down the `needs` links: if you can do X, the things X
  builds on turn green — but only nodes that are white, yellow or gray; it
  never overwrites a red. *(Claude's call)*
- **Red and yellow do not spread** along `needs`. *(Claude's call)* Red puts a
  "worth checking" hint on the nodes the red node builds on (shown on the
  tree and fed into the next prompt).
- The tutor can override any node's color by hand.
- Append-only history: every change is an event (node, color, source, actor,
  time, link to the report/game/homework). The current color is the newest
  event per node, with descendant/needs propagation computed from events,
  not stored as separate truth. *(builder's call how to materialize.)*
- When a grade changes (new school year), gray/white are recomputed; colors
  set by evidence are kept.

### Who sees it

The tree is the centerpiece of the shared student page. Parent and student see
the same tree. Each tutor sees the same tree for every student they teach
(Lior, 2026-12-19), with color buttons added; the report form reuses it.

### The tree on screen

Agreed with Lior on 2026-12-19 after three rounds of mockups (a grade path, a
strands-by-grades grid, a free graph, then this):

- **Emoji bubbles**, one per topic, filled with the topic's color; the name
  and grade under it.
- **A strict tree per strand**, shown as tabs (one tab per strand). Every
  bubble hangs from exactly one parent line, so lines never cross. Advanced
  topics at the top, what they build on below, basics at the bottom.
- **Copies.** A topic needed in more than one place is drawn once per place.
  Copies are the same topic: one color, one history, the same games.
  - The **main copy** is the one in the topic's own strand, and only it is
    unfolded (shows what it builds on).
  - Every other copy is **folded**, drawn with a dashed ring and a 🔗 badge;
    tapping the badge jumps to the main copy. Folding keeps the tree from
    repeating "addition" under almost every bubble.
  - Tapping any copy highlights all copies at once.
  - *(builder's call)* the deterministic unfolding: per strand, start at the
    strand's topics that nothing in the strand builds on, walk down the needs
    links, and mark a topic's first visit inside its own strand as main;
    cross-strand needs always appear as folded copies.
- **Tapping a bubble** opens a sheet: the topic's skills, each with its
  color and where the color came from (lesson date, game score, homework,
  tutor), plus a note when the topic appears in several places. For the
  tutor, the sheet adds color buttons per topic and per skill.
- The view opens on the student's own grade. Pan and zoom for the rest.
- Mockups (not part of the repo): the v3 "strict tree with linked copies"
  screen shown in the conversation.

## Booking

- Fields (Lior, 2026-12-19): first name\*, last name\*, grade\*, subject\*,
  files, free text, lesson length (from `PLANS`: 45/90/135 with name and
  price), a real slot, contact email\*, **phone\*** (the "send on WhatsApp"
  button needs it), **online or in person\*** (calendar event carries the
  tutor's Meet room or the office address, as today), and an optional
  **student's email** (so a child can sign in on their own phone from day
  one). Dropped from today's form: "who is booking" (parent or self — every
  account is the same student account) and "how did you hear". *(Claude's call)* for grades י–יב an exam-level
  question (3/4/5 יח"ל, or "not sure"); "not sure" treats all levels as in
  scope.
- *(Claude's call)* Since the site is maths-only, "subject" is the topic the
  family wants help with: a choice from the master tree's top-level topics
  for that grade plus "other" (free text). It pre-selects nodes in the prompt
  and the report.
- Slots come from the tutor's calendar as today (weekly template or
  `זמין להוראה` events, busy times from iCal), and the booked event is written
  to the tutor's calendar. Returning families keep their tutor. Lior asked to
  keep this calendar behavior because it already works.
- Signed-in returning families get the form prefilled.
- Files go to the lesson's folder in the student's Drive folder (see "Drive").

## Accounts and sign-in

- **One account per student.** Up to two emails (typically parent and
  student) lead to the same student account and the same page. No parent
  dashboard, no separate parent view (Lior's decision).
- *(Claude's call)* One email may belong to several student accounts
  (siblings); signing in with it shows a picker.
- *(Claude's call)* A signed-out booking with an email already on an account
  is held until confirmed from that email, as today
  (`pending-bookings.ts`); the confirmation asks "which student" (existing
  ones, or a new student). A booking never merges or splits a student on a
  name guess.
- *(Claude's call, consistent with Lior's 2026-11-16 rule)* Links the site
  sends (booking email, the WhatsApp message) sign the holder in for that
  browser session only, never persistently.
- *(Claude's call)* Sign-in: Google, or a one-time sign-in link emailed to an
  email on the account (so a parent without Google can get in). Tutor sign-in
  stays Google with the tutor email allow-list.
- *(Claude's call)* The second email is added from the student page
  ("add another email") or by the tutor.

## Prep card and prompt template

- One card per upcoming booking on the tutor dashboard: Project name
  (`<first> <last>`), "copy prompt", the booking's files (download all).
- The prompt template is a server-side file with placeholders: student name,
  grade, level, lesson minutes, subject/topic, the family's free text, the
  tree's red and yellow nodes, "worth checking" hints, the last report's note,
  and the output Nikol wants (lesson with visuals, tutor notes). The exact
  wording is agreed with Nikol and iterated without code changes beyond the
  file. *(The first version is the builder's draft, to be refined with Nikol.)*
- Nothing comes back from ChatGPT into the site in this MVP.

## After the lesson: report

- One form per booking: Notability PDF upload (required *(Claude's call)*),
  the student's tree with tap-to-mark (yellow/red/green) on covered nodes,
  a short note.
- Submitting is one transaction for records; the Drive upload and the
  generation jobs are durable background jobs with retries (they must not
  lose the report if Drive or the model is down).
- The "send on WhatsApp" button opens `wa.me` to the booking's phone/contact
  with a prefilled Hebrew message and a link to the student page.
  The booking form collects the phone for this.
- The existing "report prompt" reminder nudges the tutor to file it.

## Games (automatic)

- Built from the report's marked nodes: the `basic` skills under or needed by
  nodes marked yellow or red. *(Claude's call: up to 3 games per report.)*
- Reuse the existing game *kinds* (the player and its kinds are frontend code
  and stay). Content is generated by a model on the server *(builder's call
  which: the server already runs Codex CLI on the business account)* and
  validated by code (the "game" format below, the kind's own schema, and
  computed answer checks where the kind allows). Invalid content is retried,
  then dropped with a tutor notice — never shown to a student.
- Each game is a **library item** in Drive (`library/games/game-NNNNNN/`),
  stored as versioned JSON (see "Drive"). The database keeps a copy of each
  version keyed by its fingerprint, so a game loads fast and still plays when
  Drive is slow (Lior, 2026-12-19).
- Published to the student page without approval (Lior's decision); the
  system records itself as the approver of the version.
- A pass *(Claude's call: ≥80% correct on a full play)* turns that skill
  green, with the game result as the event's evidence.

## Homework (Nikol approves, Nikol marks)

- One homework per report, generated from the marked nodes; each question is
  tagged with the tree skills it tests.
- Each homework is a **library item** in Drive (`library/homework/hw-NNNNNN/`)
  holding versioned, student-free JSON (see "Drive"). An optional tutor-only
  answer key may sit beside it; it is not generated in the MVP (Lior,
  2026-12-19).
- Lands in Nikol's review list on the tutor dashboard. She can read it, edit
  a question, delete a question, and approve. **Every save writes a new
  version file**; the database records which version she approved and its
  fingerprint, and the student always sees exactly that version. Approval is
  **per version, not per student**: an approved version may later be assigned
  to any student without a second approval; an edit makes a new version that
  needs its own approval (Lior, 2026-12-19).
- **The homework is a page on the site** (Lior, 2026-12-19): each question is
  shown with an answer area where the student takes a photo or uploads a PDF
  of the written solution. *(Claude's call)* Up to 5 files per question;
  JPEG, PNG, HEIC (converted to JPEG on the server) or PDF; up to 15 MB each.
  The student can replace files until they submit. Answer files go to the
  student's folder in Drive.
- Submitted answers appear in the same review list. Nikol marks each answer
  (correct / partly / wrong *(Claude's call)*) with an optional comment.
  Correct → skill green; wrong → red; partly → yellow *(Claude's call)*. The
  student sees the marks and comments.

## Student page

One page for parent and student, four tabs (Lior, 2026-12-19):

| Tab | Holds |
|---|---|
| **המפה** (home) | The tree |
| **תרגול** | The games, and the current homework page |
| **שיעורים** | Next lesson, book again, past lessons with their Notability PDFs and notes |
| **תשלומים** | Each lesson's charge and status, the PayBox button, "שילמתי" |

- The **תשלומים** tab appears only when signed in with the account's payer
  email (the booking's contact email: the parent, or an adult student who
  pays for themselves). A child signed in with their own email sees three
  tabs and never receives payment data.
- The WhatsApp-to-tutor button stays at the top. "Add another email" lives in
  the account menu.
- Removed from today's student page: the AI chat, the homework Docs list, the
  progress page (the tree replaces it), the connect-Google prompt.
- Files (PDFs, answer photos) are fetched by the server from Drive for a
  signed-in, authorized user. Families never get Drive access.

## Tutor pages

- **Dashboard**, exactly four sections (Lior, 2026-12-19):
  1. Today and upcoming lessons, each with its "Prepare in ChatGPT" card.
  2. Reports waiting.
  3. The review list: homework to approve, answers to mark.
  4. Students, with search; each opens that student's tree.
  A calendar alert shows only while a calendar write has failed.
- **Payments tab** (Lior, 2026-12-19): charges waiting for confirmation (the
  family tapped "שילמתי"), unpaid charges, and each student's balance; the
  tutor taps **confirm** or **not received**. Each lesson row on the
  dashboard and the student's tree page shows a small "שולם לפי המשפחה" label
  while a claim waits.
- **A student's page for the tutor:** the tree with color buttons, manual
  override and history.
- **Report form.**
- **Calendar settings**, on their own page (today's tutor setup: hours,
  iCal feed, lesson calendar, `זמין להוראה` mode).
- Removed from today's dashboard: deliveries to handle, homework awaiting
  review (replaced by the review list), payment tracking and owner finance
  (replaced by the payments tab), Drive sync status, lesson preparations,
  add a student by hand (every student comes through booking), profile
  import.

## Drive

Decided with Lior on 2026-12-19. Everything new uses **one Google login**:
Lior's **personal** Google account (5 TB of storage), scope `drive.file`, so
the app sees only files it created. *(Claude's call)* Lior connects it once
from an owner-only control on the calendar settings page; the token is stored
encrypted on the server as today. The separate `mea.beclick` Drive login (used
for backups today) is removed. The service account stays for Calendar only.

### Layout

All names in English. The app creates the root folder in Lior's Drive:

```
MeaBeclick/
├─ library/                         shared across students; no personal data
│  ├─ homework/
│  │  └─ hw-000123/
│  │     ├─ homework.v1.json        one new file per saved version
│  │     ├─ homework.v2.json
│  │     ├─ solutions.v2.json       optional, tutor-only answer key
│  │     └─ figures/q3.png          images questions refer to
│  └─ games/
│     └─ game-000456/
│        └─ game.v1.json
├─ students/
│  └─ Dana Cohen (s42)/             "<first> <last> (s<student id>)"
│     ├─ lessons/
│     │  └─ 2026-12-18 b123/        "<lesson date> b<booking id>"
│     │     ├─ lesson-notes.pdf     the Notability PDF
│     │     └─ family-files/        booking attachments, original names
│     └─ homework-answers/
│        └─ hw-000123/              q<question>-<n>.<ext>: q1-1.jpg, q1-2.pdf
├─ inbox/
│  └─ booking-files/                attachments of bookings not yet confirmed
└─ backups/                         nightly database copy, kept 14 days
```

Rules:
- IDs come from the database: `hw-`/`game-` plus a six-digit zero-padded
  number; students `s<id>`, bookings `b<id>`. The human part of a name may
  change (the app renames the folder when a student's name changes); the ID
  part never does.
- Library files never contain a student's name, school, booking or any other
  personal detail. Who an item was made for lives only in the database. The
  generation prompt forbids personal details, and before saving, the app
  rejects a file in which the student's first or last name appears.
- Version files are **immutable**: a change is always a new `vN` file.
- Booking attachments wait in `inbox/booking-files/` until the booking is
  confirmed, then move to the lesson folder; unclaimed files are deleted
  when the hold expires (as today).
- Backups: the existing daily job (`backup-db.sh`) now uploads only the
  database copy, to `backups/`, keeping 14 days. A failed upload still never
  fails the local backup.
- **Sharing:** nothing is ever shared with families. *(Claude's call)* The
  app shares the root folder with each tutor's Google account as **viewer**;
  all edits go through the site (Lior, 2026-12-19). No file is ever
  link-shared.
- **No Google Sheets, Docs or Slides are created.** No sync timer.

### File formats

Every JSON file carries `format` and `formatVersion`, so later readers can
migrate it. Math in text uses the notation the frontend's math renderer
already parses *(builder's call to pin down)*.

`homework.vN.json`:

```json
{
  "format": "meabeclick.homework", "formatVersion": 1,
  "id": "hw-000123", "version": 2, "language": "he",
  "masterTreeVersion": 3,
  "tags": { "topics": ["quad-eq"], "skills": ["quad-eq.formula"],
            "grade": 10, "levels": [4], "difficulty": 2 },
  "title": "…",
  "questions": [
    { "id": "q1", "prompt": "…", "figure": "figures/q1.png",
      "skills": ["quad-eq.formula"] }
  ]
}
```

`solutions.vN.json` (optional, tutor-only; never sent to a student):
`{ "format": "meabeclick.homework-solutions", "formatVersion": 1, "homeworkId",
"homeworkVersion", "solutions": [{ "questionId", "solution" }] }`.

`game.vN.json`: `{ "format": "meabeclick.game", "formatVersion": 1, "id",
"version", "language", "masterTreeVersion", "tags" (as above), "kind": <an
existing game kind>, "content": <validated by that kind's schema> }`.

Tags (`topics`, `skills`, `grade`, `levels` for grades 10–12, `difficulty`
1–3, and for games `kind`) are what later reuse searches; no re-tagging
needed.

### What the database records about Drive

So nothing slips, every Drive file the app writes has a row, and the app
reads files only through these rows (*builder's call* on exact table names):

- **Drive file:** Drive file ID, path in the layout, kind (lesson notes,
  family file, answer file, homework version, solutions version, game
  version, figure, backup), MIME type, size, SHA-256 fingerprint, owning
  student (empty for library files), created time.
- **Library item:** `hw-`/`game-` ID, kind, made for (student, booking,
  report), created time.
- **Library version:** item, version number, file, fingerprint, approved by
  (a tutor, or the system for games) and when; for homework, the optional
  solutions file.
- **Assignment:** which student got which item version, when, from which
  report; status (open, submitted, marked).
- **Answer:** assignment, question ID, answer files, submitted time.
- **Mark:** assignment, question ID, correct/partly/wrong, comment, tutor,
  time. Each mark writes a tree event.
- **Game result:** assignment, score, time; a pass writes a tree event.
- **Game copy:** the content of each game version, keyed by fingerprint.

**Integrity:** before showing any version file, the app checks its
fingerprint against the database. A mismatch (someone edited or deleted it
in Drive) means the file is not shown, and the tutor gets a notice.

### Old Drive content

The app never reads or writes the old `הוראה` tree again: lessons for
review, the lesson library and archive, `02 תלמידים ומעקב` with its student
folders and profile Docs, the register Sheet, the guide Doc, learning memory
Docs, Slides decks and homework Docs, old game JSON, and the `90 גיבוי האתר`
mirror. Lior moves the whole `הוראה` folder by hand into one folder named
`Archive - before new site`. Nothing is deleted. The old backups in
`mea.beclick`'s `mea-beclick-backups` folder are left to expire.

## Payments

Tracked from the MVP (Lior, 2026-12-19); no receipts until the עוסק פטור
registration.

- Each booked lesson creates a **charge** at its plan's price (`PLANS`: 120,
  215 or 300 ₪). Cancelling the lesson cancels its charge.
- The family pays with PayBox (the tutor's PayBox link on the **תשלומים**
  tab), then taps **"שילמתי"**; the charge shows "waiting for confirmation".
- The tutor's payments tab lists waiting confirmations, unpaid charges and
  each student's balance; the tutor taps **confirm** or **not received**.
- Amounts in agorot (integers), as today.

## Removed

Parent dashboard; slides and native lesson generation; the pre-lesson quiz
and quiz trees; review Google Sheets, the central Drive index and its
5-minute sync timer, student profile Docs, the guide Doc, automated review
comments on Drive files, the `90 גיבוי האתר` mirror; Drive sharing of
homework to families; the personal-account "learning connection" page
(replaced by the owner's one-time Drive connection); the `mea.beclick` Drive
backup login; materials library pages, the all-games page and the
native-review pages; student AI assistant; student memory Docs; metrics and
marketing pages; receipts; owner finance; the signed-link `/enter` portal
flow (replaced by emailed sign-in links); the old SvelteKit backend and all
its timers except backup, health, reminders and report prompt (rebuilt for
the new backend).

**Marketing worker:** stop and disable its timer and service on the VPS and
delete `marketing/` code from the repo in this change. Its rebuild as a T3
Code automation is a separate later project.

## Data migration and cutover

- *(Claude's call)* A one-time import from the old database into the new
  schema: tutors and calendar settings, accounts/students and their emails
  (the booking contact email becomes the payer email), future bookings and
  their charges, and existing payment records' open balances. Old plan
  statuses seed the new trees: `independent` → green,
  `with_help`/`guided`/`started` → yellow, `needs_review` → red,
  `not_checked` → grade rule. Past lesson history, old games and old
  homework are not imported; the old database file is kept, read-only, as an
  archive.
- Before the cutover: the master tree is signed off, Lior connects his Drive,
  and the app creates the `MeaBeclick/` root.
- Cutover runs: backup → deploy → import → smoke test the six loop steps on a
  test student → open. Rollback: redeploy the previous image and restore the
  backup.
- Old Drive content is archived by hand (see "Old Drive content").

## PRODUCT.md

Rewritten in the same change: the vision and north stars stay; the "80% of
lessons autogenerated" target, the lesson-autopilot pillar, the six-workflow
MVP, the parent-dashboard rules, "Drive is the source of truth", Docs-based
homework and Sheets-based review are replaced by this loop; the system
summary and data model describe the new backend.

## Left to the builder

Exact table and column names (within "What the database records about
Drive"), module layout, job runner, model and prompt for game and homework
generation, the tree's on-screen layout and interaction (within the
frontend's design system), test strategy, how propagation is computed, exact
Hebrew copy (following `frontend/VOICE.md`).

## Grilling decisions (2026-12-19)

| Question | Lior's answer |
|---|---|
| Which account stores Drive content? | One login; Lior's personal Drive (5 TB) |
| Old Drive content? | Untouched by the app; moved by hand into `Archive - before new site`; all new names in English; schema defined fully |
| Homework form? | A page on the site: question + photo or PDF upload; questions stored as JSON in Drive |
| Sheets, Docs, sync timer? | All removed |
| Backups? | Kept daily, 14 days; moved to the personal Drive's `backups/` (one login) |
| Tutor dashboard? | Four sections; calendar settings on their own page |
| "I paid"? | A dedicated payments tab |
| Student page? | Four tabs: המפה, תרגול, שיעורים, תשלומים |
| Nikol's Drive access? | View only; edits through the site |
| Homework versions? | One immutable file per save; approved version + fingerprint in the database |
| Games storage? | Versioned JSON in Drive, cached in the database by fingerprint |
| Payments? | Tracked: charge per lesson, "שילמתי", tutor confirms; no receipts |
| Child sees payments? | No; payer email only |
| Library? | Shared `library/` folder, student-free, tagged, approved per version — ready for reuse later |
| AI marking records, generated answer keys? | Not now (overengineering); AI checking later, pareto style |

## Open questions

None.
