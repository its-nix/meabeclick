# Q1 acceptance closure evidence — 2026-11-30

Scope: audit B / Appendix B P1 B, with the shared D model-connectivity boundary. This implements the questionnaire only. It does not close automatic authoring C or approve teaching artifacts.

## Source and integration boundaries

Base: `48537a3` (latest `origin/main` at inspection). Inspected #165 at `2d3da12da4eca0872a7f4c8bb16d8b06ba68eb8a`, its booking/intake/preparation differences, and the related #180/#191 booking implementations and #192 review privacy changes. GitHub reported no PR review/comment records on those inspected PRs; #165 also had no inline review comments. The existing intake module is byte-identical between main and that integration head, so it is reused unchanged. Existing `planData`/`buildTree`, correction semantics, stable skill keys, `decodeCoverage`, intake persistence and Codex `engineBin`/`spawnAgent`/`newFence` are reused. No whole integration branch was imported.

Question generation is an explicit short step after a confirmed booking, on the successful booking screen or after known-email confirmation. Optional basic learning details are collapsed. The model asks 1–3 short Hebrew questions. Authoritative context includes exact enrollment/grade/track, booking request, saved intake, corrected visible plan statuses and prerequisite IDs, up to three reports, six homework/game records and two earlier answered diagnostics. Material URLs and private tutor comments are not submitted. Unassessed prerequisites, tutor judgments, family reports, submitted homework and game outcomes retain distinct provenance. Family answers never establish mastery.

Migration 065 adds one questionnaire row per booking, with exact evidence JSON/hash, model-requested name, questionnaire contract version, question wording, failure category and immutable answers/timestamps. Receipt hashes bind answers to the booking, evidence and exact displayed questionnaire. A durable claim permits only one model attempt per booking, with five attempts per account/hour and thirty globally/hour. Crashes, quota/auth/missing-engine/timeouts, bad model output and rate limits retain a usable deterministic fallback. Model completion cannot overwrite an answered fallback.

The existing Codex runtime supplies authentication. Each call uses a private ephemeral directory, stdin prompt, strict output schema, read-only sandbox, disabled shell/unified execution/web search and a 25-second deadline. No new dependency, credential store, scheduler or cross-track abstraction was added.

## Regression and execution evidence

The first new diagnostic-boundary tests failed 3/3 before implementation. A later exact preparation-reader test failed before the reader existed. Additional reproduced failures were an unregistered storage table, unmapped QA routes, malformed historical coverage throwing rather than remaining unknown, and cancelling an oversized request closing the socket instead of delivering HTTP 413. Their regression checks now pass. A rate-limit test initially miscounted its earlier fixtures; it was corrected to derive the allowance from the persisted count, retaining the five-attempt policy.

Commands:

```sh
npm run build
node --test tests/characterization/booking-questionnaire.test.mjs tests/characterization/booking-link-leak.test.mjs tests/characterization/enrollment-isolation.test.mjs tests/unit/booking-questionnaire.test.mjs tests/unit/booking-intake.test.mjs tests/unit/native-preparation-brief.test.mjs tests/unit/storage-inventory.test.mjs tests/unit/pr-qa-impact.test.mjs tests/unit/pr-qa-matrix.test.mjs tests/unit/migrations.test.mjs
npx playwright test --config playwright.qa.config.mjs tests/qa/journeys.spec.mjs --grep 'public-booking: mobile questionnaire' --project chromium-phone
git diff --check
```

Build succeeds. Focused Node checks: **95 passed, zero failed/skipped**. Chromium phone: **1 passed**, real built app with synthetic SQLite/family identities and unavailable fake Codex binary; exact answers were persisted, child/foreign/anonymous scopes are separately checked through real HTTP, and the 390×844 page had no horizontal overflow. The final saved-state screenshot was visually inspected. This is local synthetic UI evidence, not a staging browser or human approval.

`npm run check` is blocked: the existing `$app/tsconfig` extension resolves to an empty config in the shared dependency installation, causing 839 alias/type errors. A temporary configuration extending the generated `.svelte-kit/tsconfig.json` reports six errors in unchanged hooks/OAuth redirect files and three existing warnings, with no diagnostics in Q1 files. The temporary configuration was removed; no type-check success is claimed. Existing dependencies were symlinked from the main project, not installed or changed.

## Actual local questionnaire model proof

`codex --version`: `codex-cli 0.172.0`. `codex login status`: `Logged in using ChatGPT`. No auth file or secret was read or printed. Two calls to the actual exported `generateQuestionnaire` boundary ran with synthetic histories and the default requested model `gpt-5.6-terra`; both returned locally validated `source:model`, version 1, `failure:null` within the normal deadline.

The fractions history (grade 8, redo homework and a confirmed fraction prerequisite gap, skill 31) produced:

- `מה התוצאה של ‎1/2 + 1/3‎?` (skill 31)
- `באיזה שלב בחיבור שברים עם מכנים שונים הסתבכת בשיעורי הבית?` (skill 31)

The contrasting history (grade 11, five units, successful derivative game and an explicitly unassessed algebra prerequisite) produced:

- `בבעיות קיצון, מה הכי מאתגר כרגע: לבנות פונקציה מהנתונים, לגזור, או למצוא נקודות חשודות לקיצון?` (skill 32)
- `אם כבר מצאת נגזרת של פונקציה, עד כמה בטוח/ה את/ה בשלב הבא כדי לבדוק קיצון?` (skill 32)

These are actual questionnaire-model responses using local subscription authentication, not mocked responses. They establish contrasting locally generated questions. They do not prove mathematical/teaching approval, the deployed account's quota, or browser-to-model-to-booking live acceptance. The audit's staging `codex-cli 0.149.0` quota failure remains the last observed staging result; this task did not retry staging, deploy or use real learner records.

## Required integration and remaining acceptance work

- Cherry-pick this focused commit onto the coordinator/integration branch; retain the existing #165 booking changes. Resolve the small `/api/book` response and confirmation/booking UI overlaps by preserving `questionnaireBookingId` for the authorized first confirmed booking. Weekly occurrences can each use the owned questionnaire route; do not launch a model for all weeks at checkout.
- Register migration **065** once, preserving its identity and all existing IDs/data. Retain the storage/QA catalog entries and tests.
- Preparation owner: consume `getBookingDiagnosticEvidence(bookingId, studentId)` as **family-diagnostic** evidence. It returns answered questions, requested model/version/failure, exact family answers and generation context/hash only for the exact booking/student. Refresh the existing queued preparation brief after answers under that owner's existing freshness/lease rules. This commit deliberately does not edit preparation authoring, auto-enqueue rules or curriculum data, and does not claim answers already reach the authoring prompt.
- Existing assigned lessons, snapshots and outputs are not replaced. The questionnaire's own immutable context/answers are the authoritative later diagnostic record even when an earlier booking intake snapshot already exists.
- Live release acceptance remains open: deployed subscription/model/quota check, authorized synthetic staging booking-to-questionnaire trace, production-config type-check/CI, and human mobile/teaching acceptance. No deployment, publication, payment, message, artifact approval or rule approval was performed.

## Changed files

- `docs/quality/2026-11-30-q1-questionnaire.md`
- `scripts/pr-qa/catalog.mjs`
- `src/lib/components/BookingQuestions.svelte`
- `src/lib/server/booking-questionnaire.ts`
- `src/lib/server/migrations/065_booking_questionnaires.ts`
- `src/lib/server/migrations/list.ts`
- `src/lib/server/storage-inventory.ts`
- `src/routes/api/book/+server.ts`
- `src/routes/api/booking-questionnaire/[bookingId]/+server.ts`
- `src/routes/booking/+page.svelte`
- `src/routes/booking/questions/[bookingId]/+page.server.ts`
- `src/routes/booking/questions/[bookingId]/+page.svelte`
- `src/routes/confirm-booking/+page.svelte`
- `tests/characterization/booking-questionnaire.test.mjs`
- `tests/qa/journeys.spec.mjs`
- `tests/unit/booking-questionnaire.test.mjs`
- `tests/unit/pr-qa-impact.test.mjs`
- `tests/unit/pr-qa-matrix.test.mjs`
