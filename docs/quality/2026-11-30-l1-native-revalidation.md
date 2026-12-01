# L1 native revalidation — 2026-11-30

Source / simulated regression closure only. The authoritative acceptance baseline
is `<private-evidence-path>`, read in full (524 lines).
Audit L1 criteria remain binding. Live R1 is not closed.

## Baselines and integration

- Work started at parent `a81f693`, on an isolated implementation branch.
- Fetched and inspected `origin/main` at `1ef3515199420271a4b13368975601aaae7ce4bd`.
- Inspected #165 head `2d3da12da4eca0872a7f4c8bb16d8b06ba68eb8a` and #165/#178
  GitHub comments/reviews (empty responses), plus the supplied independent findings.
- Inspected the cited full L1/H1 candidate `d2c30fe5d620cd9d1ac98293754796a3004ce781`
  and the two supplied scratch reproductions. No competing integration PR.

Prerequisite source commits and their local applied equivalents, in order:

| Existing source | Applied equivalent |
|---|---|
| `b62c915` | `dea8de8` |
| `a239347` | `e0a882b` |
| `aa764b8` | `761a81e` |
| `6d7a619` | `e43270d` |
| `01b4b93` | `452b416` |
| `988245d` | `9545f81` |
| `a64fb27` / `d2c30fe` final delta | `af511d0` |

Apply the final focused fix on top of equivalent L1/H1 prerequisites and the
parent's P1/P2 work. Do not replay prerequisites already integrated equivalently.
The parent subsequently added visibility correction `7ef7dca`. Its preparation
changes are intentionally not duplicated here. The L1 review paragraph is a
separate line from its hidden-target/prerequisite exclusion sentence. Preserve
BOTH that sentence and the L1 paragraph when integrating, preserve the parent's
authoring-rule exclusion sentence, then regenerate both manifests on the combined
source (`node scripts/native-authoring-manifest.mjs` and
`node scripts/native-renderer-manifest.mjs`). Both manifest checks pass on this
implementation commit's exact source.

The final fix also orders migration 067 before 068; it preserves 065 report,
066 questionnaire, 067 feedback hold and 068 coverage practice identities. No
new migration, dependency, architecture, stable-skill mapping or plan data.

## Defects and regression evidence

1. **Edited replacement bypass:** A-only reviewed replacement is edited to contain
   untaught B; renewing only the live token previously exposed one homework Doc.
   Fresh actual-Doc snapshot/PDF review now sees B, retains the failed finding and
   blocks delivery. Corrected A gets a fresh pass and then waits for a later exact
   human approval. Same Doc and original receipt/bundle history survive. Quota,
   revision changes during capture/review/approval, edits after approval, and
   legacy approvals without native evidence retain a recoverable private review.
2. **Diagnostic relabelling bypass:** explicit selection with no taught coverage
   previously exposed two ordinary game files without a candidate. It now
   generates new guided questions, renders/reviews them, captures native evidence
   and waits for human approval. Deterministic guards reject unchanged ordinary
   questions, missing relevant diagnostic questions and missing support. Suitable
   taught exercises retain IDs, including when a newly selected diagnostic is
   appended. Report coverage stays false and the report filing count stays one.

The original partial-coverage and legitimate Doc-edit tests retain their coverage
assertions and now supply fresh native snapshot/evidence/review boundaries.
The native PDF and model boundaries in these tests are synthetic doubles, not
real Google/model/human acceptance. Existing Google evidence tests exercise the
actual capture/readback code with substituted external boundaries.

## Commands and results

Runtime: local Node `26.8.1`; final checks use CI's Node `22.23.5` through
`npx --yes --package=node@22`. Dependencies installed from the existing lockfile
with `npm ci --ignore-scripts`; no dependency or lockfile changes.

Red, before fixing either reported defect:

```sh
node --test tests/unit/lesson-delivery.test.mjs
# 39 tests: 37 pass, 2 fail.
# Diagnostic ordinary games visible: actual 2, expected 0.
# Edited replacement homework visible: actual 1, expected 0.
```

Additional red loops reproduced missing mixed taught/diagnostic work, a stranded
post-approval edited candidate, and unsafe legacy approval without native evidence:

```sh
node --test --test-name-pattern='selecting a new diagnostic' tests/unit/lesson-delivery.test.mjs
node --test --test-name-pattern='renewed Doc token' tests/unit/lesson-delivery.test.mjs
node --test --test-name-pattern='legacy approvals' tests/unit/lesson-delivery.test.mjs
# Each failed at the intended assertion before its fix, then passed.
```

Final focused command:

```sh
npx --yes --package=node@22 node --test tests/unit/storage-inventory.test.mjs tests/unit/lesson-delivery.test.mjs tests/unit/learning-feedback-workflow.test.mjs tests/unit/learning-feedback-google.test.mjs tests/unit/learning-feedback-store.test.mjs tests/unit/learning-feedback-hold-migration.test.mjs tests/unit/homework-approval.test.mjs tests/unit/native-homework-share.test.mjs tests/unit/native-booking-authoring-context.test.mjs tests/unit/native-validation.test.mjs tests/unit/migrations.test.mjs
# 199 passed, 0 failed/skipped.
```

Other final verification commands:

```sh
node scripts/native-authoring-manifest.mjs --check
node scripts/native-renderer-manifest.mjs --check
npx --yes --package=node@22 npm run build
npx --yes --package=node@22 npm run check:ci
npx --yes --package=node@22 node --test tests/characterization/report-api.test.mjs tests/characterization/lesson-loop-integration.test.mjs
npx --yes --package=node@22 npm run test:report:browser
npm run test:pilot:browser
git diff --check
```

Build and typecheck pass (3 warnings at the existing ceiling). Report HTTP and
unchanged next-lesson integration: 16 passed. Report browser: desktop and phone
pass. Pilot browser: controls/replay/print, game fit at 390×700 and 360×640,
52 slide views / 21 activities, native player 17 images / 98 states and unchanged
fixture DB all pass. These are local synthetic journeys, not staging acceptance.

The final `npx --yes --package=node@22 npm test` run reports **2,051 tests:
2,022 passed, 12 failed, 17 skipped** (exit 1). Its remaining failures are
explicitly reported below; no full-suite green claim is made. The initial broad run exposed
an undeclared `native_practice_candidates` inventory entry and caught the legacy
approval test during development; both are corrected and pass in the final
focused command. The remaining 12 failures reproduce independently with:

```sh
npx --yes --package=node@22 node --test tests/unit/boot-checks.test.mjs tests/unit/connect-calendar.test.mjs tests/unit/health-alert-script.test.mjs
# 38 tests: 26 pass, 12 fail on this Mac.
```

Those three test files and their implementation scripts are unchanged from
`a81f693`. Boot fixtures invoke `/bin/true --version`, which is not runnable as
expected here; calendar/host-alert script assertions also fail. Their broader
host/environment causes were not changed or silently skipped.

## Changed files in the final fix

- `src/lib/server/native-learning/coverage-practice.ts`: diagnostic preparation,
  actual-Doc review lineage, approval invalidation/recovery.
- `src/lib/server/native-learning/delivery.ts`: diagnostic/reused-Doc preparation
  gates and pre-delivery invalidation.
- `src/lib/learning/deck/review-rules.ts`: current native artifact authority,
  taught/diagnostic provenance and pedagogical suitability rules.
- `src/routes/api/reports/+server.ts`: review-required outcome never delivers.
- `src/routes/app/report/[booking]/+page.server.ts` and `+page.svelte`: expose
  retained review findings and distinguish review retry from human approval.
- `scripts/native-authoring-manifest.mjs` and native-learning
  `authoring-manifest.json`: fingerprint the revised review/practice boundary.
- `src/lib/server/migrations/list.ts`: retain coordinated ascending order.
- `src/lib/server/storage-inventory.ts`: declare the existing practice table.
- `tests/unit/lesson-delivery.test.mjs`: red/green reproductions and recovery.
- `tests/unit/learning-feedback-workflow.test.mjs`: explicit synthetic horizon
  required by the parent preparation fence.
- This record and `docs/quality/learning-feedback.md`.

## Remaining external and human requirements

Configured staging model quota remains the known R1 blocker. No live model call,
real Google artifact correction, native conversion review, live student delivery,
real next-lesson generation or human teaching acceptance was manufactured. Actual
PDF capture requires the existing Google connection and Poppler; live generation
and fresh same-model review require usable configured quota. Artifact approval
and reusable-rule approval remain separate explicit human actions. No real
student data, prohibited student/pricing directories, outbound communications,
publication, deployment, main merge or NixOS provisioning was used.
