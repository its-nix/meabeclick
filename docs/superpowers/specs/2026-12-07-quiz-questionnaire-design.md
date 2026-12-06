# Quiz questionnaire (W1) design

Status: decision recorded 2026-12-07 (Lior). Implementation not started.
Replaces the open-ended questionnaire of up to three model-written questions
described in `PRODUCT.md` MVP workflow 1.

## Goal

The pre-lesson questionnaire should feel like a game from the first screen.
It should also give lesson preparation structured, reliable evidence that
free text cannot provide.

- Exactly five multiple-choice questions. Five questions give the student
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
- **Model role at booking time is selection only.** It may choose which
  approved tree fits the booking context (grade, Bagrut track, stated topic,
  plan). If selection fails, a deterministic rule picks the tree
  from the booked topic. The model never writes or edits questions at
  booking time.

## Tree format

Stored as JSON in the repository next to the curriculum, for example
`src/lib/server/quiz-trees/<topic-key>.json`, and validated at build time and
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
      "when": "<deterministic rule over collected signals>",
      "lessonFocus": ["<skill refs>"],
      "level": "foundation"
    }
  ],
  "approval": { "hash": "sha256:<canonical JSON hash>", "approvedBy": "owner", "approvedAt": "<ISO>" }
}
```

### Validation, all deterministic

- Every node has exactly four options with distinct text, and every option has a `signal`
  of `correct` or `misconception:<code>`.
- No cycles. Every path from `start` asks exactly five questions, including
  paths that use "לא יודע/ת".
- Every complete path matches exactly one outcome. The validator enumerates all
  paths, so overlapping and unmatched rules are caught.
- `skillRef` and `topicRefs` resolve to the curriculum. Hebrew text only, no
  links, HTML or worked solutions in prompts or options.
- The runtime refuses a tree whose canonical hash differs from its approved hash.

## Runtime

- **Who plays.** The quiz goes to the student, with game language and visuals. The
  parent can open the same link and answer on the student's behalf.
- **One question per screen.** A progress indicator of five dots, points
  or stars for each answer, and a neutral "נשמר!" after every choice. The quiz
  never reveals correctness. It rewards taking part, not being right.
- **Persistence.** Each answer is stored as it is chosen, so a reload resumes
  at the same node. Storage reuses `booking_questionnaires`: a new
  `result_json` version records `{source: 'tree' | 'generic', treeId, treeVersion,
  treeHash}`. `answers_json` records the path
  `[{node, option | 'unsure'}]`, the matched `outcome` and the optional note.
- **Lesson input.** W2 receives the matched outcome, the per-skill signals and the note.
  Signals are family-reported diagnostic evidence, not mastery. The
  existing rule still applies: "participation is not mastery".
- **Generic quiz.** Used for a topic without an approved tree. It is a fixed, approved,
  five-question quiz: which part of the topic, a self-rated confidence scale, the
  last thing practised, the type of help wanted, and upcoming tests. It uses the same four answers plus
  "לא יודע/ת" and the same UI.
- **Skip rule.** Unchanged: skip when the booking context is already sufficient.
  Booking never waits on the quiz.

## Authoring workflow for a tree

1. A model drafts a tree for a topic from the curriculum and the known
   misconceptions.
2. The deterministic validator runs.
3. An independent reviewer checks the mathematics, whether each distractor is
   a real misconception, the age-appropriate Hebrew, and the mapping to outcomes. At most one
   automatic repair is allowed.
4. Lior approves the exact hash. Any change produces a new version that needs fresh
   approval.

Start with the 3–5 most-booked topics. All others use the generic quiz until
their tree is approved.

## Monitoring

W1 health keeps its current shape. Fallback counting becomes "generic quiz
used because tree selection failed". This excludes topics that have no tree,
which is an expected coverage gap and is reported as information. A tree that
fails hash verification at runtime raises an alert.

## Open items

- The list of first topics is chosen from booking history at implementation time.
- The visual design of the game screen needs a design pass before implementation.
