# Lesson agent: every student gets a folder, a thread and a memory

Status: approved by Lior on 2026-12-29, with local Git and a nightly Drive backup.
Plan: `docs/superpowers/plans/2026-12-29-lesson-agent.md`.
Calls marked *(Claude's call)* are not Lior's decisions.

T3 Code behavior below was read in its source at commit `df9d55b` (2026-12-28),
not tested. The trial has to confirm it on the version we install.

## Why

Today the tutor copies a prompt from the site into ChatGPT. That prompt carries
the tree and only the **last** lesson's note, so what we learn about a student
does not build up. It is also a manual step for every lesson.

The goal: a booking makes the lesson appear by itself, in a thread that belongs
to the student, written by an agent that has read everything we know about them.

## Decisions (Lior, 2026-12-28 and 2026-12-29)

- Lesson prep moves from ChatGPT to T3 Code, on Nikol's VPS, next to the site.
  One VPS for everything, also after we grow.
- Site events start the agent, not a timer.
- The first booking creates the student's folder, T3 Code project and thread:
  **one thread, with a fresh session for every run**.
- Nikol works in the student's thread: copies visuals into Notability and asks
  there when a task is hard. No new student dashboard.
- Everything the agent learns is written down in the folder.
- Each folder has local Git history, and a nightly
  script backs it up to Drive. Nothing goes to GitHub.

## How it works

```
Site                       worker (user `lessons`)            T3 Code (same user)
                                                              the agent, walled in
      <── next event? ────
booked / report ─────────> folder, files, Git
                           `t3 thread start` / `send` ──────> same thread, fresh session
                           commits the folder <────────────── .event-done
      <── finished ───────
every night                one Git bundle per student ──> site ──> Drive, 14 days
```

The worker (`server/lesson-agent/worker/`) is a small program on the same server.
It asks the site for work every 20 seconds over the server's own loopback, so the
agent needs no network and no secret, and no port is opened *(changed while
building part B, 2026-12-29; the first design had the site call a T3 Code webhook
and the agent call the site back)*. It sends each event with T3 Code's own `t3`
command, not a webhook: a webhook task needs an agent to create it, its address is
one more secret, and T3 Code gives such a task a separate copy of the folder, so its
first run failed.

### The folder

```
students/s12/
  student.md                  what we know, kept short
  lessons/2027-01-02-b14/
    lesson.md                 the plan, then what really happened
    visuals/                  each visual as a page and as a still picture
  files/                      photos and PDFs for this student
```

The site's database stays the official record of bookings, reports, marks and
tree colors. `student.md` holds what the site cannot: which explanation worked,
which mistakes repeat, what to try next. Every line says which lesson it came
from. If the two disagree, the site wins.

### The events

| Event | Sent when | The agent |
|---|---|---|
| `booked` | a lesson is booked | writes that lesson and its visuals into the thread |
| `report` | a lesson report is filed | updates `student.md` and `lesson.md`, then refreshes the next booked lesson if there is one |

Each event carries the full current picture: name, grade, level, tree topics,
all report notes, homework marks, the next lessons, and links to the files.
It never carries a phone, an email or a payment. Because every event is
complete, a lost event is repaired by the next one.

### Every run

1. Read `student.md`, the recent lessons, and the chat in the thread since the
   last run. Move anything useful from the chat into `student.md`.
2. Do the event's work.
3. Write `.event-done` with a line that says what changed. The worker commits and
   tells the site.

The chat needs its own rule. A reply goes to the thread's own conversation, not
to the fresh session that wrote the lesson. T3 Code passes along only the final
text of the run just before it. So the standing instructions tell the agent to
read `student.md` and the latest lesson before it answers.

The instructions and the lesson skill live once, in the agent user's own
settings, not copied into every folder. The skill (`server/lesson-agent/skill`,
2026-12-31) makes explanations that move: the student drags the drawing or
changes the numbers, and the words, the formula and the picture follow. Short
questions come after, answer the mistake that was made, and lead back to the
explanation with their own numbers. The agent writes the ideas and drawings; a
small kit adds the look, the logo, the dragging and the checking, and refuses a
page that is wrong for any setting of its sliders. The first lesson had three
still pictures; a version with only questions was not enough either (Lior).

## The site's part

- **A list of events** (`agent_events`): one when a lesson is booked, one when a
  report is filed. A booking never waits for the agent or fails because of it.
- **Four routes under `/agent/`** for the worker, opened by one key
  (`LESSON_AGENT_KEY`): next event, event ended, one file of a running event, and
  the nightly backup. Without the key the feature is off.
- **At most two runs at once,** and one per student. The rest wait.
- **If a run failed or has not finished after 60 minutes**, the tutor sees it on
  the dashboard until the lesson starts. When it failed, a button there tries
  again. The "copy prompt" button was removed on 2026-12-30 (Lior).

## Safety

- **The agent reads text and files that families send.** Someone could write
  instructions to the agent there. The worker marks event text as data, but
  that is not a wall. The wall is the separate user: no admin, no Docker, no
  access to the site's database, keys or Drive login.
- **One student's run cannot read another's** (`server/lesson-agent/wall/`, owned
  by root). Codex builds every command's sandbox by calling `bwrap`; our wrapper
  hides the whole home folder and puts back only that student's folder and the
  instructions. A Codex policy refuses every request to leave the sandbox, turns
  web search off, and lets a run use only the T3 Code tools it needs, on its own
  thread. What the wrapper does not recognize is refused, and the worker checks the
  wall before every run: if it is open, no student data is sent.
- **Pictures** are read outside the sandbox, so a run may only look at pictures in
  `files/`, which it cannot write to.
- **The worker never trusts a folder's content.** A Git repository can name programs
  to run, so the history lives outside the folder, and saving, PDF pages and backups
  run in a sandbox that holds that one folder and no network *(found in review,
  2026-12-29)*.
- **What is left:** a page the agent shows may load an address from the internet in
  the tutor's browser. That needs a tricked agent and could carry a little about that
  one student.
- We run in T3 Code's **Auto** permission mode, not Full access.
- **Memory is capped at 3 GB** for the agent's user, so a heavy run cannot take
  the site down.
- **Student records never enter this repository or GitHub.** Deleting a student
  means deleting the folder, the project and its thread. Backups expire after
  14 days.
- **Do not delete or archive a student's thread by hand.** The next event would
  open a new one, without the old chat.

## Details that would be easy to get wrong

- T3 Code and Codex run Git by themselves, outside the sandbox, also in
  repositories nested in a project. So for this user Git is off outside the worker
  (`wall/git`), and the folder's own `.git` is an empty, locked placeholder.
- One event at a time per student: two runs would write in the same folder.
- A run that stopped without `.event-done` shows as stopped in `t3 thread list`, so
  the site hears of a failure within minutes.
- T3 Code refuses a run if Codex's policy allows only `never` for approvals. So the
  policy allows `on-request` and a hook refuses each request.

## The trial

One test student, no real family's data:

1. First booking: the folder, project and thread appear.
2. The lesson appears in the thread, with Hebrew visuals.
3. A question in the chat gets an answer that knows the lesson.
4. A report updates `student.md`.
5. A second booking writes a lesson that uses **both** the report and the chat
   question.

We also measure: minutes per run, memory at the peak, how much of the ChatGPT
limit one lesson uses, and whether a visual pastes cleanly into Notability.

**Answer, 2026-12-29: go.** Nikol likes the lesson (told by Lior), so part B
started.

**Go or stop:** Nikol compares the result with a lesson prepared the usual way.
If it is not clearly better, we stop and nothing in the current flow has changed.

## Before a real student

- **Privacy page:** it now says ChatGPT gets the *previous* lesson's note. The
  agent gets all notes, lesson PDFs and homework marks, and keeps a memory. Lior
  approves the new wording first.
- **`PRODUCT.md`:** step 2 of the loop, and the T3 Code decision.
- **Backup:** one student's folder restored from Drive, not only uploaded.

## What we need from people

- **Lior:** approve this design.
- **Nikol:** sign in to T3 Code and to ChatGPT once, when the server part is
  ready.

## Later

- Moving games and homework into the same thread.
- Combining quick events; a report can be filed only once today, so there is
  nothing to combine.
- A tutor-only view of `student.md` on the site.
