# Quiz questionnaire (W1) design

Status: decision recorded 2026-12-07 (Lior). Implementation not started.
Replaces the open-ended questionnaire of up to three model-written questions
described in `PRODUCT.md` MVP workflow 1.

## Goal

The pre-lesson questionnaire should feel like a game from the first screen.
It should also give lesson preparation structured, reliable evidence that
free text cannot provide.

- Exactly five multiple-choice questions for a new student, or three for a
  returning student whose history already covers the topic (see Runtime).
  Five questions give the student
  more of a stake in the game and lesson preparation more evidence than three.
- Each question offers four answers plus "לא יודע/ת" (don't know). The
  don't-know option keeps guesses out of the evidence.
- Each answer chooses the next question (adaptive branching).
- The quiz ends with an optional free-text "anything else?" box for what a
  tree cannot capture, such as an exam next week or a specific worksheet.

## Why curated trees rather than generation per booking

A full five-level tree with branching factor four has 341 question nodes
(1 + 4 + 16 + 64 + 256) and 1,024 leaves. Generating that per booking costs
too much, cannot be verified per booking, and would produce a different
quiz each time. Instead:

- **One tree per curriculum topic.** It is authored once, independently reviewed,
  approved by Lior as an exact version (hash) and reused for every student
  booked on that topic. This follows the MVP rule to reuse before
  generating.
- **Converging graph, not a full tree.** Different answers that mean the same
  thing lead to the same next node. A tree typically has 15–30 question nodes.
- **Leaves map to a small set of lesson starting points.** About 8–15 starting points per topic,
  each a (level × main gap) combination, are what the lesson generator
  receives. Each starting point is reviewed once, not every path.
- **Model role at booking time is selection only.** An unambiguous exact
  match to a normalized curriculum topic can select an eligible tree directly.
  A short code list of everyday names for a topic counts as exact too
  (for example "נגזרות" for חשבון דיפרנציאלי), so the common request needs no model.
  Otherwise the model may choose an eligible tree using grade, Bagrut track
  and the stated topic. Student memory is excluded from selection. If selection fails
  or finds no eligible tree, use the generic quiz. The model never writes
  or edits questions at booking time.

## Tree format

Stored as JSON in the repository next to the curriculum, for example
`src/lib/server/quiz-trees/<topic-key>.v<N>.json`, and validated at build time and
on load.

```jsonc
{
  "id": "linear-equations",
  "version": 3,
  "topicRefs": ["<exact curriculum skill refs this tree diagnoses>"],
  "grades": ["8", "9"],
  "start": "n1",
  "nodes": {
    "n1": {
      "prompt": "<short Hebrew question, phone-readable>",
      "skillRef": "<curriculum skill ref>",
      "options": [
        { "id": "a", "text": "...", "signal": "correct",               "next": "n2" },
        { "id": "b", "text": "...", "signal": "misconception:sign-flip", "next": "n3" },
        { "id": "c", "text": "...", "signal": "misconception:order-ops", "next": "n3" },
        { "id": "d", "text": "...", "signal": "misconception:guess-form", "next": "n4" }
      ],
      "unsure": { "next": "n4" }
    }
    // ...
  },
  "outcomes": [
    {
      "id": "basics-sign-errors",
      "label": "<tutor-facing starting point>",
      "when": "<structured predicates on per-skill signal counts>",
      "lessonFocus": ["<skill refs>"],
      "level": "foundation"
    }
  ]
}
```

### Validation, all deterministic

- Every node has exactly four options with distinct text. One has the
  `correct` signal and the other three have `misconception:<code>` signals.
  "לא יודע/ת" records an `unsure` signal for the node's skill.
- No cycles. Every path from `start` asks exactly five questions, including
  paths that use "לא יודע/ת". Every answer before question five points to an
  existing node. Every answer to question five terminates the path.
- Every complete path matches exactly one outcome. The validator enumerates all
  paths, so overlapping and unmatched rules are caught. An outcome rule is a
  conjunction of minimum or maximum counts by skill and signal. For example,
  a rule can require at least one `unsure` signal on a particular skill.
  Predicates use `{skillRef, signal, min?, max?}` with `correct`, `unsure`,
  `misconception:<code>`, or `asked`. The `asked` count includes every
  question on that skill in the path used for outcome matching, regardless
  of the choice. Outcomes use questions 3–5 of the full quiz or all three
  questions of a short quiz. W2 and the tutor receive student signals from
  every answered question.
- `skillRef` and `topicRefs` resolve to the curriculum. Prompts and options
  use Hebrew prose and can include math notation. Links, HTML and worked
  solutions are excluded.
- The runtime eligibility check reads the separate owner-controlled record
  in `quiz_tree_approvals` by tree ID and version and compares its hash to
  the canonical tree content hash. A missing record or a hash mismatch
  makes the tree ineligible.
- **Approval record.** Approvals live in the database table
  `quiz_tree_approvals(tree_id, version, content_hash, approved_by, approved_at, revoked_at)`.
  Only Lior's owner-only dashboard action writes to this table, after Lior
  views the exact version and its hash. The repository, CI and models
  never write approvals.

## Runtime

`QUIZ_QUESTIONNAIRE_ENABLED` defaults off and gates only the start of new quiz
assignments. Existing quiz records continue through selection, play and evidence
reading after the flag is turned off. Owners can review, approve and revoke quiz
versions with the flag off.

- **Who plays.** The quiz is for the student, with game language and visuals.
  A parent can open it through the existing account link and let the student
  play or answer on the student's behalf. The intro asks who is playing and
  requires a choice of "התלמיד/ה" or "הורה" before the first question.
  Save the choice with the draft so it stays the same when play resumes.
  Today the quiz page requires parent access. If direct student delivery is
  approved, access must be scoped to the authorized student and that student's
  specific booking. The player receives quiz prompts, choices and progress.
  Stored diagnostic evidence, outcomes and booking history stay server-side.
- **While the quiz is being assigned.** Tree selection starts with a
  20-second deadline after the first booking intake save or the first
  quiz page open, whichever comes first.
  The quiz page opens immediately on a short intro screen with
  "משחק קצר לפני השיעור: 5 שאלות" and shows a loading state on the start
  button while selection is pending. If selection fails or the deadline
  passes, assign the generic quiz. A page load or status check after the
  deadline assigns the generic quiz if the booking is still waiting. Save
  the assignment only if the booking has none, and discard any selection
  result that arrives after the deadline. Once a quiz version is assigned
  to a booking, it never changes, including on reload.
- **Tree versions.** Approved tree versions are append-only. An approved
  version file (`src/lib/server/quiz-trees/<topic-key>.v<N>.json`) is never
  edited or deleted. Any change requires a new version file and fresh
  approval. New bookings are offered only the newest approved, unrevoked
  version for the topic. Drafts resume and completed results resolve against
  the exact version assigned to the booking, even after a newer version is
  approved or the assigned version is revoked. Revocation stops new
  assignments only.
- **Unavailable assigned version.** If an assigned tree cannot load or
  fails hash verification, alert operations and keep the assignment and
  any saved draft. Show the family a message that the quiz is temporarily
  unavailable and their booking is confirmed. Resume from the saved draft
  when the exact version is available again. If W2 cannot resolve a
  completed path against its assigned version, it proceeds without that
  quiz's diagnostic evidence. The stored result remains available for
  recovery.
- **One question per screen.** A progress indicator of five dots, points
  or stars for each answer, and a neutral "נשמר!" after every choice. The quiz
  never reveals correctness. It rewards taking part, not being right.
- **Persistence.** Add a nullable `draft_answers_json` column to
  `booking_questionnaires` for in-progress answers and the player choice.
  Versioned `result_json` records the quiz source and the assigned tree or
  generic quiz version, including the tree ID and approval hash for a tree or
  the selected question IDs in order for a generic quiz. A reload resumes
  at the next unanswered question of the same quiz version. Each save validates the
  booking-bound quiz receipt and expected node. Retrying a saved choice is
  idempotent. Saved choices are final. After the final save, atomically
  publish the completed path and `answeredBy: 'student' | 'parent'` to
  `answers_json`, clear the draft, set `answered_at` and store the derived
  outcome for a tree quiz alongside its version in `result_json`. For
  quizzes, derive the receipt from the booking ID, evidence hash and immutable
  quiz identity fields. Exclude the derived
  outcome and note so later saves can use the same receipt. A draft
  abandoned before question five contributes no evidence to W2 or to later
  questionnaire history.
- **Existing questionnaires.** Pre-release rows keep their original
  questionnaire flow, including any fallback already shown to the family.
  Completed answers remain readable. The W2 reader uses the stored result
  version and source to read either the legacy answer map or the quiz path.
- **Lesson input.** W2 receives `answeredBy` with the completed quiz data.
  For a student-answered tree, W2 receives the matched outcome and per-skill
  signals, including for a completed quiz using a revoked version. A
  parent-answered tree still matches one outcome from its own path. W2 and
  the tutor see that outcome and the answers labeled as parent-reported
  context. Keep the counts used for this outcome local to the parent path.
  Parent answers contribute nothing to the student's per-skill diagnostic
  evidence and are excluded from any outcome matching for the student.
  The tutor's booking view labels evidence from a revoked version.
  For a generic quiz W2 receives the reported answers keyed by
  question ID, with no per-skill signals and no matched outcome. W2 and the
  tutor label parent-answered generic quizzes as parent-reported context too.
  The optional note is included if saved before W2 snapshots its inputs.
  A later note is shown to the tutor with the booking and does not trigger
  a rerun. The existing rule still applies: "participation is not mastery".
- **Generic quiz.** Used when no approved tree can be selected. It uses a
  versioned, owner-approved ordered pool of more than five questions. Each
  question declares the intake fields that would make it redundant, such as
  upcoming exam date, school topics or goals. Use an empty list for questions
  that are always eligible. At assignment, skip a question if any of its
  declared fields is filled in the booking intake, then take the first five
  remaining questions in pool order. Every choice leads to the same next
  selected question. Tree questions are diagnostic and do not overlap intake,
  so this filtering applies only to the generic pool. The generic quiz uses
  the same UI and four answers plus "לא יודע/ת", which records that the player
  was unsure how to answer that question. Each pool entry has a unique
  question ID, a prompt, four distinct choice IDs and labels, and the shared
  unsure option. Validate that shape, the text rules above and that all declared fields exist in the
  intake schema. Require at least five entries with empty dependency lists so
  any intake still leaves five eligible questions. Generic choices store
  reported answers by ID and carry no correctness labels, curriculum skill
  references or outcome rules.
- **Returning students: short quiz instead of a skip (Lior, 2026-12-07).**
  The quiz is never skipped. When the existing sufficiency check finds that
  the student's history already covers the booked topic, the student plays a
  three-question quiz instead of five. It uses only factual history: confirmed
  skill statuses, lesson reports and coverage, homework and game results, and
  earlier quiz outcomes. A recent student-answered tree quiz for the same
  request and resolved curriculum template counts as coverage for the
  three-question quiz. Its outcome never confirms mastery. AI student-memory
  hypotheses stay deferred and are never used. Each tree declares owner-approved
  *entry nodes* for the short quiz, each tagged with the skill status that
  selects it. A deterministic rule picks the entry from the history. Validation
  enforces the skip rule for skills the entry's tags require to be confirmed.
  Authors must tag every skill whose confirmed status should exclude an entry.
  Validation enumerates every path from every entry node. Each path asks
  exactly three questions and matches exactly one outcome. Without an
  approved tree, the returning student gets the first three eligible
  questions of the generic pool. The UI shows three progress dots, and the
  anything-else box is unchanged. Booking never waits on the quiz.

## Authoring workflow for a tree

1. A model drafts a tree for a topic from the curriculum and the known
   misconceptions.
2. The deterministic validator runs.
3. An independent reviewer checks the mathematics, whether each distractor is
   a real misconception, the age-appropriate Hebrew, and the mapping to outcomes. At most one
   automatic repair is allowed.
4. Lior reviews the exact version and its hash in the owner dashboard and
   records approval in `quiz_tree_approvals`. Any content change produces a
   new version that needs fresh approval.

Start with the 3–5 most-booked topics. All others use the generic quiz until
their tree is approved.

## Monitoring

W1 health counts model-selection failures that activate the generic
fallback. Generic use due to a known topic without an approved tree is a coverage
metric. A tree that fails hash verification at runtime raises an alert. Update
`docs/operations/reliability-monitoring.md` when the quiz monitoring ships.

## Open items

- The list of first topics is chosen from booking history at implementation time.
- Direct delivery through student links requires an owner decision on the
  booking-scoped access described above.
- The visual design of the game screen needs a design pass before implementation.
