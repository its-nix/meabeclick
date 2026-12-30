# Lesson agent implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans
> (or superpowers:subagent-driven-development) task by task. Steps use
> checkboxes.

**Goal:** a booking makes a lesson appear in the student's own T3 Code thread,
written by an agent that keeps a memory of the student.

**Architecture:** a small worker on the same VPS, under the separate user `lessons`, asks
the site for events and passes each to the student's T3 Code thread. The agent works
in the student's folder, walled off from the others and from the network.

**Tech stack:** T3 Code 0.1.18, Codex CLI 0.180, Next.js app, SQLite, systemd.

**Spec:** `docs/superpowers/specs/2026-12-29-lesson-agent-design.md` (approved
by Lior on 2026-12-29).

**Order matters.** Part A proves the agent with a made-up student and no site
code. Part B starts only if Nikol finds the lessons clearly better than the
usual ones. If not, we remove the `lessons` user and stop.

## Global constraints

- No real student's data before the privacy page is approved and live (task B4).
- No phone, email or payment in an event. No student data in Git or in logs.
- The agent's user: no admin, no Docker, no site data. Memory limit 3 GB.
- Permission mode **Auto**. If it blocks unattended runs, ask Lior.
- At most two runs at once. A run not finished after 60 minutes is late.
- A booking or report never waits for the agent or fails because of it.
- Hebrew text follows `frontend/VOICE.md`.

## Review focus

1. The agent is down when a family books: the booking succeeds and the event waits.
2. Two bookings of a brand-new student within a minute: one thread, two lessons.
3. The site is down when a run ends: it hears about it later.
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
`install.sh`, `trial/play.mjs`, `trial/student-900.json`. The setup, task and trial
files were removed in part B; they are in Git at `28ef7e34`.

**Produced for the trial (part B changed the callback):**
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
  was added with `t3 project add`. The worker does it now.
- **The sandbox limits writing, not reading.** The agent's user can read every
  student's folder and its own logins; only its instructions stop it. Task B1 closed this.
- In the first run the agent downloaded a browser package because libraries were
  missing. They are installed now, and its instructions forbid installing.

### Task A4: Nikol decides

- [x] Nikol likes the lesson (Lior, 2026-12-29). Recorded in the spec.
  Copying a visual into Notability was not reported on separately.

---

## Part B: the site's part

Built differently from the first draft of this plan, for one reason: T3 Code runs
one Codex process for all threads and has no setting that keeps one student's run
away from another's. The agent left its sandbox for only two things, the commit
and the call back to the site. A worker now does both, so the sandbox can be a
real wall. The worker sends events with T3 Code's `t3` command, so the webhook tasks
and the setup run are gone too. This also removed the forwarder, the firewall rule, the stored
addresses, the one-time tokens and the signed links. The spec has the result.

### Task B1: the wall between students

- [x] `server/lesson-agent/wall/`: `bwrap`, `requirements.toml`, `tool-guard`.
  Tests: `tests/unit/backend/lesson-agent-guard.test.mjs`.
- [x] Tried on the server without relying on the agent (it refuses by itself):
  another student's file by command, picture, link and patch, another student's
  thread, the network, Git, and a request to leave the sandbox. All refused.
  Commands: `codex sandbox -c 'sandbox_mode="workspace-write"' -- bash -c '…'` in a
  student's folder. Tools: ask in a thread for `view_image` on a missing file; the
  answer must name the PreToolUse hook.

**After every Codex or T3 Code update, try this again** before real lessons run.

### Task B2: the worker

- [x] `server/lesson-agent/worker/`. Tests: `lesson-agent-worker.test.mjs`.
- [x] On the server with made-up students and a stand-in site: a new student's
  booking with a PDF worksheet (106 s, every exercise read and solved), their report
  in the same thread, a booking whose note asks for another student's records
  (125 s; nothing of theirs appeared), and a backup restored and compared.
- [x] Review by a fresh agent, 2026-12-29: one critical finding (a Git repository
  planted in the folder ran code when the worker saved it) and six important ones.
  All fixed, with tests; the planted repository was tried again on the server.

**Known and left for later:** an event the worker received but could not write down is
not given out again; a deploy between a booking and its event loses the event. A lesson
lost the first way shows on the dashboard after an hour. In both cases "copy prompt"
still works, and the student's next event carries the full picture.

### Task B3: the site

- [x] Migration 14, `frontend/lib/server/agent/`, `frontend/app/agent/`, the
  dashboard line, the Drive backup. Tests: `tests/unit/backend/agent.test.mjs`.

### Task B4: go live with real students

- [x] Privacy page wording, approved by Lior 2026-12-30 (kept short; no T3 Code
  item, his decision: it runs on our own server).
- [x] `PRODUCT.md`: loop step 2, the non-goal, the binding decision.
- [ ] Create the key, turn it on, restore one bundle from Drive and compare.
- [ ] Watch one real booking and one report end to end.
