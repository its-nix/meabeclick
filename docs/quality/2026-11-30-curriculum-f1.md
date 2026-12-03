# F1 curriculum mapping and selection handoff

2026-11-30. Acceptance audit F1 only. Base `48537a3` (latest origin/main at inspection).
Inspected #165 at `2d3da12da4eca0872a7f4c8bb16d8b06ba68eb8a`: no curriculum/template differences to reuse,
no PR review comments. Its richer preparation evidence still needs the preparation owner's integration.
This change does not modify booking, questionnaire UI, authoring, publication or customer records.

## Evidence and limits

All nine existing templates now carry structured `curriculum` data for תשפ״ז:
source IDs, reachable official PDF URLs, downloaded SHA-256, page counts,
grade/topic placement with stable skill keys, cited PDF pages and reading evidence.
Every existing skill is mapped; no skill/title/path or existing prerequisite is removed.
Versions advance once. `reviewed: null` remains null: source verification is not human teaching approval.
The grades remain the existing booking choices, including paired elementary bands.
These bands do not assert that every skill is taught in both constituent grades.

The new `foundationRequires` edges are pedagogical diagnostic suggestions grounded in the
lower-grade topic coverage, **not an official Ministry prerequisite graph**. They write no
plan nodes/events and do not turn unassessed skills into gaps or mastery.
Existing manual attachment and status-history behavior remains unchanged.

The grade map describes topic placement and selected annual restrictions, not an executable
transcription of every Ministry subtopic/exception. `not-flagged` means no restriction recorded
for that stable skill; it must never be displayed as a guarantee that every variant is examinable.
Partially excluded skills retain their allowed content (for example averages when quartiles are excluded).
The full restriction notes/source must reach preparation before exam-specific work is chosen.

## Primary-source mapping evidence

Links below were downloaded directly as `%PDF-` with HTTP 200 on 2026-11-30.
Full hashes and page counts are in each template's `curriculum.sources`.
PDF text was read and representative grade tables rendered/visually checked; formulas
were not reconstructed from extraction. Existing research IDs S7/S8/S9/S6 remain stable;
S20/S21/S25 are qualified by grade to distinguish their existing multiple documents.

| Existing template | Primary source and content/page evidence |
|---|---|
| math-1-2 | [Grade 1 new curriculum, S30](https://meyda.education.gov.il/files/Mazkirut_Pedagogit/math/primary-school/math2023/Newprogramgrade1.pdf), pp. 1–13: numbers to 100, addition/subtraction, shapes, length, time. [Grade 2, S31](https://meyda.education.gov.il/files/Mazkirut_Pedagogit/math/primary-school/math2023/Newprogramgrade2.pdf), pp. 1–18: place value, multiplication/division, elementary fractions, measurement/data. |
| math-3-4 | [Grade 3 new curriculum, S32](https://meyda.education.gov.il/files/Mazkirut_Pedagogit/math/primary-school/math2023/Newprogramgrade3.pdf), pp. 1–19; [grade 4 2006 curriculum, S33](https://meyda.education.gov.il/files/mazkirut_pedagogit/matematika/tochnyotlemud/kita4.pdf), pp. 1–22. Decimal operations, fractions, geometry and measurement; retains the mixed rollout. |
| math-5-6 | [Grade 5, S25-5](https://meyda.education.gov.il/files/mazkirut_pedagogit/matematika/tochnyotlemud/kita5.pdf), PDF pp. 1–20 (printed 97–116); [grade 6, S25-6](https://meyda.education.gov.il/files/mazkirut_pedagogit/matematika/tochnyotlemud/kita6.pdf), PDF pp. 1–24 (printed 117–140). Fractions/decimals, percentages, data and geometry. New grade-5/6 curricula are not presumed in force. |
| math-7 | [Annual grade-7 plan, S20-7](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativat-Beynayim/tashpaz/prisa_7.pdf), pp. 1–4: updated program, signed numbers, coordinates, expressions/equations, geometry. |
| math-8 | [Annual grade-8 plan, S20-8](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativat-Beynayim/tashpaz/prisa_8.pdf), pp. 1–4: explicitly transitional program; ratio, linear functions, equations and triangle geometry. |
| math-9 | [Regular grade-9 plan, S21-9A](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativat-Beynayim/tashpaz/prisa_9A.pdf), pp. 1–8: algebra, quadratics, geometry and probability. Does not automatically substitute the reduced 9B program. |
| math-3u | [Annual 3-unit sequence, S7](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/3-points-tashpaz.pdf): grade 10 pp. 1–2 (35173), grade 11 pp. 3–4 (35371, including grade-10 revision), grade 12 p. 5 (35372: normal/z-score, quadratic/linear programming, spatial/analytic geometry). No calculus. |
| math-4u | [Annual 4-unit sequence, S8](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/4-points-tashpaz.pdf): grade 10 pp. 1–3; grade 11 pp. 4–5 (35471: normal/regression, rational calculus, circle/integration); grade 12 pp. 6–8 (35472: vectors/space, sequences, exp/log calculus). |
| math-5u | [Annual 5-unit sequence, S9](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/5-points-tashpaz.pdf): grade 10 pp. 1–3; grade 11 pp. 4–5 (deeper/trig calculus, sequences/induction, probability, integration); grade 12 pp. 6–7 (analytic conics, vectors/space, complex and exp/log calculus). |

Elementary annual reference: [S26, teaching organization תשפ״ז](https://meyda.education.gov.il/files/Mazkirut_Pedagogit/math/primary-school/math2025/teaching_organization_tashpaz.pdf),
pp. 1–6 grades 1–2, pp. 7–15 grades 3–4, pp. 16–23 grades 5–6.

The audit's exact 4-unit S8 link still returned a Ministry error page via web fetch,
while a direct download returned a genuine **8-page** PDF, SHA-256
`4f38f3f790169ab0f3c84fb6fee57d170bcdddd99afc8ab9551805a93feea68c`.
This discrepancy is recorded rather than silently calling the URL permanently repaired.
The template's display-source string now also gives directly reachable grade-specific fallbacks:
[grade 10, S11](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/new-curriculum/10th-4-yachal-22.pdf),
[grade 11, S13](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/new-curriculum/curriculum-4units.pdf),
[grade-12 exp/log, S15](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/new-curriculum/dif-4yachal-12.pdf),
[sequences, S34](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/new-curriculum/sdarot-4units.pdf),
[space/vectors, S35](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/new-curriculum/geo-vector-4y-12.pdf).

[S6 annual exclusions](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/Topics-not-be-taught-in-Tashpaz.pdf)
was read: p. 1 = 3u, p. 2 = 4u, p. 3 = 5u. It names both grade-10 172/173.
The annual sequence names 35173. Assessment-mode distinction remains unverified;
existing compatible questionnaire IDs 35172/35173 are preserved.

## Exact integration contract

Exports live in the **existing** `src/lib/server/plans/templates.ts`:

```ts
curriculumForLevel({
  level: string | null,
  units?: string | null,          // '3' | '4' | '5'; null retains all possible tracks
  questionnaire?: string | null // optional exam focus; never inferred from grade
})
// Array of { templateId, templateVersion, schoolYear, checkedAt,
// source: 'curriculum', questionnaires: string[], skills: Array<{
//   key, ref: '<templateId>:<skillKey>', title,
//   examScope: 'curriculum' | 'not-flagged' | 'restricted' | 'excluded',
//   restriction: CurriculumRestriction | null,
//   citations: Array<{id,url,documentSha256,pageCount,pages,evidence}>
// }> }

selectPrerequisiteDiagnostics({
  templateId: string,
  skillKeys: string[],
  statuses?: Partial<Record<string, SkillStatus>> // keys MUST be qualified refs
})
// Array<PrerequisiteDiagnostic>: ref, templateId, skillKey, title, status,
// kind ('confirmed-gap' | 'unassessed' | 'in-progress'),
// source: 'curriculum-prerequisite', targetRefs: string[], depth: number
```

Level selection uses existing exact booking grade labels, including `כיתה א–ב`,
`כיתה ג–ד`, `כיתה ה–ו`; unknown level returns no mapping. Units do not affect elementary/middle school.
Grade 10 has no bagrut questionnaire for 4u/5u; grade 11/12 questionnaires are returned separately.
A supplied questionnaire may focus earlier-grade topics for exam revision; it does not change topic placement.
Earlier-grade revision skills are accessed by their original template/key, never renamed into the current year.

Diagnostics traverse existing `requires` plus strictly earlier-grade/same-subject foundation links.
They deduplicate by ref and rank confirmed gaps first, then unassessed, then in-progress,
with depth/ref tie breaks. `needs_review` alone means confirmed gap; missing/not_checked means
unassessed; started/guided means in-progress; with_help/independent satisfies and stops traversal.
They return all candidates; Q1 chooses a bounded question set. Merely reading/walking these
candidates does not attach foundations, write status events or prove readiness.

For plan-node history, retain a key already qualified as a foundation ref; otherwise prefix
with the saved plan's template ID. Resolve statuses from scoped effective status events,
including corrections. Do not substitute coverage, attendance, submission or game completion.
Only pass visible, enrollment-owned selected targets and relevant history. Do not supply
all grade skills as a claimed lesson goal or assess all of them on every booking.

The existing `src/lib/server/lesson/official-questions.ts` now exports:

```ts
selectOfficialQuestionIds({
  programme: string, level: string | null, skillKeys: string[],
  format: 'visual' | 'numeric', previousSourceIds?: string[]
}): string[]
```

Explicit stable-skill links, no fuzzy matching. Catalogue IDs/records/hashes/labels are unchanged.
Normal-distribution visual source `moe-2025a-35372-3` is selected for math-3u grade 12
and normal-curve/z-score/comparison skills. Adapted integral `moe-2025b-35571-1c2`
can be selected for math-5u grade 11/12 definite-integral numeric generation.
Visual authoring rejects that integral record because it lacks per-part answers;
numeric authoring rejects the visual-only multipart normal question.
Both original PDF downloads returned 200 and matched their existing pinned document hashes.
Previously used source IDs are omitted when known. Missing old history remains incomplete evidence,
not proof that a question has never been used. An empty match permits clearly labelled original
practice; it never fabricates an official 4u or elementary question.

Curriculum research IDs such as S8 identify evidence documents. They must **not** be passed
as `sourceIds` to question authoring. Only the returned `moe-*` IDs are question identities.
Use existing `officialQuestion(id)`/`sourceCaption(id)` when serializing provenance;
private answer keys must remain in the existing private authoring boundary.

## Acceptance and prerequisites

Cherry-pick the focused commit onto current main or the existing #165 integration;
no whole-PR integration or migration is needed. Q1 owner must call selection using
authorized grade/track and visible stable targets, bind generated diagnostic questions/answers
to the booking, and preserve provenance. P1/P2 owner must serialize the selected curriculum,
restrictions, diagnostic states and supported source IDs into context/hash, then pass source IDs
to the existing generator. The helpers alone do not establish that this has happened.

Source availability/content mapping is read-only external evidence. Unit/SQLite tests are
regression evidence only. F1's actual learner-appropriate generated output remains unverified:
Q1/P1/P2 integration, usable real Codex quota, real lesson/reviewer execution, Google artifact
inspection and explicit human artifact approval are still required. No deployment, publication,
customer-data migration, approval, or externally delivered message was performed here.

## Verification commands and results

Run on Node v26.8.1 after `npm ci` (locked dependencies; no dependency/lockfile changes):

```sh
node --test tests/unit/curriculum-selection.test.mjs
# 8 passed, 0 failed. Initial mapping/selector reproduction failed before implementation;
# missing official selector failed before implementation; shortest-path regression failed 3 !== 2 before correction.

node --test tests/unit/plan*.test.mjs tests/unit/elementary-plan.test.mjs tests/unit/middle-school-plans.test.mjs tests/unit/curriculum-selection.test.mjs tests/unit/official-questions.test.mjs tests/unit/native-preparation-brief.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/native-results.test.mjs tests/unit/visual-generation.test.mjs
# 188 passed, 0 failed, 0 skipped; exit 0.

npm run build
# Exit 0, adapter-node complete.

npm run check:ci
# Exit 0, 3 warnings at the existing baseline.

git diff --check
# Exit 0.
```

A direct origin/main-vs-working-template comparison also confirmed all **326** existing skills
across nine templates retain IDs, parent paths, titles, glosses and intra-template prerequisites;
all original foundation edges remain. Existing SQLite foundation tests verify no overwritten nodes/events/history.
An initial shared-node_modules type-check resolved generated types against another checkout and failed;
a fresh local `npm ci` eliminated that setup problem. The full suite/CI Node-22 matrix and browser/live
journeys were not run; no UI or route was edited. Fresh local results above are not live acceptance.


## Independent-review corrections

The independent reviewer rejected the initial projection: a 35571 revision query returned 35572 complex-number topics; root-integral restrictions did not reach definite integrals; restriction source S6 did not resolve in selected citations. Coordinator reproduced the failures and added regression coverage before fixing them.

Explicit questionnaire focus now selects that questionnaire's placements across teaching years, plus the template's earlier foundation placements. Earlier foundations without exam-specific placement retain `examScope: curriculum`; this is not a claim of exam applicability. Current-grade-only selection remains unchanged without an exam focus. The projection also returns `restrictions` with resolved citations and `restrictionCoverage: partial`, so unlisted variants remain unknown. Each directly mapped restriction carries its source URL/hash/pages in skill citations. No skill identity or teaching-grade placement changed.

Coordinator downloaded S6 directly, verified SHA-256 d680d4ea37741a5a19314d57757ecdc880161f793d601ada2cb2303ab12d3503, and inspected rendered pages 2–3. These exclude the specified economic/numerical/spatial optimization contexts (and physics/integral contexts for five units), and root integrals. Restrictions now cover the affected existing extrema skills and definite integrals. The mapping remains explicitly partial; it does not certify all exam subtopics.

Fresh coordinator checks: `node --test tests/unit/curriculum-selection.test.mjs <private-evidence-path> tests/unit/plan*.test.mjs tests/unit/official-questions.test.mjs` — 147 passed, 0 failed; the independent review's three failing probes now pass. `npm run check:ci` — passed with three baseline warnings. `git diff --check` — passed. New tests failed before the correction. No Google artifacts or learner data changed; amended diff awaits independent re-review.

Second independent review found an omitted 35371 revision mapping. Direct retrieval and visual inspection of S7 page 4 confirm that 35371 includes grade-10 and grade-11 topics. The grade-10 placement now explicitly cites page 4 and includes 35371; its tiling exclusion remains questionnaire-specific. Focused selection reports only the requested exam identity; grade-only skill selection is unchanged. A regression failed before this correction and passes afterward.
