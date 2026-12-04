# Self-improving learning loops — design

Status: approved direction (Lior, 2026-12-03). Builds on the existing teaching
feedback loop (`src/lib/server/learning-feedback/`, #124, #204) and the native
lesson pipeline. No new infrastructure, database or editor.

## Goal

Every Codex output (booking questions, lesson Slides, homework Docs, games,
independent review, corrections, report drafts, the student question box) gets
better with use, and the tutor's need to review shrinks over time. Two loops share
one structure:

- **Pedagogy loop** — tutor feedback is distilled into general teaching rules
  that transfer beyond one lesson, topic or subject.
- **Student loop** — an evidence-based, curated memory of each student that every
  run reads, so output is tailored to that student.

## Principles

1. **The tutor stays in Google.** Review happens in Slides, Docs and Sheets
   through ordinary comments and replies. The site is not a review surface.
2. **Nothing becomes a rule without Lior's approval** (decision (a)). The model
   proposes; a human accepts.
3. **Every rule change is replay-checked** against stored past candidates before
   activation.
4. **Every run is reproducible.** It records the hashes of the rules and student
   memory it read, alongside the existing source/renderer/review-rules hashes.
5. **Unknown stays unknown.** Model inferences about a student are hypotheses until
   the tutor confirms them. No invented mastery or weakness.
6. **Safety is outside the loop.** Mathematical validation, privacy boundaries,
   the owner release gate and tutor-private material can never be relaxed by a rule.

## Hierarchy of guidance

| Level | Scope | Key | Example |
|---|---|---|---|
| 0 | This artifact or conversation | file / booking | "slide 4: בנו, not סמנו" — an edit, never a rule |
| 1 | This student | student id | "larger numbers in diagrams" — the student memory |
| 2 | Topic | curriculum skill/branch key, e.g. `math-3u:stats.normal` | "construction tasks never show band percentages" |
| 3 | Track / subject level | template id, e.g. `math-3u` | "show every arithmetic step" |
| 4 | Subject | `math` | "never put the answer in the givens" |
| 5 | All teaching | — | Hebrew/LTR math direction, layout, tone |

Each rule also has a **target**: `generator`, `reviewer` or `both`, and an
**artifact type** filter: slides, homework, game, chat, any.

Levels 2–3 reuse the stable curriculum keys from `templates/plans/`, so a rule
attaches to exactly the skills it concerns.

**Promotion.** When equivalent rules are accepted at the same level in two or more
distinct contexts (e.g. two topics), Codex proposes one rule a level up, citing
the evidence. **Demotion.** A rule whose replay newly fails cases in some context
is proposed for narrowing. Both need approval.

## Run folder (how Codex reads it)

Each Codex run executes in a private temporary folder with
`codex exec -C <dir> --ephemeral --ignore-user-config`. The server selects
approved guidance for the booking's subject, track, target skills, artifact and
run role, then writes it into `AGENTS.md` in levels 5 through 2. Student chat
receives only applicable level 5 guidance.

The production probe confirmed that Codex reads `AGENTS.md` with shell tools
disabled. The server compiles the full selected text there. Booking generation
and independent review store the compiled hash and applied policy IDs on the
job.

## Student memory

- **Where:** a `זיכרון למידה — <name>` Google Doc in the student's existing Drive
  folder, beside structured evidence in SQLite (plans, reports, results, homework,
  intake). The run builder compiles both into the student skill.
- **Sections:** a student-visible section (goals, recent topics, what helps) and a
  tutor-private section (assessments, observations, notes). Until the tutor has an
  explicit publish action, the student-visible section holds only validated
  structured facts (booking grade, Bagrut units); free text — plan goals included —
  stays tutor-private, and the student compile enforces this by source and value,
  not by the stored label.
- **Trust tiers:** every item carries source and date —
  tutor-confirmed (fact), measured (evidence), family-reported (context),
  model-inferred (hypothesis, visually separated until confirmed).
- **Writers:** reports and plan statuses write confirmed items; results and graded
  homework write measured items; intake writes family-reported items; generation,
  review and chat may only *propose* model-inferred items. The tutor confirms with a
  reply ("נכון") or rejects ("שגוי") on the Doc.
- **Readers:** generator and independent reviewer read everything. The reviewer
  stays independent of the *generator's reasoning*, not of the student. The student
  question box (`/api/ask`) reads only the student-visible section. Parents see
  nothing new.
- **How runs read it (package 8):** memory is fenced task data in the prompt, not
  an `AGENTS.md` section, because it carries family and tutor free text that must
  never gain instruction authority. Booking preparation pins the tutor compile on
  the job (`studentMemory`, `authored.memoryHash`). Creator, repair and reviewer
  all read that pin, and a changed pin invalidates a saved unpublished verdict.
  The creator reads each fact once: a pinned plan-event or intake item replaces
  the brief's observation or family-report field from the same source. The
  question box reads the student compile for the session's student, cut to
  2,000 characters on whole lines. It omits the section when there is nothing
  to read and logs only the hash. No report-drafting Codex run exists yet. The
  family-facing booking questionnaire run reads no memory, because tutor-private
  items must not shape what families see.
- **Upkeep:** a periodic consolidation pass proposes merges and retirements; every
  item keeps a source link.

## Tutor workflow (all Google)

1. The lesson's Calendar event links the Slides, homework Doc and the review row.
2. Automatic reviewer findings are posted as **anchored comments** on the exact
   slide or text, signed "🤖 בודק".
3. The tutor replies in the thread: **נכון** (valid → fix), **שגוי** (reviewer wrong
   → counterexample for the reviewer), or free text (a correction to apply).
4. The tutor comments anywhere else as they would on a colleague's work.
5. When a comment looks general, the agent replies in-thread proposing a level:
   "נראה כמו כלל: … — לחול על: 1 השיעור הזה · 2 <topic> · 3 <track> · 4 כל
   המתמטיקה". The tutor answers with a digit. The proposal then waits for approval.
6. **Control Sheet** (extends the existing teaching index): lessons to review;
   proposed rules with level, target, evidence count and replay result ("would pass
   3, newly fail 0") with checkbox approval; a read-only quality tab (first-pass
   review rate per topic, findings per topic, rule-set version).
7. **Guidelines Doc** `מדריך ההוראה`: every active rule, headed by level
   (כללי → מתמטיקה → track → topic → slides/homework/games). Commenting on a rule
   edits or revokes it through the same loop.
8. **Shrinking review:** after N = 5 consecutive approved lessons with no changes in
   a topic, Codex proposes marking the topic *trusted*; once approved, the tutor
   reviews only changed slides or a sample there. Release stays owner-gated.

## Reviewer disputes

A **שגוי** reply on a finding records a counterexample and lets the disputed lesson
take one guarded review-only recheck (the path built for B2), without resetting
attempts or repair history. Repeated disputes of the same kind propose a reviewer
rule.

## Replay check

A stored set of past candidates with their verdicts and tutor dispositions. A
proposed rule (or promotion) re-runs review on the affected subset and reports
flips. Results are shown in the Sheet before approval and stored with the rule.
Cost is bounded by subset size and a per-proposal cap.

## Data (extends existing tables, append-only migrations)

- `learning_feedback_policies` gains: level, scope key, target, artifact type,
  replay result, promoted-from.
- Review findings link to their anchored comment and disposition.
- Student memory items: id, student, tier, section, text, source ref, state
  (proposed / confirmed / rejected / retired), timestamps.
- Runs record the compiled rule-set hash and student-memory hash.

## Build packages

1. **Run folder + Codex read check** — compiler and verification test.
2. **Rule levels and targets** — schema, compiler selection by booking context,
   reviewer-targeted rules.
3. **Anchored reviewer comments + reply keywords** — findings to comments,
   נכון/שגוי/free-text dispositions, guarded recheck on dispute.
4. **Level proposals in-thread** — generalisation reply, digit answer, promotion
   and demotion proposals.
5. **Replay check** — candidate store, subset replay, Sheet reporting.
6. **Control Sheet tabs + Guidelines Doc** — rules, quality tab, guideline book
   with comment-to-edit.
7. **Student memory Doc** — tiers, sections, writers/proposals, consolidation.
8. **Readers** — generator, reviewer, report drafts and `/api/ask` read the
   compiled memory with audience filters.
9. **Trusted topics** — streak tracking, proposal, reduced review.

Dependencies: 1 → 2 → (4, 5, 6); 3 can start with 2; 7 → 8; 9 after 3 and 6.

## Out of scope

New services or databases, Codex's built-in automatic memories, automatic rule
activation, relaxing safety or the release gate, and the payment provider.
