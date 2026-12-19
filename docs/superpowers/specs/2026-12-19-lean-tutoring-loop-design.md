# Lean tutoring loop: one tree per student, lessons in ChatGPT

Status: design, agreed with Lior in conversation on 2026-12-18/19. Calls
marked *(builder's call)* or *(Claude's call, not yet confirmed)* are not
Lior's decisions.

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
   - generates a worksheet draft into Nikol's review list;
   - ends with a "send on WhatsApp" button that opens her chat with the
     student/parent with a prefilled message and link.
5. **Practice.** The student plays the games (a passed game turns its skill
   green automatically). Once Nikol approves the worksheet, the student
   answers each question by uploading a photo of the written solution. Nikol
   marks each answer in her review list; marks recolor the tree.
6. The next lesson's prompt carries the updated tree. The loop closes.

## Goals

- The six steps above work end to end in production for Nikol and Lior.
- Every student has a tree from their first booking, visible to parent and
  student on one shared student page.
- Nikol's only site touches per lesson: copy the prompt (≈1 min), fill the
  report (≈2 min), approve the worksheet, mark answers.
- Stable enough to grow past two tutors without a second rewrite.

## Non-goals

- Generating lessons on the site. ChatGPT does it.
- Automatic WhatsApp sending (needs Meta's WhatsApp Business Platform:
  business verification, per-message fees, fixed templates). Later.
- A ChatGPT add-on (custom MCP connector). Nikol has ChatGPT **Plus**; OpenAI's
  pages disagree on whether Plus may add custom connectors. Later, if ever.
- Payment collection or tracking (until Lior registers an עוסק פטור).
- The marketing content system. It is shut down here and rebuilt later,
  separately, as a T3 Code automation on a server.
- Subjects other than mathematics in the tree.

## Anti-goals (failure even if it "works")

- Any new step for Nikol that she did not have before, beyond the ones listed
  in Goals.
- Sending families or Nikol to Google Sheets/Slides/Docs to do their job.
- A tree whose colors no one can explain: every color must trace to a dated
  event (a report mark, a game result, a worksheet mark, a manual override).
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

Agreed with Lior: **records in SQLite, files in Drive.** Records: accounts,
students, emails, tutors, bookings and slots, trees and their event history,
games and results, worksheets, answers and marks, payment notes. Files:
booking attachments, Notability PDFs, worksheet answer photos, and the nightly
database backup. Drive as the record store was rejected: no atomic writes
(double-booked slots, half-applied color changes) and too slow per page.
The tutor's UI is the webapp, not Google Sheets.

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
| Red | Struggling, or no time to check | Report, worksheet mark |
| Green | Proven | Passed game, worksheet mark, report, override |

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
  time, link to the report/game/worksheet). The current color is the newest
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
  color and where the color came from (lesson date, game score, worksheet,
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
- Files go to the student's Drive folder under the booking's date.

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
- Reuse the existing Drive-native game *types* (the player and its types are
  frontend code and stay). Content is generated by a model on the server
  *(builder's call which: the server already runs Codex CLI on the business
  account)* and validated by code (schema, and computed answer checks where
  the type allows). Invalid content is retried, then dropped with a tutor
  notice — never shown to a student.
- Published to the student page without approval (Lior's decision).
- A pass *(Claude's call: ≥80% correct on a full play)* turns that skill
  green, with the game result as the event's evidence.
- *(Claude's call)* Game content is stored in SQLite with the game; it is not
  a file for Nikol to edit. (Today's "Drive JSON as editable source" is
  dropped.)

## Worksheet (Nikol approves, Nikol marks)

- One worksheet per report, generated from the marked nodes; each question is
  tagged with the tree node(s) it tests.
- Lands in Nikol's review list on the tutor dashboard. She can read it, edit
  a question, delete a question, and approve. Only the approved version is
  shown to the student. Review lives in the webapp; the review Google Sheets
  are removed.
- The student sees a form: each question with a photo upload for the
  written solution (multiple photos per question allowed *(Claude's call)*).
  Photos go to the student's Drive folder.
- Submitted answers appear in the same review list. Nikol marks each answer
  (correct / partly / wrong *(Claude's call)*) with an optional comment.
  Correct → node green; wrong → red; partly → yellow *(Claude's call)*. The
  student sees the marks and comments.

## Student page

The one page for parent and student: the tree; past lessons with their
Notability PDFs and notes; games; the current worksheet; upcoming lessons;
book again; the PayBox button (below); add another email.

## Tutor pages

- Dashboard: today's and upcoming lessons with prep cards; lessons awaiting a
  report; the review list (worksheets to approve, answers to mark); students.
- A student's page for the tutor: the tree with manual override and history.
- Report form.
- Calendar setup (existing tutor setup), kept.

## Drive layout (simplified)

*(Claude's call)* Under the existing production teaching root:
`תלמידים/<first> <last>/` with date-prefixed files:
`YYYY-MM-DD שיעור.pdf`, `YYYY-MM-DD קבצים מהמשפחה/…`,
`YYYY-MM-DD דף עבודה – תשובות/…`, plus a separate `גיבוי/` folder for the
nightly database backup. No Sheets, Slides or Docs are created. Drive access
uses the existing business Google connection *(builder's call)*.

## Payment (PayBox, minimal)

- The student page shows a "pay with PayBox" button (the tutor's PayBox link)
  with the lesson's price, and an "I paid" tap that records a note the tutor
  sees.
- No ledger, balances, receipts or confirmation flow while payments are off.
  The data model keeps room for a ledger so it can be turned on after the
  עוסק פטור registration without a schema rewrite.

## Removed

Parent dashboard; slides and native lesson generation; the pre-lesson quiz
and quiz trees; review Google Sheets and the central Drive index/sync;
materials library pages; student AI assistant; student memory Docs;
metrics and marketing pages; receipts and the payments ledger UI; the
signed-link `/enter` portal flow (replaced by emailed sign-in links); the old
SvelteKit backend and all its timers except backup, health, reminders and
report prompt (rebuilt for the new backend).

**Marketing worker:** stop and disable its timer and service on the VPS and
delete `marketing/` code from the repo in this change. Its rebuild as a T3
Code automation is a separate later project.

## Data migration and cutover

- *(Claude's call)* A one-time import from the old database into the new
  schema: tutors and calendar settings, accounts/students and their emails,
  future bookings, and payment notes if any. Old plan statuses seed the new
  trees: `independent` → green, `with_help`/`guided`/`started` → yellow,
  `needs_review` → red, `not_checked` → grade rule. Past lesson history is not
  imported; the old database file is kept, read-only, as an archive.
- Cutover runs: backup → deploy → import → smoke test the six loop steps on a
  test student → open. Rollback: redeploy the previous image and restore the
  backup.
- Existing Drive files are left where they are; new files use the new layout.

## PRODUCT.md

Rewritten in the same change: the vision and north stars stay; the "80% of
lessons autogenerated" target, the lesson-autopilot pillar, the six-workflow
MVP and the parent-dashboard rules are replaced by this loop; the system
summary and data model describe the new backend.

## Left to the builder

Schema, module layout, job runner, model and prompt for game/worksheet
generation, the tree's on-screen layout and interaction (within the frontend's
design system), test strategy, how propagation is computed, exact Hebrew copy
(following `frontend/VOICE.md`).

## Open questions

None. A builder check on 2026-12-19 raised five; Lior answered the booking
fields and the tree-review gate, and the rest are settled above as Claude's
calls (grade bands, gray parts, sibling bookings, session-only links).
