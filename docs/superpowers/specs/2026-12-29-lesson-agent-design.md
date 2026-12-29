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
- Events start the agent through webhooks, not a timer.
- The first booking creates the student's folder, T3 Code project and webhook
  task. The task uses **one thread, with a fresh session for every run**.
- Nikol works in the student's thread: copies visuals into Notability and asks
  there when a task is hard. No new student dashboard.
- Everything the agent learns is written down in the folder.
- Each folder has local Git history, and a nightly
  script backs it up to Drive. Nothing goes to GitHub.

## How it works

```
Site                                     T3 Code (own limited user, same VPS)
first booking ──────────────────────────> setup task
                                            creates folder, project, webhook task
      <── the student's webhook address ──
booked / report ────────────────────────> student's webhook task
                                            same thread, fresh session
      <── finished ───────────────────────
every night: commit leftovers, bundle, site uploads to Drive
```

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
| `setup` | the student has no address yet | creates the folder, project and task, returns the address |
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
3. Save, and commit with a line that says what changed.
4. Tell the site it finished.

The chat needs its own rule. A reply goes to the thread's own conversation, not
to the fresh session that wrote the lesson. T3 Code passes along only the final
text of the run just before it. So the standing instructions tell the agent to
read `student.md` and the latest lesson before it answers.

The instructions and the lesson skill live once, in the agent user's own
settings, not copied into every folder. The skill is Hebrew and right to left,
follows `frontend/VOICE.md`, and borrows three rules from
[visual-explainer](https://github.com/nicobailon/visual-explainer): one idea
per figure, show the steps, and pictures lead while words label. Each visual
also gets a still picture that pastes cleanly into Notability.

## The site's part

- **One new job kind** in the existing queue sends events and retries them, so
  a booking never waits for the agent or fails because of it.
- **The student's webhook address** is stored encrypted. The site calls it on
  the server itself, so student data does not pass through T3 Connect's webhook
  relay. The address holds an unguessable token, so there is no second secret
  to hand to the agent *(Claude's call; replaces the signature check discussed
  earlier)*.
- **One callback route**, opened by a one-time token inside each event. It can
  only store that student's address or mark that event finished.
- **File links** that open one file each and expire after a day.
- **At most two runs at once.** The rest wait in the queue.
- **If a run has not finished after 60 minutes**, the tutor gets a notice on the
  site. The "copy prompt" button stays, so a lesson can always be prepared.

## Safety

- **The agent reads text and files that families send.** Someone could write
  instructions to the agent there. T3 Code marks webhook text as untrusted, but
  that is not a wall. The wall is the separate user: no admin, no Docker, no
  access to the site's database, keys or Drive login.
- **What is left:** a tricked agent could still read other students' folders,
  because one user owns them all, and it has internet access. We start in T3
  Code's **Auto** permission mode, which reviews risky actions, not Full access.
  If Auto stops unattended runs, we bring that back to Lior and do not loosen it
  quietly.
- **Memory is capped at 3 GB** for the agent's user, so a heavy run cannot take
  the site down.
- **Student records never enter this repository or GitHub.** Deleting a student
  means deleting the folder, the project and its thread. Backups expire after
  14 days.
- **Never delete or archive a student's thread by hand.** Deleting removes the
  webhook task too; archiving makes its runs fail.

## Details that would be easy to get wrong

- A task an agent creates starts in a separate copy if the folder is already a
  Git repository. So setup makes a **plain** folder, and the first lesson run
  turns it into a repository after the thread is tied to it.
- T3 Code shows the webhook address to the agent only once, when the task is
  created, and only with T3 Connect on.
- The event's number is the task's duplicate key, so a retry does not write the
  lesson twice.
- T3 Code must accept calls from the site's container but not from the internet
  on that port.

## The trial

One test student, no real family's data:

1. First booking: the folder, project and address appear.
2. The lesson appears in the thread, with Hebrew visuals.
3. A question in the chat gets an answer that knows the lesson.
4. A report updates `student.md`.
5. A second booking writes a lesson that uses **both** the report and the chat
   question.

We also measure: minutes per run, memory at the peak, how much of the ChatGPT
limit one lesson uses, and whether a visual pastes cleanly into Notability.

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
