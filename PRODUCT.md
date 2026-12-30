# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Vision — through Bagrut, June 2027

**Phase A (now → 2027-03-31): a lifestyle business.** Two tutors, full
calendars, and the software does the prep. This is not a growth phase — it
is the point where the product earns its keep by giving Nikol her time
back.

**Phase B trigger, not a date.** Phase B — the brand growing beyond two
tutors — starts only when all three are true at once: both calendars are
full, prep time is at 10 minutes or less per lesson, and families are
waiting for a slot. Until all three hold, this document says nothing
further about phase B; anything more would be a guess.

**North stars, ranked:**
1. Nikol's prep time. A feature that adds a manual step for her is a net
   loss, even if the feature itself is good.
2. A parent sees evidence of progress without having to ask for it.

**Targets for 2027-03-31:**

| Target | Measured by |
|---|---|
| 10 active students | students with a non-cancelled lesson that ended in the last 30 days (`bookings`; a past lesson kept only for its charge does not count) |
| Prep time from 60 to 10 min per lesson | a monthly check-in with Nikol (no timer, no manual logging) |
| ₪10k a month, about ₪1,000 per family | `paid` charges (`charges`); the mechanism is steering families to כפול (90 min a week) |

**Gate:** the launch waited for the master tree's sign-off (`bdf2cb3a`,
reviewed by Lior on 2026-12-19). Any later change to the master tree needs a
new sign-off before it ships.

**Decision authority:** Lior owns the business and settles every decision —
teaching, design, and marketing included. Nothing here is parked as
"pending Nikol."

## Pillars

Priority order below is the order work gets picked up in; the reliability
floor sits underneath all five and is never traded against them.

### The loop

Nikol keeps her own flow — WhatsApp, a T3 Code thread per student,
Notability — and the site adds what that flow lacks: a durable map of what
each student knows (the tree), and practice that closes the loop after each
lesson (Lior, 2026-12-19). See
`docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`.

1. **Booking.** Nikol's WhatsApp Business greeting sends new contacts the
   booking link; the link is also in her Instagram bio for returning families.
   The family books on the site: first name, last name, grade, an optional
   student email, what to go over (required), files, lesson length (45/90/135)
   and a real slot from the tutor's calendar. The booking writes the event into the tutor's calendar. A first
   booking creates the student account, the student's tree and the student's
   Drive folder.
2. **Prep in T3 Code.** A booking makes the lesson appear by itself in the
   student's own T3 Code thread, written by an agent that remembers the student;
   a report updates what it remembers. Nikol reads it, asks there and copies the
   visuals. The dashboard card for each upcoming booking says whether the lesson
   is ready and holds the family's files; if the preparation failed, one button
   tries again. There is no prompt to copy into ChatGPT (Lior, 2026-12-30).
3. **Lesson.** Nikol teaches in Notability.
4. **Report.** After the lesson Nikol opens one form: upload the Notability
   PDF, tap the tree topics she covered and set each one's color, write a
   short note. Submitting stores the PDF in the student's Drive folder and
   shows it on the student page; recolors the tree; generates and publishes
   short games for the basic skills involved and one set of flashcards about the
   lesson; generates a homework draft into
   Nikol's review list; and ends with a "send on WhatsApp" button that opens
   her chat with the student or parent with a prefilled message and link.
5. **Practice.** The student plays the games (a passed game turns its skill
   green automatically) and goes over the flashcards. Once Nikol approves the homework, every email on the
   account gets a link to the student page (Lior, 2026-12-30); the student opens
   the homework as a page on the site and answers each question by taking a photo or
   uploading a PDF of the written solution. Nikol marks each answer in her
   review list; marks recolor the tree.
6. The next lesson is prepared from the updated tree. The loop closes.

Done for phase A: the six steps work end to end in production for Nikol and
Lior, and Nikol's only site touches per lesson are filling the report (about two minutes), approving the homework and marking
answers.

Todoist: label `pillar-autopilot`

### The tree on the student page

Every student has a tree from their first booking: one tree for all of school
mathematics, colored for that student. Gray is above their grade or outside
their exam level; white is at or below it and assumed known; yellow is taught
and not yet checked; red is struggling; green is proven. Every color traces to
a dated event — a report mark, a game result, a homework mark or a tutor's
override. On a phone it is a list that opens one level at a time; on wider
screens it is the drawn tree (Lior, 2026-12-31). The tree is the home tab (המפה) of the one student page that parent
and student share.

Done for phase A: a parent or student opens the student page and sees what
was taught, what is proven and what needs work, without having to message the
tutor to ask.

Todoist: label `pillar-progress`

### Word of mouth

Done for phase A: new families arrive through families who recommend the
tutors, and through the booking link that Nikol's WhatsApp Business greeting
and Instagram bio send. The booking form no longer asks "how did you hear"
(Lior, 2026-12-19), so the site does not measure the source.

Todoist: label `pillar-wom`

### Ninety minutes by default

Done for phase A: booking recommends כפול (90 minutes) as the default
plan, and families average about 90 minutes a week — more lesson time per
family without adding a booking step.

Todoist: label `pillar-90min`

### Ready for a third tutor

Done for phase A: no tutor name is hardcoded anywhere in the codebase — a
third tutor could be added as data (a row in `tutors`), not a code change.
This is the precondition for phase B, not phase B itself.

Todoist: label `pillar-tutor3`

### Floor: reliability

Not a pillar to advance — a floor the other five stand on. Done means:
backups actually restore (not just run), the nightly backup reaches Drive,
deploys pin a specific commit rather than a moving tag, the morning health
check emails the owner about a stale backup or failed work, report uploads
and generation run as durable jobs that survive a restart, and a calendar or
mail failure reaches the tutor instead of failing silently.

Todoist: label `@Infra`

## Non-goals (this horizon)

- Generating lessons on the site. The lesson agent does it, in T3 Code.
- Automatic WhatsApp sending (it needs Meta's WhatsApp Business Platform:
  business verification, per-message fees, fixed templates). Later.
- A ChatGPT add-on (a custom MCP connector). Later, if ever.
- Automatic payment collection, and receipts, until Lior registers an
  עוסק פטור. Payments are tracked by hand (see "Binding decisions").
- AI marking of homework, AI-ready marking records and generated answer keys
  (Lior, 2026-12-19: overengineering for now; AI checking comes later,
  "pareto style").
- Reusing library items across students (on-demand games, homework
  marathons). The Drive library is designed for it — student-free, tagged,
  approved per version — but nothing reuses items yet.
- The marketing content system. It is shut down; a rebuild as a T3 Code
  automation on a server is a separate, later project.
- Subjects other than mathematics in the tree.
- A marketplace.
- A native app or PWA.
- Selling the platform to other tutors.

## Binding decisions

- **Pricing:** יחיד ₪120 / כפול ₪215 / משולש ₪300. Single source of truth
  in code: `frontend/lib/shared/plans.ts` — the booking form, the
  confirmation email, the success summary and each lesson's charge all read
  it. Change it there, not on individual pages.
- **Records in SQLite, files in Drive (Lior, 2026-12-19).** The database
  (`DATA_DIR/meabeclick.db`) holds every record. Drive holds files: lesson
  PDFs, booking attachments, homework answers, library item versions and
  backups. The app reads a Drive file only through its row in the database,
  and checks its fingerprint before showing it.
- **One owner Google login for Drive, scope `drive.file` (Lior,
  2026-12-19).** Lior's personal Google account stores everything new; the
  app sees only files it created. Lior connects it once from an owner-only
  control; the token is stored encrypted on the server. The service account
  stays for Calendar only.
- **The Drive layout and its rules (Lior, 2026-12-19).** One root,
  `MeaBeclick/`, with `library/` (homework and games, no personal data),
  `students/` (one folder per student, one per lesson), `inbox/` (attachments
  of bookings not yet confirmed) and `backups/` (14 days). All names are in
  English. Folder names carry database ids (`s<id>`, `b<id>`, `hw-`/`game-`
  plus six digits), which never change. Version files are immutable: a change
  is a new `vN` file. Library files never hold a student's name or any other
  personal detail.
- **The root is shared as viewer with every active tutor (owner ruling,
  2026-12-19).** They are the only tutors today; revisit when that changes.
  All edits go through the site. Nothing is shared with families, and no file
  is link-shared.
- **No Google Sheets, Docs or Slides, and no sync timer (Lior, 2026-12-19).**
  The old `הוראה` Drive tree is archived by hand and never read again.
- **One account per student (Lior, 2026-12-19).** Up to two emails —
  typically a parent's and the student's — lead to the same student page. One
  email is the payer email (the booking's contact email). One email may
  belong to several students (siblings) and then shows a picker. There is no
  parent dashboard and no separate parent view.
- **Sign-in is Google or an emailed sign-in link (2026-12-19).** A link the
  site sends (a booking email, a sign-in email, the WhatsApp message) signs
  the holder in for that browser session only, never persistently, since it
  may be opened on a stranger's computer (Lior's rule, 2026-11-16). Tutors
  sign in with Google, against the tutor email allow-list.
- **No PIN, no family password.** Nothing the family must remember. This was
  a deliberate decision, not a temporary compromise.
- **Payments are tracked per lesson, by hand (Lior, 2026-12-19).** Each
  booked lesson creates a charge at its plan's price; cancelling the lesson
  cancels its charge unless it is paid. The family pays with PayBox,
  Bit or cash, then taps "שילמתי" and says which; the tutor taps confirm or
  not received. The payer sees the date and method of each paid lesson, and
  the tutor sees all payments received, by student and by month (Lior,
  2026-12-31). Amounts are integer agorot. Only the payer email sees the תשלומים tab; a child signed in
  with their own email never receives payment data. No receipts until Lior
  registers an עוסק פטור.
- **Each tutor changes only their own schedule (Lior, 2026-12-22):** calendar
  settings, cancelling and calendar retries, the owner too.
- **Only tutors cancel lessons (Lior, 2026-12-19).** At any time; families
  ask on WhatsApp. A lesson with a report is not cancelled.
- **Codex generates games, flashcards and homework, and only those (2026-12-19;
  flashcards 2026-12-30).** The
  server runs the Codex CLI; authorization is a local file
  (`$CODEX_HOME/auth.json`, written by `codex login`), not a cloud API key.
  Generated content is validated by code before anyone sees it; invalid
  content is retried, then dropped with a tutor notice. Games and
  flashcards publish without approval, with the system recorded as approver; homework waits for
  Nikol's approval.
- **Lessons are prepared by an agent in T3 Code on our server (Lior,
  2026-12-29,** after Nikol liked the trial). It gets no phone, email or payment,
  and one student's run cannot reach another's data. Design:
  `docs/superpowers/specs/2026-12-29-lesson-agent-design.md`.
- **The library is student-free and approved per version (Lior,
  2026-12-19).** Approval belongs to a version, not to a student: an approved
  version may later be assigned to any student; an edit makes a new version
  that needs its own approval. The student always sees exactly the approved
  version.
- **The marketing system is shut down (Lior, 2026-12-19),** to be rebuilt
  later as a T3 Code automation. Its code is gone from this repository.
- **Two named tutors, shown by face.** The landing page sells Nikol and
  Lior by name, with testimonials that name them individually. This is
  the positioning, not decoration.
- **The repo is intentionally public.** Lior confirmed this choice on
  2026-10-21 for the project's CI/CD workflow. The current repository is
  [`its-nix/meabeclick`](https://github.com/its-nix/meabeclick).
  Historically, the repo was made private on 2026-08-22 after student PII
  was found in committed Markdown and PDFs. Public visibility does not
  permit student or payment PII, credentials, or secrets in Git; the
  data-separation safeguards below remain binding.
- **Student and payment PII never goes in this repo.** See
  `docs/superpowers/specs/2026-09-18-student-records-out-of-the-repo-design.md`
  for where that data actually lives and how the app reaches it.

## Users

**Parent (primary buyer).** A Hebrew-speaking Israeli parent, usually on a phone,
often mid-errand. Their job: get a specific problem their child is stuck on
solved this week, then see that it is actually being solved. They book, they
pay with PayBox, Bit or cash and tap "שילמתי", and they want evidence of progress without
having to ask for it. They use the same student page as their child, plus the
תשלומים tab when they sign in with the payer email.

**Student.** A school-age child, typically כיתה ז–יב, on their own phone or a
shared family device. Their job: see their tree, play the games their tutor's
report produced, and answer the homework by photographing their written
solutions. They sign in with Google or an emailed sign-in link, with their own
email or the parent's; the booking can add the student's email so a child can
sign in from day one. Children read the student page.

**Adult self-learner.** Some students are their own account holder: they book,
they pay, and there is no parent in the loop. Their email is the payer email,
so they see all four tabs of the same student page. This is not an edge case
to bolt on later — it is the same account.

**Tutors: Nikol and Lior — the two tutors the site sells by name, so "both
calendars" means theirs. Lior is also the owner, builds the platform, and
makes every product decision.** Day to day, Nikol does the teaching,
design review, and advertising content; Lior owns the business, builds and
maintains the site and backend, and makes every decision — including on
Nikol's areas (see Decision authority under Vision). Both read this repo.

## Positioning

Two named, visible tutors — not a marketplace, not an agency roster. The
landing page sells them by name and face, with real testimonials naming them.

The mechanism a neighboring tutoring site could not truthfully copy: every
student has a living map of school mathematics colored by evidence from their
own lessons, games and homework, and every lesson's report turns into practice
on that student's page the same day.

## Product Principles

1. **The family must never depend on the tutor to get in.** Any flow whose
   completion requires Nikol to send something by hand fails the north star.
2. **Nothing the user must remember.** No password, no PIN. Identity comes
   from Google or from sign-in links the product emails.
3. **One account per student; any email on it leads to the same page.** The
   parent/child split is a property of the email (payer or not), not two
   separate products.
4. **Records store facts; URLs, prices, labels and colors are derived.** The
   tree's colors are computed from its dated events, prices from the plans
   file. It should stay true of anything new in the same family.
5. **Fail loudly to the tutor, gracefully to the family.** A calendar write, a
   Drive upload or a generation job may fail; the booking or report must still
   complete, and the tutor must still find out.

## Terminology

- **תלמיד/ה** — a student, and the account: one per student.
- **מייל משלם** (payer email) — the booking's contact email; the only one that
  sees payments.
- **קישור כניסה** (sign-in link) — a one-time link emailed to an email on the
  account; it signs in for that browser session only.
- **עץ / המפה** (tree) — one student's copy of the master tree, colored for
  them.
- **נושא** (topic) — one bubble on the tree; it holds its skills, and may
  build on other topics.
- **מיומנות** (skill) — one line inside a topic. `basic` skills get games.
- **תחום** (strand) — the group a topic belongs to, such as מספרים ואלגברה.
- **צבע** (color) — gray, white, yellow, red or green, each set by a rule or a
  dated event.
- **פריט ספרייה** (library item) — one homework, game or set of flashcards in Drive's
  `library/`, with no personal data.
- **כרטיסיות** (flashcards) — one set per report, 8 to 12 questions with their
  answers about the lesson's skills. The student decides what they knew, so
  nothing is saved and no color changes. The library stores a set as a game of
  kind `cards`.
- **גרסה** (version) — one immutable file of a library item; approval belongs
  to a version.
- **מטלה** (assignment) — a version given to one student, from one report.
- **חיוב** (charge) — what one lesson costs the family, and its status.

One noun each, everywhere. The older סיסמה / קוד / פין mix no longer exists
in the product.

## Brand Commitments

- Name: **מאה בקליק** ("100 in a click"). Wordmark and logo assets in
  `static/images/logos/`.
- The two tutors are named and shown by face on the landing page. Testimonials
  name them individually. This is the positioning, not decoration.
- Hebrew voice is warm, direct, and parent-facing — `נחזור אליכם`, `הקלידו`,
  second person plural. Not corporate, not childish. `frontend/VOICE.md` is the
  guide.
- Pricing ladder is named in Hebrew idiom: **יחיד / כפול / משולש**. Those names
  are the product's own vocabulary and the booking flow should use them rather
  than inventing "45 / 90 / 135 דקות" as the primary label.
- Do not fabricate volume, ratings, or customer counts anywhere in the
  product. This is an early business; real numbers come from the database at
  the monthly check-in, not from copy.

## Accessibility & Inclusion

- **RTL Hebrew is the primary and only locale.** Directionality is a
  correctness requirement, not a style preference: `direction: ltr` on slot
  rows and `text-transform: uppercase` on Hebrew day labels are bugs.
- Phone-first. The parent decides on a phone; touch targets, thumb reach, and
  input font size (≥16px, or iOS Safari zooms the viewport) are functional
  requirements.
- Contrast must clear WCAG AA 4.5:1. The tree's five colors are tested in
  light and dark by `tests/unit/tree/color-tokens.test.mjs` against the tokens
  in `frontend/app/globals.css`.
- Children are users. Copy on the student page is read by a 13-year-old.

## System in brief

- **One app.** The Next.js app in `frontend/` serves the pages and the server
  routes in one Docker container behind Caddy on a self-hosted VPS. Server
  modules live in `frontend/lib/server/`, the tree's pure code in
  `frontend/lib/tree/`, modules both sides use in `frontend/lib/shared/`, and
  the master tree in `templates/tree/master-tree.json`.
- **Database.** SQLite at `DATA_DIR/meabeclick.db`, migrated on start
  (`frontend/lib/server/migrations.ts`).
- **Drive.** The layout above, written through the owner's `drive.file`
  login; every file has a row in the database.
- **Durable jobs.** Report uploads, the notes PDF, and game and homework
  generation run as jobs in the database with leases and retries, started
  with the app.
- **Calendar.** Per tutor, on the tutor's calendar page: private iCal feeds
  for busy times (a calendar also shared with the service account with "see
  all event details" is read from Google directly, so changes show at once), the
  lesson calendar a Google service account writes booked events into, and the Meet room. Families book only inside events titled
  `זמין להוראה` or `זמינה להוראה` (Lior, 2026-12-22); there are no weekly hours. The family
  picks the tutor; a returning family keeps theirs.
- **Cron routes and their timers.** `systemd --user` timers on the VPS call
  the app's `/cron/*` routes with a shared key: the report prompt and the
  family reminder (hourly), the calendar reminder (Saturday evening), the
  morning health check, and the nightly backup, which runs inside the
  container and uploads to Drive.
- **Mail and channels.** Email for booking, sign-in, reminders and alerts.
  Families are otherwise reached by `wa.me` links the tutor opens on her own
  phone; there is no WhatsApp Business API integration. CallMeBot delivers
  WhatsApp messages to the tutor's own pre-registered number only.
- **Deploys.** CI builds and tags each image by commit SHA; the VPS pulls the
  pre-built image, and a deploy follows every merge to `main`. The image's
  `/healthz` answers from the database.

**Data model**, by group:
- **Accounts:** `tutors`, `students`, `student_emails`, `sessions`,
  `sign_in_links`, `google_flows`, `rate_events`.
- **Tree:** `student_trees`, `tree_events`.
- **Booking and charges:** `bookings`, `booking_holds`, `charges`.
- **Drive registry:** `drive_connection`, `drive_flows`, `drive_folders`,
  `drive_files`, `drive_shares`, `drive_issues`.
- **Reports:** `lesson_reports`, `report_uploads`, `report_prompts`.
- **Practice:** `library_items`, `library_versions`, `game_copies`,
  `assignments`, `answer_files`, `homework_marks`, `game_plays`,
  `game_results`, `practice_notices`.
- **Jobs:** `jobs`.
- **Reminders:** `reminders`.

See `server/README.md` for operations beyond this summary.

## Source of truth

`PRODUCT.md` for the product; the code for behavior; the spec and plans in
`docs/superpowers/` for how it got here. Production → `origin/main` → this
file → Todoist (the backlog). There is no history section and no task table
in this document.
