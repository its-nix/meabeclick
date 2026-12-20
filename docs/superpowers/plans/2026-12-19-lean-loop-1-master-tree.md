# Lean loop plan 1: master tree — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One signed-off master tree of school mathematics (grades 1–12), in a validated file the new backend can build every student's tree from.

**Architecture:** A JSON file (`templates/tree/master-tree.json`) holds topics (bubbles) with their skills, a strand, an emoji, and `needs` links between topics that must form a DAG. Pure TypeScript modules under `frontend/lib/tree/` define the format, validate it and unfold each strand into a strict display tree with copies; they are shared later by the Next.js server and the tree view. A one-time merge script builds the first draft from today's nine `templates/plans/*.json`; a content pass completes it; a generated review page is what Lior or Nikol reads before signing off.

**Tech Stack:** TypeScript run by Node's built-in type stripping (Node ≥ 22.18), `node:test`, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md` ("The tree", "Master tree", "The tree on screen"). Roadmap: `docs/superpowers/plans/2026-12-19-lean-loop-roadmap.md`.

## Global Constraints

- Node ≥ 22.18; TS files must run under type stripping: no `enum`, no `namespace`, no constructor parameter properties; relative imports end in `.ts`.
- No new npm dependencies.
- Keys are ASCII matching `^[a-z0-9][a-z0-9.-]*$`; titles are Hebrew. The tree is not PII; no student data anywhere in this plan.
- Do not modify `templates/plans/*.json`, `src/**` or `frontend/app/**`: the old backend stays live until plan 7.
- Strands, exactly: `numbers` "מספרים ופעולות", `algebra` "אלגברה", `functions` "פונקציות וחשבון", `geometry` "גאומטריה וטריגונומטריה", `data` "הסתברות וסטטיסטיקה".
- "The needs links must form a DAG … CI fails the master tree on a cycle" (spec).
- "No student tree is created from an unsigned master. The launch waits for this sign-off" (spec).
- Work on branch `feat/lean-tutoring-loop`; commit by path; do not push; never merge to `main`.

## Review Focus

1. A template skill silently lost in the merge (e.g. two templates share a key): every input skill must come out exactly once → Task 2 test `merge keeps every template skill exactly once`.
2. A `foundationRequires` ref that points at a missing skill: the merge must note it on the topic, not crash or drop silently → Task 2 test `a dangling foundation ref becomes a topic note`.
3. The same high-school branch key with different titles in 3/4/5 יח"ל: keep one title, record the other as a note for the reviewer → Task 2 test `conflicting HS titles leave a note`.
4. Hebrew titles containing `"` (יח"ל), `<` or `&` in the review page: must be escaped, never break the HTML → Task 5 test `titles are HTML-escaped`.
5. A cycle introduced by a hand edit during the content pass or review: the validator must name the cycle path readably → Task 1 test `a needs cycle is reported with its path`.

---

### Task 1: Format and validator

**Files:**
- Create: `frontend/lib/tree/master.ts`
- Create: `frontend/lib/tree/validate.ts`
- Test: `tests/unit/tree/validate.test.mjs`

**Interfaces:**
- Produces (in `master.ts`):
  ```ts
  export type StrandKey = 'numbers' | 'algebra' | 'functions' | 'geometry' | 'data';
  export type Level = 3 | 4 | 5;
  export interface Placement { grade: number; level?: Level }       // grade 1..12; level iff grade >= 10
  export interface MasterSkill { key: string; title: string; gloss?: string; basic: boolean; placements: Placement[] }
  export interface MasterTopic { key: string; title: string; strand: StrandKey; emoji: string; needs: string[]; skills: MasterSkill[]; notes?: string[] }
  export interface MasterTree {
    format: 'meabeclick.master-tree'; formatVersion: 1; version: number;
    reviewed: { by: string; date: string } | null;                 // date YYYY-MM-DD
    strands: { key: StrandKey; title: string }[]; topics: MasterTopic[];
  }
  export const STRANDS: readonly { key: StrandKey; title: string }[];  // the five, in the order above
  export const PLACEHOLDER_EMOJI = '❔';
  export function topicMinGrade(topic: MasterTopic): number;         // min grade over all skill placements
  ```
- Produces (in `validate.ts`):
  ```ts
  export function validateMasterTree(raw: unknown, opts?: { complete?: boolean }): string[]; // [] = valid
  export function findNeedsCycle(topics: MasterTopic[]): string[] | null;                 // e.g. ['a','b','a']
  ```

- [ ] **Step 1: Write the failing tests** in `tests/unit/tree/validate.test.mjs`, built on a `good()` fixture: strands = `STRANDS`, two topics `t.a` (strand `functions`, emoji `🌈`, needs `['t.b']`, one skill `t.a.s1` basic false placements `[{grade:10, level:4}]`) and `t.b` (strand `algebra`, emoji `🧩`, needs `[]`, skill `t.b.s1` basic true placements `[{grade:9}]`), `reviewed: null`, version 1. Each test bends one thing:
  - `a well-formed tree has no errors` → `validateMasterTree(good())` deep-equals `[]`.
  - `keys are unique across topics and skills` → rename skill `t.b.s1` to `t.a` → an error matching `/duplicate key t\.a/`.
  - `a key must be lowercase ascii` → topic key `'T A'` → error matching `/key/`.
  - `needs must name an existing topic, never itself` → needs `['t.zz']` → `/unknown topic t\.zz/`; needs `['t.a']` on `t.a` → `/needs itself/`.
  - `a needs cycle is reported with its path` → `t.b.needs = ['t.a']` → errors include `'needs cycle: t.a → t.b → t.a'`.
  - `grades 10-12 need a level; lower grades must not have one` → `{grade:11}` → `/level/`; `{grade:8, level:4}` → `/level/`; `{grade:13}` → `/grade/`.
  - `strands must be exactly the five` → drop `data` → `/strands/`.
  - `complete mode rejects placeholders and notes` → emoji `'❔'` → no error by default, `/emoji/` with `{complete:true}`; `notes: ['x']` → `/notes/` only with `{complete:true}`.
  - `reviewed must be null or by+date` → `{by:'', date:'2026-1-1'}` → `/reviewed/`.
  - `findNeedsCycle returns null for a DAG` → `findNeedsCycle(good().topics)` is `null`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/unit/tree/validate.test.mjs`
Expected: FAIL — cannot find module `frontend/lib/tree/validate.ts`.

- [ ] **Step 3: Implement `master.ts` and `validate.ts`.** Validation collects every error (does not stop at the first), in the style of today's `validateTemplate` (`src/lib/server/plans/templates.ts`). Additional rules beyond the tests: `skills` non-empty per topic; `basic` must be boolean; no duplicate placement within a skill; `needs` without duplicates; in complete mode every strand has at least one topic. `findNeedsCycle` is a DFS with white/grey/black marks over topics in key order; it returns the first cycle found as the path from the repeated topic back to itself.

- [ ] **Step 4: Run to verify pass**

Run: `node --test tests/unit/tree/validate.test.mjs && npm --prefix frontend run check`
Expected: all tests PASS; type check exits 0.

- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/tree/master.ts frontend/lib/tree/validate.ts tests/unit/tree/validate.test.mjs
git commit -m "Master tree format and validator" -- frontend/lib/tree/master.ts frontend/lib/tree/validate.ts tests/unit/tree/validate.test.mjs
```

---

### Task 2: Merge today's nine templates into a draft

**Files:**
- Create: `scripts/tree/merge.ts`
- Create: `scripts/tree/merge-templates.mjs` (CLI)
- Create: `templates/tree/master-tree.json` (generated, committed)
- Test: `tests/unit/tree/merge.test.mjs`

**Interfaces:**
- Consumes: `MasterTree`, `MasterTopic`, `STRANDS`, `PLACEHOLDER_EMOJI` (Task 1); `validateMasterTree` (Task 1); the template JSON shape in `src/lib/server/plans/templates.ts` (`PlanTemplate`: `topics[].branches[].skills[]` with `key`, `title`, `gloss?`, `requires?`, `foundationRequires?`; `curriculum.placements[]` with `grade` label and `skillKeys`).
- Produces:
  ```ts
  export interface MergeReport { topicCount: number; skillCount: number; notes: string[] }
  export function mergeTemplates(templates: unknown[]): { tree: MasterTree; report: MergeReport };
  ```
  CLI: `node scripts/tree/merge-templates.mjs` reads `templates/plans/*.json`, writes `templates/tree/master-tree.json` (2-space JSON, trailing newline), prints the report, exits 1 if `validateMasterTree(tree)` (non-complete mode) returns errors.

Merge rules (the decisions this task encodes):
- **Prefix** per template id → key prefix: `math-1-2`→`g1-2`, `math-3-4`→`g3-4`, `math-5-6`→`g5-6`, `math-7`→`g7`, `math-8`→`g8`, `math-9`→`g9`, `math-3u`/`math-4u`/`math-5u`→`hs`. Topic key = `<prefix>.<branch key>`; skill key = `<prefix>.<skill key>`.
- **One topic per template branch.** For `hs`, the same branch key across 3/4/5 יח"ל is one topic and the same skill key is one skill. Title precedence `math-4u`, then `math-5u`, then `math-3u`; a different title in a later template adds the note `title in <template id>: "<title>"` to that topic (skill title conflicts note on the parent topic as `skill <key> title in <template id>: "<title>"`).
- **Placements** from `curriculum.placements` grade labels: `כיתה א–ב`→1 and 2, `כיתה ג–ד`→3 and 4, `כיתה ה–ו`→5 and 6, `כיתה ז`→7, `כיתה ח`→8, `כיתה ט`→9, `כיתה י`→10, `כיתה יא`→11, `כיתה יב`→12. For `hs`, each placement carries the template's level (`3u`→3, `4u`→4, `5u`→5); placements are unioned across levels and sorted by grade then level.
- **Strand** from the template's top-level topic key: `num`, `frac`→`numbers`; `alg`, `seq`, `complex`→`algebra`; `models`, `func`, `calc`, `integral`→`functions`; `geo`, `trig`, `analytic`, `space`→`geometry`; `data`, `stats`, `prob`→`data`. An unmapped key throws `unmapped strand for <template id>:<key>`.
- **Needs:** a skill's `requires` entry whose skill lives in another topic adds that topic to `needs`; requires inside the same topic are dropped. A `foundationRequires` entry `"<template id>:<skill key>"` adds the topic holding the prefixed skill; if none exists, note `foundation ref not found: <entry>`. Needs are deduplicated, self-links dropped, sorted.
- `emoji` = `PLACEHOLDER_EMOJI`, `basic` = `false`, `gloss` kept, `version` = 1, `reviewed` = `null`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/tree/merge.test.mjs` using small inline template fixtures shaped like `templates/plans/*.json`:
  - `branches become topics with prefixed keys` → a `math-7` fixture with branch `alg.eq` → topic `g7.alg.eq`, strand `algebra`, emoji `❔`, skill keys prefixed `g7.`.
  - `HS levels merge into one topic with leveled placements` → the same branch and skill in `math-4u` (placed `כיתה י`) and `math-5u` (placed `כיתה יא`) → one topic `hs.<branch>`, the skill's placements deep-equal `[{grade:10, level:4}, {grade:11, level:5}]`.
  - `conflicting HS titles leave a note` → 4u title "א", 5u title "ב" → topic title "א", notes include `title in math-5u: "ב"`.
  - `cross-topic requires become needs; same-topic requires do not` → expected `needs` arrays exactly.
  - `a dangling foundation ref becomes a topic note` → `foundationRequires: ['math-9:nope']` → notes include `foundation ref not found: math-9:nope`, no throw.
  - `merge keeps every template skill exactly once` → **run on the real files** (`templates/plans/*.json`, read with `fs`): the set of output skill keys equals the set of prefixed input skill keys (HS keys deduplicated), and no output key repeats.
  - `the real merge validates (draft mode)` → `validateMasterTree(tree)` deep-equals `[]`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/unit/tree/merge.test.mjs`
Expected: FAIL — cannot find module `scripts/tree/merge.ts`.

- [ ] **Step 3: Implement `mergeTemplates` and the CLI** per the rules above. Topics in output order: by strand order in `STRANDS`, then `topicMinGrade`, then key.

- [ ] **Step 4: Run tests, then generate the draft**

Run: `node --test tests/unit/tree/merge.test.mjs && node scripts/tree/merge-templates.mjs`
Expected: tests PASS; the CLI prints **91 topics and 253 skills** (counted from `origin/main` on 2026-12-19: 119 template branches and 326 template skills before HS deduplication; no HS skill key sits in two branches) and its notes, and exits 0. If a needs cycle is reported, record it — Task 3 resolves it.

- [ ] **Step 5: Commit**

```bash
git add -- scripts/tree/merge.ts scripts/tree/merge-templates.mjs templates/tree/master-tree.json tests/unit/tree/merge.test.mjs
git commit -m "Merge the nine plan templates into a draft master tree" -- scripts/tree/merge.ts scripts/tree/merge-templates.mjs templates/tree/master-tree.json tests/unit/tree/merge.test.mjs
```

---

### Task 3: Content pass — complete the draft

This is curriculum content work on `templates/tree/master-tree.json`, done by hand (or by the implementing agent) and judged at sign-off. After this task the merge script is not re-run; the file is the source.

**Files:**
- Modify: `templates/tree/master-tree.json`
- Test: `tests/unit/tree/master-tree-content.test.mjs`

**Interfaces:**
- Consumes: `validateMasterTree` (Task 1), `mergeTemplates` (Task 2, to compute the expected skill keys).

Content rules:
- **Emoji:** every topic gets one emoji a 13-year-old reads at a glance as the topic (e.g. 🍕 fractions, 🌈 quadratic function, 📐 trigonometry, 🎲 probability). No emoji repeats within a strand.
- **`basic`:** `true` only for skills shallow enough for a short auto-generated game (a fact or a one-step procedure: e.g. adding signed numbers, simplifying a fraction, reading a value off a graph). Multi-step reasoning, proofs and word problems stay `false`. Every strand with grades ≤ 9 should have some `basic` skills.
- **Missing needs:** add the cross-grade and cross-strand links a tutor would expect but the templates lack (e.g. middle-school linear equations need elementary fractions; HS quadratic functions need grade-9 quadratic equations). Never add a link that creates a cycle.
- **Notes:** resolve every merge note (choose the title, fix or drop the dangling ref) and delete the `notes` field.
- **Strands:** move a topic to another strand only when the merge's mapping is clearly wrong for it; record nothing else.
- Skills may be added only when a needs link requires a missing foundation; none are removed.

- [ ] **Step 1: Write the failing test** `tests/unit/tree/master-tree-content.test.mjs`:
  - `the committed master tree is complete` → reading `templates/tree/master-tree.json`, `validateMasterTree(tree, {complete: true})` deep-equals `[]`.
  - `no template skill went missing` → every skill key produced by `mergeTemplates` on `templates/plans/*.json` exists in the committed file.
  - `every strand has basic skills below grade 10` → for each of `numbers`, `algebra`, `functions`, `geometry`, `data`: at least one skill with `basic: true` and a placement with `grade <= 9`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/unit/tree/master-tree-content.test.mjs`
Expected: FAIL — errors about placeholder emoji and notes.

- [ ] **Step 3: Edit `templates/tree/master-tree.json`** per the content rules.

- [ ] **Step 4: Run to verify pass**

Run: `node --test tests/unit/tree/`
Expected: all tree tests PASS.

- [ ] **Step 5: Commit**

```bash
git add -- templates/tree/master-tree.json tests/unit/tree/master-tree-content.test.mjs
git commit -m "Complete the master tree: emoji, basic skills, needs, resolved notes" -- templates/tree/master-tree.json tests/unit/tree/master-tree-content.test.mjs
```

---

### Task 4: Unfold a strand into a strict display tree

**Files:**
- Create: `frontend/lib/tree/unfold.ts`
- Test: `tests/unit/tree/unfold.test.mjs`

**Interfaces:**
- Consumes: `MasterTree`, `StrandKey`, `topicMinGrade` (Task 1).
- Produces:
  ```ts
  export interface DisplayNode { topicKey: string; copy: boolean; children: DisplayNode[] }
  export function unfoldStrand(tree: MasterTree, strand: StrandKey): DisplayNode[];  // the strand's roots
  ```

Algorithm (spec "The tree on screen"; fixes the order the spec leaves open):
- Roots: the strand's topics that no topic **in the same strand** needs.
- Order roots and every node's children by `topicMinGrade` descending, then key ascending (advanced first).
- Depth-first from each root in order. Visiting topic `t`: if `t.strand === strand` and `t` was not yet visited as main → a main node (`copy: false`) whose children are `t.needs` visited the same way. Otherwise → a copy (`copy: true`, `children: []`). Cross-strand needs are therefore always copies.

- [ ] **Step 1: Write the failing tests** in `tests/unit/tree/unfold.test.mjs`:
  - `shared needs unfold once and fold elsewhere` → fixture in strand `functions`: `A` (grade 11) needs `[B, C]`; `B` (grade 10) needs `[D]`; `C` (grade 10) needs `[B]`; `D` in strand `algebra` (grade 9). `unfoldStrand(tree, 'functions')` deep-equals
    `[{topicKey:'A',copy:false,children:[{topicKey:'B',copy:false,children:[{topicKey:'D',copy:true,children:[]}]},{topicKey:'C',copy:false,children:[{topicKey:'B',copy:true,children:[]}]}]}]`.
  - `every strand topic is main exactly once` → on the committed `templates/tree/master-tree.json`, for each strand the count of `copy:false` nodes equals the number of topics in that strand, and no topic key is main twice.
  - `a strand with no topics unfolds to nothing` → `[]`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/unit/tree/unfold.test.mjs`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement `unfoldStrand`.**

- [ ] **Step 4: Run to verify pass**

Run: `node --test tests/unit/tree/unfold.test.mjs && npm --prefix frontend run check`
Expected: PASS; type check exits 0.

- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/tree/unfold.ts tests/unit/tree/unfold.test.mjs
git commit -m "Unfold a strand into a strict tree with copies" -- frontend/lib/tree/unfold.ts tests/unit/tree/unfold.test.mjs
```

---

### Task 5: Review page

**Files:**
- Create: `scripts/tree/review-page.ts`
- Create: `scripts/tree/review-page.mjs` (CLI)
- Test: `tests/unit/tree/review-page.test.mjs`

**Interfaces:**
- Consumes: `MasterTree`, `STRANDS` (Task 1); `unfoldStrand` (Task 4).
- Produces: `export function renderReviewPage(tree: MasterTree): string` — a complete `<!DOCTYPE html>` document, `lang="he" dir="rtl"`, inline CSS only, light and dark readable. CLI: `node scripts/tree/review-page.mjs <out.html>` renders the committed tree.

Page content, per strand in `STRANDS` order:
- The unfolded tree as nested lists: each node shows emoji, title and its grade range (e.g. `כיתה ט–י`); a copy shows 🔗 and links to the main node's anchor. Each main node has `id="topic-<key>"` and every node `data-topic="<key>"`.
- Under each main node, its detail: skills (title; placements as `כיתה י · 4 יח״ל` or `כיתה ז`; a ✓ when `basic`), the needs list with links, any remaining notes.
- A header with the tree's version, topic and skill counts, and how to request changes: "סמנו מה לשנות והחזירו ל-Lior".

- [ ] **Step 1: Write the failing tests** in `tests/unit/tree/review-page.test.mjs`:
  - `every topic appears with an anchor` → on the committed tree, the HTML contains `id="topic-<key>"` for every topic key.
  - `titles are HTML-escaped` → fixture topic title `יח"ל <b>&` → the output contains `יח&quot;ל &lt;b&gt;&amp;` and does not contain `<b>&`.
  - `copies link to their main node` → on the Task 4 fixture, the copy of `B` renders an `href="#topic-B"`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/unit/tree/review-page.test.mjs`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement `renderReviewPage` and the CLI.**

- [ ] **Step 4: Run, then render**

Run: `node --test tests/unit/tree/ && node scripts/tree/review-page.mjs "$SCRATCHPAD/master-tree-review.html"` (any scratch path outside the repo)
Expected: PASS; the file opens in a browser and shows all five strands.

- [ ] **Step 5: Commit**

```bash
git add -- scripts/tree/review-page.ts scripts/tree/review-page.mjs tests/unit/tree/review-page.test.mjs
git commit -m "Review page for the master tree" -- scripts/tree/review-page.ts scripts/tree/review-page.mjs tests/unit/tree/review-page.test.mjs
```

---

### Task 6: Review and sign-off (human gate)

**Files:**
- Modify: `templates/tree/master-tree.json`
- Modify: `tests/unit/tree/master-tree-content.test.mjs`

- [ ] **Step 1: Publish the review page** rendered in Task 5 as a **private** artifact and send Lior the link. Say what to check: topic names and emoji, which strand each topic sits in, the needs links, the grade and level of each skill, the ✓ `basic` marks.
- [ ] **Step 2: Apply each requested change** to `templates/tree/master-tree.json`; after every round run `node --test tests/unit/tree/` (expected: PASS) and republish the same artifact.
- [ ] **Step 3: Record the sign-off** once Lior (or Nikol, with Lior's word) approves: set `"reviewed": { "by": "<name>", "date": "<YYYY-MM-DD>" }`, and add to the content test:
  - `the master tree is signed off` → `tree.reviewed` is not `null`.
- [ ] **Step 4: Verify**

Run: `node --test tests/unit/tree/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- templates/tree/master-tree.json tests/unit/tree/master-tree-content.test.mjs
git commit -m "Sign off the master tree" -- templates/tree/master-tree.json tests/unit/tree/master-tree-content.test.mjs
```
