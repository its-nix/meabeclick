# Q1 follow-up: F1 questionnaire integration

This is a separate follow-up to immutable Q1 commit `6d490c3a15b48d959c6aba73ddf12e10dec473ea`. It is not an acceptance declaration. No preparation authoring, curriculum implementation/data, route, UI or migration is changed by the follow-up itself.

## Prerequisites and changed files

Apply F1 `5dc7d1957453fd32d9a2cd243108415535a5bf95` and its coordinator correction `69f2db34e647ea750d36ec002c455dc2312e3595` before this follow-up. Their equivalent cherry-picks in this branch are `af8d4d7` and `6d4e215`; they remain separate from this Q1 change. Do not apply both originals and equivalent cherry-picks.

Follow-up files:

- `src/lib/server/booking-questionnaire.ts`
- `tests/unit/booking-questionnaire.test.mjs`
- `tests/unit/booking-questionnaire-curriculum.test.mjs`
- `docs/quality/2026-11-30-q1-f1-integration.md`

## Behavior and stable preparation handoff

Q1 now calls the existing `curriculumForLevel` and `selectPrerequisiteDiagnostics` exports. A grade catalog authorizes placement; it never supplies every grade skill as a lesson goal. At most three targets are selected from exact keys/qualified refs/titles in booking/intake/plan focus/report context or visible exact-enrollment homework/game skill history. Explicit targets precede history-only candidates. Unknown targets remain unknown. Unknown-track mappings are not used to convert a saved plan into another track.

At most six curriculum prerequisites reach generation. Corrected visible plan statuses are qualified with the saved template ID unless already qualified foundation refs. Confirmed gaps are distinct from unassessed and in-progress candidates. Recorded gaps/progress are prioritized before wholly unassessed candidates. Hidden attached foundations are excluded rather than reintroduced as unknown diagnostic candidates. Selection writes no nodes, attachments or assessment events.

Only selected targets and prerequisite refs appear in curriculum context. Earlier-grade refs retain their original placement grades and citations. Amended F1 helper restrictions retain exact source URL/hash/pages/evidence and `restrictionCoverage: partial`. Restrictions apply to their named questionnaires; no exam focus is inferred from booking grade, and no unlisted variant or `not-flagged` state confirms exam eligibility. The complete selected notes are preserved; contexts over 64 KiB use deterministic fallback rather than silently truncating restrictions.

New questionnaire contract version 2 adds qualified `skillRef` binding. Numeric `skillId`, when present, must match that ref on a visible selected/relevant plan node. An unattached prerequisite uses its qualified ref and a null numeric ID. Forged/unselected refs are rejected. Existing cached v1 questions, receipts, answers and reader behavior remain unchanged.

Preparation consumes the unchanged `getBookingDiagnosticEvidence(bookingId, studentId)` reader. Its persisted `context` now includes `selectedTargets`, `curriculumDiagnostics`, selected `curriculum` restrictions/citations and the same evidence hash. Exact question refs and answers remain in the returned questionnaire/answers. Provenance remains `family-diagnostic`; answers never become mastery. The preparation owner owns refresh and P1/P2 prompt integration; this follow-up does not duplicate those edits.

## Regression and verification evidence

New cross-grade/selection tests failed before implementation. Further regressions reproduced hidden foundations being reintroduced as unassessed, comma-containing exact titles losing selection, missing partial-restriction metadata and unbounded serialized context. They pass after the focused corrections. The corrected-history fixture initially used a void-returning status writer as an event ID; it was corrected to read the actual appended event. A separate fixture initially reused an occupied slot; it now asserts that each history booking is successfully reserved.

The cross-grade test selects `math-4u:func.basics.linquad`, retains an attached `math-9:func.quad.graph` key, corrects an older status without overriding later evidence, then verifies the confirmed-gap ref reaches the actual questionnaire request, generated question, immutable answer row and existing preparation reader. It also checks that no plan events were written by questioning. Additional tests cover qualified unattached refs, wrong-track/unknown-level exclusion, exact-enrollment history, restrictions with S6 citations, v1 compatibility and context limits.

```sh
node --test tests/characterization/booking-questionnaire.test.mjs tests/characterization/booking-link-leak.test.mjs tests/characterization/enrollment-isolation.test.mjs tests/unit/booking-questionnaire.test.mjs tests/unit/booking-questionnaire-curriculum.test.mjs tests/unit/curriculum-selection.test.mjs tests/unit/plan-foundations.test.mjs tests/unit/booking-intake.test.mjs tests/unit/native-preparation-brief.test.mjs tests/unit/storage-inventory.test.mjs tests/unit/pr-qa-impact.test.mjs tests/unit/pr-qa-matrix.test.mjs tests/unit/migrations.test.mjs
# 139 passed, 0 failed, 0 skipped; exit 0.

npm run build
# Passed; adapter-node complete; exit 0.

npm run check:ci
# Passed; 3 existing baseline warnings; exit 0.

npx playwright test --config playwright.qa.config.mjs tests/qa/journeys.spec.mjs --grep 'public-booking: mobile questionnaire' --project chromium-phone
# 1 passed. Built app, synthetic data, missing fake Codex binary, 390x844.

git diff --check
# Passed.
```

A local locked `npm ci` replaced the previous shared dependency symlink without changing dependencies/lockfile. This resolved the initial Q1 type-check setup problem.

A real local Codex call during follow-up development returned version 2, model `gpt-5.6-terra`, `source: model`, `failure: null`, selecting the current four-unit target and the unattached `math-9:func.quad.graph` ref in separate questions. The amended F1 restriction metadata was subsequently tested through the real request-building path with substituted model responses. The real call is not a final amended-context live acceptance run, grading proof, or teaching approval. No deployed quota recovery or staging questionnaire journey is claimed.

## Coordinator-owned blockers — deliberately unresolved here

The independent review of initial Q1 found four blockers. Per coordinator instruction these remain for small corrections after this follow-up, avoiding concurrent edits:

1. **Migration collision:** initial Q1 migration 065 collides with #165's already-applied `report_material_authorizations` migration. Preserve deployed report migration 065. Allocate/register the questionnaire table migration safely; do not rename or overwrite the applied report identity. A stamped-065 database currently skips the questionnaire table.
2. **Grade authority:** saved intake grade currently overrides the authoritative booked enrollment level. This can affect the new F1 projection too. Coordinator must make booked enrollment grade authoritative; family intake must not authorize a different grade. No regression here requires the incorrect override.
3. **Unbooked homework:** current LEFT JOIN filtering omits valid unbooked homework linked to a visible skill in the exact enrollment. Coordinator must restore that scoped evidence without admitting another enrollment's work.
4. **Inequality validation:** the current angle-bracket filter rejects legitimate questions such as `x > 3`. Coordinator must distinguish math comparisons from executable markup without weakening validation.

Review probes supplied by the coordinator: `<private-evidence-path>`; scratch `<private-evidence-path>`. These independent blockers were not silently counted as fixed by passing focused tests. Their review remains against the immutable initial Q1 commit; this follow-up requires its own review afterward.

No PR, deployment, publication, message, payment, provisioning or human artifact/rule approval was performed. No private student/pricing directories, customer records or auth file contents were read. Live staging/model/quota and teaching acceptance remain external evidence gaps.


## Coordinator corrections after independent Q1 review

Four regressions were added and failed before fixing: an existing stamped report authorization migration 065 skipped questionnaire creation, saved family grade overrode the booking enrollment level, unbooked graded homework linked to the exact visible enrollment skill was omitted, and ordinary mathematical inequalities fell back as invalid output.

The unpublished questionnaire migration is now 066, preserving report authorization migration 065. Regression checks apply the two migrations in both orders and rerun them without losing either table. The booked enrollment grade is authoritative; conflicting family grade remains separately labelled familyReportedGrade. Unbooked homework is included only when its plan skill proves exact student/enrollment ownership and remains visible; unknown and other-enrollment scope are omitted. Plain-text comparisons are accepted while tag-like output, controls and links remain invalid and Svelte continues escaped rendering.

Fresh coordinator evidence: 39 questionnaire/curriculum/migration tests passed, zero failed; all four review regression cases failed before correction. Build and check:ci were rerun; evidence is recorded in the coordinator closure matrix. These are automated regression gates, not staging or human teaching acceptance. No deployed 065 questionnaire installation is claimed; the original candidate was not released.


## Ordinary booking input — coordinator closure

Independent preparation re-review found that Q1 still required exact plan-node input and omitted family goals. The coordinator shared the existing bounded affirmative goal matcher with questionnaire selection, normalized booked grade/track labels, and added catalog-backed qualified targets when no plan exists. No plan records, history or mastery statuses are invented. Existing hidden refs and ancestor visibility remain authoritative; incompatible saved tracks are not remapped. Negated/instruction-bearing whole statements cannot acquire a target by keyword rescue or fragment splitting. Exact stable refs/titles and legitimate scoped history remain supported.

The four original triggers and adversarial counterparts have a failing-before/passing-after regression. The real generation boundary's structured request receives the permitted refs and prerequisite states; exact booking answers retain that context. 128 focused questionnaire/preparation/job/curriculum checks pass. Independent re-review and real booking/model/artifact acceptance remain required.
