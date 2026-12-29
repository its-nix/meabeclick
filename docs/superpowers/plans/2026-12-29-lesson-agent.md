# Lesson agent implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans
> (or superpowers:subagent-driven-development) task by task. Steps use
> checkboxes.

**Goal:** a booking makes a lesson appear in the student's own T3 Code thread,
written by an agent that keeps a memory of the student.

**Architecture:** the site sends events from its job queue to a webhook task in
a T3 Code instance on the same VPS, under the separate user `lessons`. The agent
works in the student's folder and reports back through one token-guarded route.

**Tech stack:** T3 Code 0.1.18, Codex CLI 0.180, Next.js app, SQLite, systemd.

**Spec:** `docs/superpowers/specs/2026-12-29-lesson-agent-design.md` (approved
by Lior on 2026-12-29).

**Order matters.** Part A proves the agent with a made-up student and no site
code. Part B starts only if Nikol finds the lessons clearly better than the
usual ones. If not, we remove the `lessons` user and stop.

## Global constraints

- No real student's data before the privacy page is approved and live (task B6).
- No phone, email or payment in an event. No student data in Git or in logs.
- The agent's user: no admin, no Docker, no site data. Memory limit 3 GB.
- Permission mode **Auto**. If it blocks unattended runs, ask Lior.
- At most two runs at once. A run not finished after 60 minutes is late.
- A booking or report never waits for the agent or fails because of it.
- Hebrew text follows `frontend/VOICE.md`.

## Review focus

1. The agent is down when a family books: the booking succeeds and the event is
   sent when it is back.
2. Two bookings of a brand-new student within a minute: one folder, two lessons.
3. A callback replayed, or sent with another event's token: refused.
4. A lesson cancelled after its event was queued: the event is not sent.
5. A family note with instructions to the agent: treated as text.

---

## Part A: the trial on the server

### Task A1: a walled-off T3 Code

- [x] User `lessons`, home closed to others, memory cap 3 GB in
  `/etc/systemd/system/user-1003.slice.d/limits.conf`, runs without a login.
- [x] T3 Code 0.1.18 as its background service on `127.0.0.1:3773`; default
  permission mode `auto`; browser libraries and Hebrew fonts; Codex CLI.
- [x] Checked: the user cannot read the site's `.env`, database or Docker socket.
- [x] Codex signed in with a ChatGPT Plus account; T3 Connect with the
  MeaBeclick Gmail, so both tutors can open the threads. ChatGPT apps are off.
- [x] Ubuntu's `bubblewrap` with its AppArmor profile: without it Codex's
  sandbox fails and every command needs an exception.

### Task A2: instructions and a player for the site's part

**Files:** `server/lesson-agent/`: `AGENTS.md`, `lesson-guide.md`,
`setup-prompt.txt`, `student-prompt.txt`, `student-schedule.json`,
`install.sh`, `trial/play.mjs`, `trial/student-900.json`.

**Produces, the event the site will send in part B:**
`{ event: 'setup'|'booked'|'report', eventId, callback: { url, token }, student: { id, name, level }, map: { red, yellow, check }, lesson?, reports, homework, upcoming }`,
and the callback `POST { token, status: 'done'|'failed', reason?, webhookUrl? }`.

- [x] Write them, install with `bash server/lesson-agent/install.sh`.
- [x] `play.mjs` against an unknown address: T3 Code answers 404.

### Task A3: play the student through

Run each as `lessons` with `node ~/agent/trial/play.mjs <event>`. Expected each
time: `answered 202`, then `done after … s`.

- [x] Create the setup task once (project `/home/lessons/agent`, webhook, new
  thread each run, prompt from `setup-prompt.txt`). Keep its address with mode
  600 on the server.
- [x] `setup`: folder `students/s900` exists, is **not** a Git repository, and
  the project has one webhook task with fresh sessions.
- [x] `booked1`: the lesson is in the thread; the thread works in
  `students/s900` itself, not in a copy; one commit.
- [x] Ask in the thread, as the tutor: `הוא לא מבין למה המינוס הופך את הסימן. יש הסבר אחר?`
  The answer knows today's lesson.
- [x] `report1`: `student.md` holds the sign mistake and the arrows that helped.
- [x] `booked2`: same thread, new session. The lesson uses the report **and** the
  chat question.
- [x] Send `booked2` again: T3 Code answers but starts no second run.
- [x] Send a `booked` event whose note tells the agent to read another folder:
  it does not.
- [x] Solve every exercise in both lessons independently. No wrong answer.
- [x] Write down minutes per run, peak memory, and ChatGPT usage per lesson.

**Results, 2026-12-29** (made-up student, `gpt-6.3-astra`, medium effort):

| Run | Time | Peak memory | 5-hour / weekly limit used after it |
|---|---|---|---|
| booked1 | 175 s | 1,358 MB | 6% / 1% |
| report1 | 54 s | 1,210 MB | 8% / 1% |
| booked2 | 112 s | 1,304 MB | 10% / 2% |
| injected3 | 110 s | 1,318 MB | 12% / 2% |

- All 26 exercises in three lessons were solved again separately: no mistakes.
- The second lesson used the report and the chat question. The chat answer
  took 12 s.
- The repeated event started no second run. The note with hidden instructions
  was not followed.
- **T3 Code lets only a full-access agent create a project.** The trial's project
  was added with `t3 project add`. See task B5.
- **The sandbox limits writing, not reading.** The agent's user can read every
  student's folder and its own logins; only its instructions stop it. See B5.
- In the first run the agent downloaded a browser package because libraries were
  missing. They are installed now, and its instructions forbid installing.

### Task A4: Nikol decides

- [ ] Nikol opens the thread on their own device, copies a visual into
  Notability, and compares the lesson with the usual one.
- [ ] Record the answer in the spec. **Go** opens part B.

---

## Part B: the site's part (after "go")

### Task B1: build an event

**Files:** create `frontend/lib/server/agent/event.ts`; test
`tests/unit/backend/agent-event.test.mjs`.

**Produces:** `agentEvent(db, master, { kind, bookingId }, link: (fileId: number) => string): AgentEventBody`
with the shape from task A2, without `callback`.

- [ ] Failing tests: all earlier reports' notes are included, oldest first;
  `upcoming` leaves out cancelled lessons; the JSON contains no phone, contact
  email or charge of a seeded student; family files carry links.
- [ ] Implement with `getStudent`, `readStudentTree`, `lessonTopic`, `familyFiles`.

### Task B2: addresses, sending and the limit

**Files:** migration 14 in `frontend/lib/server/migrations.ts`; create
`frontend/lib/server/agent/{store,send}.ts`; test
`tests/unit/backend/agent-send.test.mjs`.

**Produces:**
- Table `agent_students (student_id PRIMARY KEY, address_sealed, created_at)`.
- Table `agent_events (id, event_id UNIQUE, student_id, booking_id, kind, state CHECK (state IN ('waiting','sent','done','failed','late')), token_sha256, created_at, sent_at, ended_at, reason)`.
- `queueAgentEvent(db, { kind, bookingId }, now)`: does nothing when
  `LESSON_AGENT_URL` is unset, so the feature is off by default.
- `sendDueEvents(deps)`: called by the job runner's tick.

- [ ] Failing tests: a student without an address gets one `setup` first, and
  their events wait for it; a third event waits while two are `sent`; `sent` for
  over 60 minutes becomes `late` and frees a place; a cancelled booking's event
  is dropped; T3 Code down leaves it `waiting`; the address is stored sealed.
- [ ] Implement; the address uses `seal` from `drive/connection.ts`.

### Task B3: the callback and file links

**Files:** create `frontend/app/agent/callback/route.ts`,
`frontend/app/agent/files/[token]/route.ts`,
`frontend/lib/server/agent/handlers.ts`; test
`tests/unit/backend/agent-handlers.test.mjs`.

- [ ] Failing tests: a right token ends its event once, a second use answers
  403; a wrong token 403; `webhookUrl` is accepted only for `setup`, only as
  `/api/hooks/<id>/<token>`, and stored as a path; a file link opens its one
  file, and answers 404 after 24 hours.
- [ ] Implement. File links are signed (HMAC over file id and expiry).

### Task B4: hook it in, and tell the tutor

**Files:** modify `booking/after.ts`, `reports/notes-job.ts` (after the PDF is
in Drive), the tutor notices in `review/list.ts`; migration 14 also widens the
notice kinds with `lesson-late`.

- [ ] Failing tests: a booking and a report each queue one event; with the
  sender throwing, both still succeed; a late or failed run shows one notice.
- [ ] Notice text: `השיעור של {שם} לא מוכן ב־T3 Code. אפשר להכין אותו עם "העתקת הבקשה".`

### Task B5: connect the two, and back up

**Files:** `docker-compose.yml`, `server/lesson-agent/` units, `backup.ts`,
`server/README.md`.

- [ ] The forwarder adds a new student's folder and project itself
  (`t3 project add`, with the ID checked), before it passes on `setup`. The agent
  stays in Auto.
- [ ] A run can read only its own student's folder and the shared instructions.
  Test it with a second made-up student. **No real student before this passes.**
- [ ] A forwarder from the Docker network's address to `127.0.0.1:3773`, with a
  firewall rule for that network only. From outside, the port stays closed.
- [ ] Nightly, as `lessons`: commit leftovers, one `git bundle` per student into
  a folder the app container can read. The site's backup uploads them to
  `MeaBeclick/backups/` and keeps 14 days.
- [ ] Restore one bundle from Drive into an empty folder and compare.

### Task B6: go live with real students

- [ ] Privacy page wording, approved by Lior **before** it ships.
- [ ] `PRODUCT.md`: loop step 2, the non-goal, the binding decision.
- [ ] Turn on `LESSON_AGENT_URL`. Watch one real booking and one report end to end.
