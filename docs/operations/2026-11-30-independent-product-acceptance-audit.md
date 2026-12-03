# MeABeClick independent product acceptance audit — platform excerpt

Audit date: **2026-11-30**, observations approximately **16:51–17:15 UTC** (Asia/Jerusalem UTC+2). Repository: [its-nix/meabeclick](https://github.com/its-nix/meabeclick). Verifier-only audit; **release acceptance withheld**.

## 1. Executive verdict

**The application does not satisfy the full agreed product vision at the inspected revisions.** There is substantial implemented infrastructure and useful simulated verification, but the central student-personalization chain is incomplete. The booking questionnaire is a reusable static form. Automatic lesson authoring still requires manual tutor goal and prior-knowledge input. Integration assembles richer family/report/homework/prerequisite evidence without passing those fields into the actual authoring context. The partial-coverage delivery path permits whole pre-generated practice files without binding their content to what was taught.

Real staging Codex is installed and reports ChatGPT authentication, but an actual configured-model structured invocation failed with **quota** and produced no structured result. Real Google Drive owner/folder reads succeeded. **No real lesson was generated, no native Slides/Docs/game bundle was accepted, and no visual approval is possible.** Browser navigation worked, but screenshot/evaluation tooling failed; the audit does not substitute mock screenshots or claim browser journeys passed. These external evidence blockers are separate from the demonstrated source and simulated behavior gaps.

This historical audit used authorized ephemeral synthetic tests and read-only probes. No application code, tests, PRs, deployment, charges, customer messages or permissions changed.

## 2. Baseline and evidence rules

| Subject | Exact identity | What it establishes |
|---|---|---|
| Local checkout at start | `e0a9ac98f73c7bcf47496bbc53fa59d58b31d046`, branch main, dirty | Not the latest source and not assumed deployed. Audited through immutable scratch exports instead. |
| Deployed production and staging; initial fetched main | `325afa62b5786e1fc3059f996b370997b21df253` (**M**) | Both running app processes report this BUILD_SHA. Independently inspected image digest below. |
| Production + staging app image | `ghcr.io/its-nix/meabeclick@sha256:46f10ce71db83ee0f406cf625f956f442490a8a4fc4d095e211c976a3bf5c820` | Same running image, separate environments. Production was never credited with staging service results. |
| Latest main at final remote-head check | `d3a5e94b232b5075a8c022febdd263481b7d49c0` (**L**) | One commit after M: [#179](https://github.com/its-nix/meabeclick/pull/179), native homework submission/grading. Not deployed at final container check. |
| Integration candidate | `40cec35e996780a972a44c6b840eba414bfa118b` (**I**), [#165](https://github.com/its-nix/meabeclick/pull/165) | Unmerged, conflicting at observed remote snapshot. Candidate synthetic results cannot establish production functionality. |
| Supplemental feedback PR | `1d64bae104d44fb68b77534e2c853bb20c566211`, [#178](https://github.com/its-nix/meabeclick/pull/178) | Source inspected separately; its newer fences/status work is not credited to M or I. |

Main was moving during this audit. The exact M→L diff (17 files) was inspected: homework publication now creates one durable homework row, retains replacement history, scopes skills to booking enrollment, gates portal submission/counts on actual access, and adds student controls. A fresh L `node --test tests/unit/native-homework-share.test.mjs` run passed **26/26** in a separate immutable export. This is simulated verification of the changed mechanism, not real Google delivery or full L browser acceptance. L does not change the questionnaire or the manual authoring gates. M/L/I remain explicit throughout this report.

Each matrix row has exactly one status per subject. `SIMULATED_VERIFIED` means relevant behavior was exercised with synthetic data and substituted external boundaries, never a live acceptance pass. `IMPLEMENTED_UNVERIFIED` means implementation was inspected without sufficient functional evidence. `PARTIALLY_IMPLEMENTED` means some required behavior exists but required behavior is missing. `NOT_IMPLEMENTED` means the inspected path does not implement that capability. `FAILED` requires a demonstrated behavior/readiness failure. `BLOCKED_EXTERNAL_DEPENDENCY` names an actual external/human blocker. `LIVE_VERIFIED` applies only to the precise runtime subcheck observed, in its named environment.

Source paths and lines in the evidence appendices refer to their explicitly pinned commit, not the current dirty checkout. Full source is available at `https://github.com/its-nix/meabeclick/blob/<SHA>/<path>#L<line>`. Passing tests, PR titles, documentation assertions, Docker health and agent confidence were not used as live proof. Provider delegation failures are recorded in Appendix D; after explicit user authorization three clean-context Codex reviewers independently investigated the source/test tracks.

## 3. Requirement-by-requirement matrix

### Overall requirements

| Requirement | Status | Acceptance conclusion |
|---|---|---|
| A Booking and commercial flows | PARTIALLY_IMPLEMENTED | Existing booking/manual-payment paths exist; major weekly, family-management and tutor-scope work remains candidate-only. Browser completion unverified. |
| B AI dynamic questionnaire | PARTIALLY_IMPLEMENTED | Persisted static intake exists; required AI-generated/selected diagnostic questions do not. |
| C Automatic personalized preparation | PARTIALLY_IMPLEMENTED | Queue/authoring/review/publication machinery exists; manual readiness gate and unused rich evidence break booking-only autopilot. |
| D Real Codex connectivity | BLOCKED_EXTERNAL_DEPENDENCY | Actual staging structured request failed quota. Installation/auth report verified; successful execution/reviewer/recovery not established. |
| E Real Drive-native generated lesson acceptance | BLOCKED_EXTERNAL_DEPENDENCY | Real Drive read works in staging; Codex quota and browser failures prevent requested real generation/content/privacy acceptance. |
| F Curriculum personalization | PARTIALLY_IMPLEMENTED | Grade/track templates and stable evidence exist; official fidelity/automatic prerequisite diagnostics and complete prompt integration remain incomplete. |
| G Post-lesson learning loop | PARTIALLY_IMPLEMENTED | Useful report/assessment/result mechanisms; taught-only practice and complete next-lesson adaptation absent. |
| H Real educational continuous improvement | IMPLEMENTED_UNVERIFIED | Synthetic rule/prompt lineage exists; no actual corrected Google artifact → human approvals → better later real output demonstrated. |

### A — booking, commercial and permissions

M column describes the deployed implementation/evidence; I is the unmerged candidate. All browser acceptance attempts are bounded by D/R3, not silently replaced by API tests.

| Requirement | M | I | Evidence / limitation |
|---|---|---|---|
| New family booking | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Real local HTTP/SQLite booking suite; no actual browser booking. Appendix A. |
| Returning family booking and known-email confirmation | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Held/confirmed/replayed requests exercised synthetically; real mailbox delivery not exercised. |
| Multiple children and adult self-payer UI | IMPLEMENTED_UNVERIFIED | IMPLEMENTED_UNVERIFIED | Booking page server scopes account prefill, candidate schedule API tests cover adult and child authorization; full multi-child/self-payer browser journey absent. I `booking/+page.server.ts:12–14,44–53`; Appendix A. |
| Google authentication of owner/family | IMPLEMENTED_UNVERIFIED | IMPLEMENTED_UNVERIFIED | No live human OAuth consent/callback journey. Fake JWT/Google tests are insufficient. |
| Active non-owner tutor Google authentication | NOT_IMPLEMENTED | IMPLEMENTED_UNVERIFIED | M requires owner, I allows active scoped teachers. Appendix A source lines. |
| Tutor assignment | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Candidate per-tutor HTTP tests; no live calendar conflict/assignment check. |
| Tutor preview and family selection | IMPLEMENTED_UNVERIFIED | IMPLEMENTED_UNVERIFIED | Browser unavailable; assignment API tests cannot prove visible tutor preview. |
| Weekly reservation/checkout | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Candidate 1–12 weeks, same tutor, conflicts, holds, DST, atomic rollback/replay tested with external adapters faked. |
| Cancellation/rescheduling | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Candidate account/actor/conflict/charge safety tested; no live Calendar/mail mutation exercised. |
| Manual claim/reconciliation | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Claim is distinct from settlement; no real transfer. |
| Online charge/settlement/refund | BLOCKED_EXTERNAL_DEPENDENCY | BLOCKED_EXTERNAL_DEPENDENCY | Provider and refund/cancellation policy unresolved. Adapter always null; no charges attempted. |
| Tutor route and assignment permissions | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Candidate owner-only business routes and assigned student/enrollment/booking fences exercised. No live second-tutor login/access exercise. M does not enable non-owner tutor sessions. |

### B/C/D — personalized intake and real generation

| Requirement | Status | Exact basis / scope |
|---|---|---|
| New learner questions derived by an LLM from grade/track/goals/topics/difficulties | NOT_IMPLEMENTED | M/I `BookingIntake.svelte:36–95,119–183` has fixed inputs and conditional units; no question-generating model call in the path. Appendix B. |
| Returning learner questions incorporate reports/homework/game/progress/gaps | NOT_IMPLEMENTED | Rich I preparation evidence is not a diagnostic-question sequence. No history-specific questions were generated. |
| Actual questionnaire model/subscription invocation/response | NOT_IMPLEMENTED | No questionnaire model path found. Generation's configured model must not be misrepresented as a questionnaire model. |
| Meaningful question differences across learning histories | NOT_IMPLEMENTED | Collapsing/prepopulating fixed fields does not satisfy the stated requirement. |
| Answers persisted against correct learner/booking | SIMULATED_VERIFIED | I intake persistence, merge/ownership and immutable booking snapshot tests pass; no live browser-to-booking trace. `booking-intake.ts:439–520`. |
| Reuse known information | SIMULATED_VERIFIED | Store preserves known values and component collapses them; live UI remains unverified. |
| Functional deterministic fallback after questionnaire LLM failure | NOT_IMPLEMENTED | Static form is the present primary implementation, not a tested fallback for a missing model path. |
| Confirmed sufficiently informed booking automatically authors without tutor re-entry | PARTIALLY_IMPLEMENTED | M/L/I `worker.ts:59`, `authoring.ts:49` require tutor-reported readiness and manual request/priorKnowledge; no booking-only generation. |
| Preserve unknown readiness | SIMULATED_VERIFIED | I brief `:152–175` leaves unknowns; worker refuses authoring. Safe uncertainty is positive, but no automatic diagnostic/scaffolded path follows. |
| Rich historical/curriculum evidence actually reaches prompt | PARTIALLY_IMPLEMENTED | Observations/practice/rules reach it; I rich fields at `preparation-brief.ts:175–184` are omitted from `authoring.ts:69–82`, serialized by `visual-generation.ts:60`. |
| Actual Codex installation | LIVE_VERIFIED | Both deployed containers: codex-cli 0.149.0. D/R1. |
| Reported subscription authentication | LIVE_VERIFIED | Both: `Logged in using ChatGPT`. Exact account/tier/expiry not inspected or proven. No auth contents exposed. |
| Configured model availability and usable execution | BLOCKED_EXTERNAL_DEPENDENCY | Staging `gpt-5.6-terra` request exits 1 quota. Production sets that model; staging uses same source default. No successful model-availability response. |
| Successful structured generation | BLOCKED_EXTERNAL_DEPENDENCY | Actual staging strict-schema probe returned no structured result. D/R2. |
| Independent real lesson reviewer execution | BLOCKED_EXTERNAL_DEPENDENCY | No fresh authored candidate due quota; no real reviewer pass claimed. Fresh-session implementation exists at `validation.ts:38–52`. |
| Failure classification and durable retry mechanisms | SIMULATED_VERIFIED | Worker/review suites cover quota/error/lease/cache/repair boundaries; direct probe only demonstrates actual quota response, not app-level recovery. |
| Recovery after quota replenishment | BLOCKED_EXTERNAL_DEPENDENCY | No quota-reset event observed. Subscription renewal/top-up/wait is external; not simulated as successful recovery. |

### E/F — native materials and curriculum

| Requirement | Status | Exact basis / scope |
|---|---|---|
| Authorized staging Google account and private learning-root read | LIVE_VERIFIED | About/folder HTTP 200; owner/parent/type/private ACL checks true. D/R5. Staging only. |
| Real lesson generated via actual Codex and Google | BLOCKED_EXTERNAL_DEPENDENCY | Quota prevents creation; no manual context injection or mock candidate substituted. |
| Editable native Google Slides and progressive explanations/illustrations | BLOCKED_EXTERNAL_DEPENDENCY | Renderer/conversion source exists; no real new Slides artifact inspected. `bundle.ts:104–160`; D/R5. |
| Correct mathematics and appropriate scaffolding | BLOCKED_EXTERNAL_DEPENDENCY | No real candidate/image to judge. Local validation and source answer keys do not prove arbitrary model mathematics. |
| Private presenter notes/solutions | IMPLEMENTED_UNVERIFIED | `bundle.ts:85–100,160` puts private keys in notes; integration delivery excludes tutor deck at `delivery.ts:68–82`. Actual Google permissions/reveals not inspected. |
| Real Docs homework and student access | BLOCKED_EXTERNAL_DEPENDENCY | Staging Drive reads do not prove Docs creation/sharing/editability. L row mechanism 26 tests passes synthetically; not deployed at baseline. |
| Real interactive games | IMPLEMENTED_UNVERIFIED | Source/API simulation available; no browser/gameplay from a real freshly generated lesson. |
| Hebrew RTL, visual quality and end-to-end privacy | IMPLEMENTED_UNVERIFIED | No valid desktop/mobile screenshots or native artifact views. Root ACL check is narrower than full artifact privacy. |
| Grade and 3/4/5-unit curriculum selection | PARTIALLY_IMPLEMENTED | Templates and matching tests exist; full grade/year/track official correspondence and runtime lesson use not verified. B/F evidence. |
| Official Ministry source maintenance | PARTIALLY_IMPLEMENTED | 3u/5u primary PDFs spot-checked; template 4u URL returned Ministry error page; reviewed:null metadata. Not a full source/content audit. |
| Earlier-grade prerequisites identified and assessed automatically | PARTIALLY_IMPLEMENTED | Prerequisite graph/manual foundations exist; hints limited to math-8/9; no adaptive diagnostic demonstrated. |
| Confirmed gaps distinguished from unassessed | SIMULATED_VERIFIED | I brief `:79–100` distinguishes confirmed-gap/unassessed/in-progress; tests verify. No false mastery inferred here. |
| Existing evidence influences preparation | PARTIALLY_IMPLEMENTED | Observation/game input works in synthetic prompt tests; richer report/homework/gap inputs omitted from actual context. |
| Progress and skill identity survive later lessons | SIMULATED_VERIFIED | Stable plan keys and conservative objective-to-skill resolution tested; ambiguous mapping remains null. B/F evidence. |

### G/H — closed educational learning loops

| Requirement | Status | Exact basis / scope |
|---|---|---|
| Report prefilled with relevant objectives | SIMULATED_VERIFIED | I report source/prepopulate tests; planned objectives default covered:true and tutor edits exceptions. Not observed teaching/player progress. |
| Record actual coverage and understanding separately | SIMULATED_VERIFIED | I report/store/API tests; tutor confirmation required. Attendance alone is not a mastery signal. |
| Homework/games constrained to actually taught content | FAILED | I delivery selection accepts whole files independent of false-covered objectives; existing report API test passes this behavior. B/G. M lacks completed report-delivery integration. |
| Reuse suitable existing exercises | PARTIALLY_IMPLEMENTED | I reuses entire bundle files; no taught-objective suitability selection proven. |
| Generate necessary coverage-bound replacements | PARTIALLY_IMPLEMENTED | Generic generation/revision infrastructure exists, but no complete partial-coverage replacement path demonstrated. |
| One confirmation records report and initiates approved delivery | SIMULATED_VERIFIED | I local HTTP tests cover intent/disable/retry/fencing; external Google is simulated. Pending PR184–186, not production acceptance. |
| Student opens native homework, submits; tutor assesses | SIMULATED_VERIFIED | L 26 unit tests and I API suites cover row/access/grade behavior with faked Google. No live student UI. |
| Student plays games and parent sees truthful evidence | SIMULATED_VERIFIED | I server/result/family projections exercised, not actual browser play or live parent observation. |
| Next real lesson adapts to actual report/practice outcomes | PARTIALLY_IMPLEMENTED | Game/observation context exists; missing rich evidence and tutor gate remain. No real consecutive-lesson comparison. |
| Completion/participation/attendance never automatically becomes mastery | SIMULATED_VERIFIED | Conservative statuses and source-scoped game/homework evidence tested; live presentation of these distinctions unverified. |
| H feedback → correction → independent evaluation → artifact acceptance | SIMULATED_VERIFIED | SQLite workflow and fake Google/model sessions; bounded wording patches, not general structural correction. C/H. |
| Separate reusable-rule approval, provenance/version/retry/regression gates | SIMULATED_VERIFIED | Rules require separate acceptance/revocation and alter next context/hash in stub-generator test. C/H. |
| Accepted feedback improves later actual outputs | IMPLEMENTED_UNVERIFIED | Real human/model/Google lineage absent. Prompt delta is not proof of output improvement. |

## 4. Prioritized defects and smallest closure work

| ID / priority | Reproduction and observed result | Smallest necessary closure / acceptance proof |
|---|---|---|
| Q1 / P1 | Compare students with distinct histories: same fixed intake questions; known fields merely collapse. M/I `BookingIntake.svelte:36–95,119–183`. | Add one bounded, evidence-aware question generation/selection path in existing booking intake; persist model/version/question/answer binding and deterministic fallback. Run two real contrasting histories plus model-failure fallback. |
| P1 / P1 | Confirm a complete-intake synthetic booking without bindNativePreparation; worker stops `needs-preparation/missing_brief`, no author call. M/L/I `worker.ts:59`, `authoring.ts:49`. | Admit provenance-labelled booking evidence and unknown readiness into an appropriate diagnostic/scaffolded preparation path. Prove booking-only real generation; do not invent knowledge. |
| P2 / P1 | Keep consumed fields fixed, change only I homework/report/family/gap fields: actual constructed context/hash does not change. `preparation-brief.ts:175–184` → `authoring.ts:69–82` → `visual-generation.ts:60`. | Project necessary sanitized evidence into the existing prompt boundary; assert exact consumption/hash differences, then inspect changed real outputs. |
| L1 / P1 | Mark objective B not taught but select both entire pre-generated practice files; I report API accepts intent. `report-api.test.mjs:419–446`, `delivery.ts:73–141,251–274`. | Bind reused/replacement practice contents and approval to covered objective IDs/version; retain one report confirmation. Test omitted objective absent from released Docs/games. |
| F1 / P2 | Trace curriculum map: manual foundation attachment, 8/9 hints, unreviewed source metadata, failing exact 4u source URL, normal booking sourceIds:[]. | Repair/verify official year/grade/track mapping and prerequisite diagnostic selection in existing modules, with stable source/skill IDs reaching prompts. Verify actual learner-appropriate output. |
| H1 / P1 release gate | I feedback registration checks review job, lacks PR178's newer delivery-start/assigned-content fences. C/H exact lines. | Review/integrate necessary existing PR178 fences through normal process; demonstrate no edit of assigned/released artifacts. Audit does not authorize merge. |
| R1 / P1 acceptance gap | Existing tests manually bind tutor prep/use synthetic authoring and fake Google; cannot produce requested live proof. | After quota/browser access recovery, execute one authorized synthetic booking→real lesson→partial coverage→approved practice→assessment→next real lesson plus feedback→future-output lineage. No injection or mock replacement. |

Critical source anchors: [manual worker gate](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/native-learning/worker.ts#L59), [manual authoring gate and context](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/native-learning/authoring.ts#L49), [rich evidence assembly](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/native-learning/preparation-brief.ts#L175), [actual prompt serialization](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/lesson/visual-generation.ts#L60), [whole-material selection](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/native-learning/delivery.ts#L73), [inert payment provider](https://github.com/its-nix/meabeclick/blob/40cec35e996780a972a44c6b840eba414bfa118b/src/lib/server/payments/provider.ts#L42).

## 5. Passing tests that do not prove the vision

Fresh results are per command, with overlapping tests across commands; **do not add them as unique coverage**.

| Subject / command scope | Fresh result | Why it cannot prove acceptance |
|---|---|---|
| M focused learning units | 120 passed | Fixture SQLite, injected generator/publication/Google. |
| I intake/prep/worker/curriculum/source units | 138 passed | Normal fixtures manually bind request/priorKnowledge; success explicitly bypasses the missing booking-derived behavior. |
| I report/homework/game/skill units | 48 passed | Synthetic bundle/results/Google adapters. |
| I report HTTP characterization | 15 passed | Real local HTTP/SQLite, simulated Google; one test accepts a false-covered objective with whole-material delivery. |
| I commercial/scope/payment HTTP + unit command | 198 passed | Fake identities/integrations; fake payment signature adapter, no real browser/OAuth/processor. |
| I feedback/review/ops Node command | 86 passed | Reviewer/model/image/Google/human actions substituted; proves mechanism, not real improvement. |
| L changed native homework unit suite | 26 passed | Real SQLite logic but faked Drive grants; not deployed and no live family UI. |
| I scratch production build | Exit 0 | Compiles candidate only; does not prove dependencies, external account access or any product outcome. |

`tests/characterization/lesson-loop-integration.test.mjs:1–11,49–50` explicitly uses simulated Google and delegates to its synthetic review helper; `tests/simulated-lesson-review.mjs` supplies authoring/preparation rather than requiring the app to derive it. Some tests named “live Drive version” still use fake adapters. The actual run commands and relevant source line evidence are preserved in appendices. The complete broad suite and all browser suites were not rerun; focused fresh runs match the audit questions. No tests were altered.

## 6. Screenshots, live traces and remaining blockers

**Screenshot deliverable: blocked, no valid screenshots obtained.** T3 navigation succeeded, but two screenshots and page evaluation timed out. CUA fallback reported unavailable browser access host and `cgWindowNotFound` for native browsers. No fabricated, stale or synthetic screenshot substitutes are presented. Browser journeys, native Google conversions/notes/reveal states and mobile RTL remain unverified. Appendix D preserves the sanitized failures and actual Codex/Google traces.

External/human blockers:

1. Restore usable quota on the application's configured ChatGPT/Codex subscription; CLI auth mode is known, subscription tier and reset not attested. Then prove real structured lesson and independent review, including recovery from the observed failure.
2. Restore browser automation or provide an authorized working browser surface; use synthetic staging family, learner and second-tutor identities and real Google login. Current tests do not establish these human OAuth identities.
3. Select online payment provider and decide cancellation/refund policy. No real charges until then; neither a ledger nor inert webhook establishes payment processing.
4. Human artifact and separate reusable-education-rule approvals must remain explicit. No gate was bypassed to manufacture improvement evidence.

## 7. Evidence appendices

The following consolidated reviewer records and runtime traces cover narrower scopes than the acceptance matrix above. The E source sub-verdict in Appendix B covers curriculum grounding. The top-level E acceptance remained blocked by Codex and browser dependencies at this snapshot.

## Appendix A — Commercial source, tests and PR inventory

### Commercial acceptance audit — 2026-11-30

Verifier-only report. Source inspection and isolated tests; no implementation edits, merges, deployment, customer database queries, customer messages or real payments. Times below are UTC. The live application is assessed separately from the unmerged integration candidate.

#### Immutable identities and moving remote

- Deployed source baseline: `325afa62b5786e1fc3059f996b370997b21df253` (immutable export `<private-evidence-path>`).
- Candidate: `40cec35e996780a972a44c6b840eba414bfa118b` (`integration/platform-completion-lead`, immutable export `<private-evidence-path>`, PR #165).
- Remote snapshot approximately 17:05 UTC: main `d3a5e94b232b5075a8c022febdd263481b7d49c0`; integration remains `40cec35e996780a972a44c6b840eba414bfa118b`. `git ls-remote` did not change the working checkout.
- GitHub compare confirms main moved by one commit (#179, native homework delivery/submission), with no booking, tutor authentication or payment implementation file changes. It does touch portal access/progress, so baseline is not a substitute for a complete new-main review.
- Main run [46468404600](https://github.com/its-nix/meabeclick/actions/runs/46468404600), SHA `d3a5e94b232b5075a8c022febdd263481b7d49c0`, was in progress. Baseline [46465858631](https://github.com/its-nix/meabeclick/actions/runs/46465858631) completed successfully. CI green does not establish deployment or live CUJ completion.

#### Deployment provenance — LIVE_VERIFIED

Read-only SSH `mea` inspection observed production `mea-beclick-app-1` and staging `meabeclick-staging-app-1` running the same image digest:

`ghcr.io/its-nix/meabeclick@sha256:46f10ce71db83ee0f406cf625f956f442490a8a4fc4d095e211c976a3bf5c820`.

Both containers expose the exact whitelisted `BUILD_SHA=325afa62b5786e1fc3059f996b370997b21df253` to their process. Staging `STAGING_IMAGE` is the above digest; production has no `STAGING_IMAGE`. Image labels were not used. Container-local GET `/api/me` returned 200 on both. Anonymous responses have no release header by design: candidate `src/routes/api/me/+server.ts:11-13` only includes it for an authenticated tutor. This is process build metadata corroborated by the immutable image digest, not a claim that the running source was independently reconstructed byte-for-byte.

#### Acceptance matrix

Each cell uses exactly one status. Candidate synthetic verification is not live verification.

| Requirement | Deployed baseline | Candidate | Evidence and remaining limit |
|---|---|---|---|
| Existing owner Google login | IMPLEMENTED_UNVERIFIED | IMPLEMENTED_UNVERIFIED | Both callback paths verify Google identity and active teacher; no human Google login exercised by this verifier. Baseline callback `src/routes/auth/google/callback/+server.ts:40-44`. |
| Active non-owner tutor login | NOT_IMPLEMENTED | IMPLEMENTED_UNVERIFIED | Baseline callback line 42 and `src/lib/server/auth.ts:50` explicitly require owner. Candidate callback lines 40-44 and auth line 50 accept active tutors. Candidate allowlist still gates login (`google-login.ts:181-188`); no independent live tutor session. |
| Owner-only business routes and assigned student/enrollment/booking scopes | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Baseline does not issue non-owner tutor sessions and has no tutor-scope module. Candidate `auth.ts:91-96`, `tutor-scope.ts:5-53`; real built-server characterization verifies owner-only operations, cross-student denial, per-subject enrollment scope and saved-booking scope. Candidate #187/#189/#190 remain unmerged. |
| Single booking with tutor assignment and owed charge | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Candidate per-tutor booking characterization passed on real HTTP server/SQLite, external integrations faked. Live checkout not performed by this verifier. |
| Weekly booking checkout, one tutor covering every occurrence | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Baseline booking route has no weeks/series implementation. Candidate `/api/book` validates weeks 1–12 at lines 326-329; calculates occurrences and writes one series in transaction at lines 518-583. Series-tutors characterization covers one tutor for all weeks, no splitting, conflicts, continuity, DST, pending holds, atomic rollback and replay. |
| Known-email confirmation without prematurely booking | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Candidate series tests verify held weeks block competing bookings and confirmation retries do not duplicate occurrences. Confirmation page documents GET never confirms (`confirm-booking/+page.server.ts:2-6`). Does not verify delivery to a real mailbox. |
| Family cancellation/rescheduling with actor/account authorization | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Baseline lacks `/api/bookings` route. Candidate `api/bookings/+server.ts:19-69`, `booking-schedule.ts:224-292`; account-scoped lookup, child mutation denial, self-payer acceptance, conflict handling and preserved state tested. Live Calendar/mail effects were not verified. |
| Cancellation charge safety | NOT_IMPLEMENTED | SIMULATED_VERIFIED | Candidate `booking-schedule.ts:247-279` voids only unclaimed owed charges; paid/claimed rows remain flagged for review. Source policy lines 175-179 explicitly leaves fee/window pending owner decision and currently permits any future confirmed lesson with zero fee. |
| Commercial cancellation/refund policy | BLOCKED_EXTERNAL_DEPENDENCY | BLOCKED_EXTERNAL_DEPENDENCY | Owner policy decision remains unresolved; current zero-fee cancellation logic is not evidence of agreed commercial policy or refund execution. |
| Family “I paid” claim and manual reconciliation | IMPLEMENTED_UNVERIFIED | SIMULATED_VERIFIED | Candidate `api/payments/claim/+server.ts:22-55` separates claim from settlement and checks payer/charge scope. `api/payments/mark/+server.ts:27-84` checks tutor scope, amount/reference and confirms transactionally. Payment suites passed; no live transfer reconciliation was performed. |
| Real online processor charge, settlement and refund | BLOCKED_EXTERNAL_DEPENDENCY | BLOCKED_EXTERNAL_DEPENDENCY | `src/lib/server/payments/provider.ts:1-9,37-43` says no provider chosen and always returns null. Webhook route lines 16-17 returns 404 without provider. No checkout adapter or refund implementation established. Passing fake-signature tests do not prove processor signature security. |

#### Fresh local verification

Candidate `40cec35e996780a972a44c6b840eba414bfa118b`, scratch export only, existing workspace node_modules symlink:

1. `npm run build` — exit 0; log `<private-evidence-path>`.
2. `node --test tests/characterization/booking-schedule.test.mjs tests/characterization/booking-series-tutors.test.mjs tests/characterization/per-tutor-booking.test.mjs tests/characterization/tutor-scope.test.mjs tests/characterization/payments.test.mjs tests/characterization/payment-receipt.test.mjs tests/characterization/payment-webhook-inert.test.mjs tests/unit/family-lessons.test.mjs tests/unit/payment-webhook.test.mjs tests/unit/payments.test.mjs tests/unit/payment-claim.test.mjs tests/unit/booking-intake.test.mjs tests/unit/booking-tutor-busy.test.mjs tests/unit/per-tutor-bookings.test.mjs tests/unit/tutor-roster-wiring.test.mjs` — exit 0, **198 tests passed, 0 failed**, duration 5.344 seconds. Log `<private-evidence-path>`.

An initial pre-build invocation failed HTTP characterizations because the export lacked `build/index.js`; stopped that invocation, built the candidate, and reran the complete focused command successfully. This was a verification setup failure, not a product failure.

##### Limits that matter

- `tests/characterization/harness.mjs:86-146` creates isolated temporary SQLite/portal storage, removes external credentials, disables real authoring, and supplies synthetic auth/service account fixtures. It explicitly requires a build (lines 149-152).
- Tutor-scope fixture constructs synthetic tutor identity rather than completing human Google OAuth. Scope tests establish route behavior once identity exists; they do not establish account onboarding or real provider consent.
- `tests/unit/payment-webhook.test.mjs:17-26` uses a fake adapter that accepts `x-sig: good`. It does not verify any real processor signature, callback, settlement, or refund.
- Several unit tests are source-text assertions, e.g. `family-lessons.test.mjs:30-43` and tutor roster wiring. They are wiring checks, not runtime rendering or functional proof.
- `tests/browser/booking-weekly-journey.mjs:1-6,57-65` documents synthetic server, fake Google/mail and a stubbed availability response. I inspected but did not run that browser suite; no screenshot-based or mock-component UI acceptance claim is made here.
- No authentication secrets, session cookies, real service-account contents, student records or full runtime environment were read or copied into this report.

#### Open PR inventory at remote snapshot

Stacked PRs with no reported checks do not inherit successful CI from a different head. Checks are a time-limited snapshot. `MERGEABLE` is not approval or deployed evidence.

| PR | Exact head SHA | Base | Mergeability | Checks |
|---|---|---|---|---|
| [#192](https://github.com/its-nix/meabeclick/pull/192) | `8dcbbdf7f2110d69c99c438d7dd274a360aed069` | `main` | MERGEABLE | verify-code:SUCCESS, verify-ui:SUCCESS, build:IN_PROGRESS, independent-review:FAILURE |
| [#191](https://github.com/its-nix/meabeclick/pull/191) | `71ea674a56b758c4c43e2f572b97cb195f5d5025` | `main` | MERGEABLE | verify-code:SUCCESS, verify-ui:IN_PROGRESS |
| [#190](https://github.com/its-nix/meabeclick/pull/190) | `112d58933ef010fa668aece534ae2406a2008b76` | `release/tutor-assigned-access` | MERGEABLE | none reported |
| [#189](https://github.com/its-nix/meabeclick/pull/189) | `048602f199949bc7af63fec8b1843bc67eec0b3a` | `release/tutor-owner-routes` | MERGEABLE | none reported |
| [#188](https://github.com/its-nix/meabeclick/pull/188) | `a2e6cd68141440ad966018db560e6ed46e638016` | `main` | MERGEABLE | verify-code:SUCCESS, verify-ui:SUCCESS, build:SUCCESS, staging:SKIPPED, deploy:SKIPPED |
| [#187](https://github.com/its-nix/meabeclick/pull/187) | `6aa51a7f46b9436b1a9490a26bf8c3da6575a687` | `main` | MERGEABLE | verify-code:SUCCESS, verify-ui:SUCCESS, build:SUCCESS, staging:SKIPPED, deploy:SKIPPED |
| [#186](https://github.com/its-nix/meabeclick/pull/186) | `b11468cae3a5f60753e001b159e7e3afbd58f2d6` | `release/report-practice-ui` | MERGEABLE | none reported |
| [#185](https://github.com/its-nix/meabeclick/pull/185) | `ee0c902fb5f74bef4747d92491cb0b5e0aa6c40c` | `release/report-practice-delivery-057` | MERGEABLE | none reported |
| [#184](https://github.com/its-nix/meabeclick/pull/184) | `0566e97f5d4d04afe00066ff8244fc374c3c0a12` | `main` | MERGEABLE | verify-code:IN_PROGRESS, verify-ui:IN_PROGRESS |
| [#183](https://github.com/its-nix/meabeclick/pull/183) | `18f4887cf90e9f7ad55b8535a09843b0f6fa37a6` | `release/recurring-checkout` | MERGEABLE | none reported |
| [#182](https://github.com/its-nix/meabeclick/pull/182) | `e2264558533c9439692386c83e556965278ec5a6` | `release/native-review-privacy` | MERGEABLE | none reported |
| [#180](https://github.com/its-nix/meabeclick/pull/180) | `b785a4c838e16599f6d640ff253e61f3517dedc3` | `release/recurring-reservation-api` | MERGEABLE | verify-code:SUCCESS, verify-ui:SUCCESS, build:SUCCESS, staging:SKIPPED, deploy:SKIPPED |
| [#178](https://github.com/its-nix/meabeclick/pull/178) | `1d64bae104d44fb68b77534e2c853bb20c566211` | `main` | CONFLICTING | verify-code:SUCCESS, verify-ui:SUCCESS, build:SUCCESS, staging:SKIPPED, deploy:SKIPPED, independent-review:FAILURE |
| [#165](https://github.com/its-nix/meabeclick/pull/165) | `40cec35e996780a972a44c6b840eba414bfa118b` | `main` | CONFLICTING | none reported |
| [#66](https://github.com/its-nix/meabeclick/pull/66) | `99d5e619e0bd45facd0b1fba22a78cac3adcc97d` | `main` | MERGEABLE | build:SUCCESS, deploy:SKIPPED, independent-review:FAILURE |

## Appendix B — Learning source and test evidence

### Independent learning acceptance audit — 2026-11-30

Verifier only. No application/test changes, deployments, releases, customer reads or outbound messages. No generated lesson artifact was supplied or rendered; this is not teaching or visual approval.

#### Immutable subjects

- MAIN = `325afa62b5786e1fc3059f996b370997b21df253`, export `<private-evidence-path>`.
- INTEGRATION = PR 165 `40cec35e996780a972a44c6b840eba414bfa118b`, export `<private-evidence-path>`.

All paths/lines below refer to INTEGRATION unless MAIN is explicitly stated. Moving origin/main is outside this result. Existing workspace node_modules was linked into scratch exports; dependencies were not installed. Dirty user files were untouched.

#### Requirement verdicts

| Requirement | MAIN | INTEGRATION | Acceptance evidence and remaining boundary |
|---|---|---|---|
| B — dynamic AI questionnaire | PARTIALLY_IMPLEMENTED | PARTIALLY_IMPLEMENTED | Static reusable grade-sensitive intake exists, validated and snapshotted per student/booking. No model invocation or generated follow-up question sequence in the questionnaire path inspected. New integration evidence is assembled for preparation, not dynamic intake. |
| C — automatic preparation without tutor re-entry | PARTIALLY_IMPLEMENTED | PARTIALLY_IMPLEMENTED | Durable queue/recovery and fresh draft generation exist, but every draft requires tutor-entered request and priorKnowledge plus tutor-reported readiness. Sufficient booking/intake/history cannot independently initiate authoring. |
| E — source-grounded lesson artifacts (source portion) | PARTIALLY_IMPLEMENTED | PARTIALLY_IMPLEMENTED | Two trusted official/adapted records have hashes and private keys; source validation is simulated-tested. Booking authoring supplies sourceIds:[] and records sources:[], so no automatic official question selection/grounding is established. No actual authored Slides/Docs/notes/game artifacts were rendered in this audit. |
| F — official curriculum, prerequisite assessment and stable identity | PARTIALLY_IMPLEMENTED | PARTIALLY_IMPLEMENTED | Grade/3/4/5-unit templates, prerequisite graph and stable skill keys exist; tests verify schema/reference stability. Foundations require tutor attachment, supplied hints are confined to grades 8/9, and no adaptive prerequisite diagnostic was found. Unassessed and confirmed gaps remain distinct in integration brief. Official source references alone do not prove full year-specific curriculum fidelity. |
| G — actual coverage through taught-only work, family evidence and adapted next lesson | PARTIALLY_IMPLEMENTED | PARTIALLY_IMPLEMENTED | Report/coverage/assessment, one confirmation with durable delivery intent, native results, homework rows and scoped family evidence exist. Actual partial coverage is not automatically prefilled; the UI defaults planned objectives to covered and requires tutor correction/confirmation. Delivery offers entire pre-generated homework/game files without filtering by actual coverage. Rich new report/homework/gap evidence is not consumed by authoring. Student open/play and live family views remain unverified. |

#### Acceptance blockers and minimal next tasks

##### P1 B: intake adapts visibility to saved fields, not questions to learner evidence

Evidence: `src/lib/components/BookingIntake.svelte:36–95,119–183` defines fixed topic/difficulty/goal fields and grade-based units; `src/lib/server/booking-intake.ts:25–33,207–220` defines/parses a fixed field set. Material URLs are validated and stored, explicitly not fetched (`booking-intake.ts:1–8`). Existing tests prove storage, validation, preservation and ownership, not AI questioning.

Reproduction: compare a first-time learner and returning learner with different report/homework/game history. The component changes which known static fields are collapsed, not the wording/sequence of diagnostic questions. There is no actual model call in this inspected path.

Minimal task: add a bounded diagnostic question-generation boundary using authoritative grade/track/goals/history, persist the answers to the exact booking, retain known information and provide a deterministic failure fallback. Verify differing histories produce differing relevant questions with a real model run, separately from mocked failure tests.

##### P1 C: complete family intake still stops at mandatory tutor input

Evidence: `native-learning/preparation-brief.ts:152–153,175` initializes missing topic/readiness and readiness unknown. `native-learning/worker.ts:59` stops before generation unless readiness is tutor-reported and request/priorKnowledge are populated. `native-learning/authoring.ts:49` repeats that gate. `native-learning/context.ts:13–27` requires the two strings. The same worker/authoring gate exists in MAIN. Integration improves freshness (`jobs.ts:56–69`) without removing this gate.

Reproduction: reserve a synthetic valid enrollment booking with complete persisted family intake, enqueue and drain without calling bindNativePreparation. Existing `native-lesson-worker.test.mjs:27–31` checks it lands in needs-preparation/missing_brief; `:22` explicitly binds tutor preparation in its normal fixture. Thus the successful worker tests do not demonstrate no-re-entry autopilot.

Minimal task: support booking-owned diagnostic readiness/evidence sufficient for automatic generation, preserve unknowns and generate diagnostic scaffolding where needed. Keep the existing safety/ownership fences; verify a booking-only journey reaches a real authored draft without tutor re-entry.

##### P1 C/G/F: richer evidence is persisted but omitted from the actual generation prompt

Evidence chain: integration `preparation-brief.ts:175–184` returns bookingRequest, planGoal, profileGoals, recommendations, prerequisiteBlockers, reports, homework and familyReported. `jobs.ts:58–69` refreshes evidence at claim. However unchanged `authoring.ts:69–82` constructs model context only from subject/level/duration, manual request, observations, practice, previous source IDs, accepted feedback and manual priorKnowledge. `lesson/visual-generation.ts:60` serializes that constructed context into the actual prompt. The richer fields do not cross that seam. MAIN `preparation-brief.ts:34` lacks the rich fields entirely; integration's assembly therefore is a useful but incomplete improvement.

Reproduction: hold all consumed fields equal, change only homework grade/family difficulties/prerequisiteBlockers/report coverage titles. The model context and contextHash constructed at authoring remain equal. Changes also present in observations/practice can affect generation; this finding does not claim all historical adaptation is absent.

Minimal task: pass an explicit, provenance-preserving safe projection of the richer evidence into authoring; assert exact prompt consumption and context hash changes, then inspect a real generated lesson for adaptation and prerequisite bridges. Snapshot-only tests do not satisfy this acceptance condition.

##### P1 G: partial coverage does not constrain homework or game delivery

Evidence: report UI `src/routes/app/report/[booking]/+page.svelte:107–121` defaults all planned objectives covered; `:126–135` lets the tutor correct coverage. `reports/coverage.ts:18–43` validates coverage; `reports/store.ts:172–209` records the confirmed report. In contrast `native-learning/delivery.ts:73–82` offers the whole pre-generated homework Doc and games file. `:103–141` checks selected material IDs and bundle binding without receiving covered objectives. `:251–274` publishes those existing selected materials; no coverage filter/regeneration occurs there. `authoring.ts:84` generated the original bundle before the post-lesson report.

Reproduction: teach only objective A in a two-objective lesson, mark B not covered, select the offered homework/game files and confirm. The selection validator still permits both entire materials; it has no coverage argument. Fresh existing HTTP characterization also reproduces acceptance of a false-covered objective together with both entire materials (`tests/characterization/report-api.test.mjs:419–446`, passing). That fixture deliberately keeps student delivery disabled, so it proves accepted intent, not live Google publication or the exact content of its synthetic Doc.

Minimal task: produce/reuse/replace a coverage-bound homework/game version containing only taught objectives, bind approval to its hash, and verify the same single confirmation records the report and approved delivery. Do not infer actual teaching from planned slides, attendance or completion.

##### P2 F/E: curriculum content and provenance exist, automated diagnostic/source selection is incomplete

Evidence: `plans/templates.ts:16–29,50–67` models prerequisites, manual foundation attachment and review metadata. `plans/store.ts:345–407` requires deliberate attachment and checks earlier grade/subject. Shipped `math-3u.json:12–13`, `math-4u.json:10–11`, `math-5u.json:10–11` contain sources with reviewed:null. Existing foundation test explicitly checks hints are only in math-8/math-9. `native-learning/results.ts:5–12,85–88` conservatively resolves generated objective IDs/titles to stable plan skills, storing null on ambiguity. `lesson/official-questions.ts:19–36,38–55` holds two verified records and validates source identity/asset hashes; `authoring.ts:84,98` passes/records no official sources for normal booking generation.

Primary-source spot check on 2026-11-30: the [MoE 3-unit teaching sequence](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/3-points-tashpaz.pdf) and [5-unit sequence](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/5-points-tashpaz.pdf) loaded as PDFs and identify תשפ״ז, with grade-level topic sequences. The exact [4-unit source referenced by the template](https://meyda.education.gov.il/files/Pop/0files/matmatika/Chativa-Elyona/mafmar/4-points-tashpaz.pdf) returned the Ministry error page. This spot check is not a full curriculum correspondence review or source renewal mechanism.

Minimal task: verify a maintained grade/track/year mapping against reachable official sources, expand and assess relevant earlier-grade prerequisites without confusing unassessed with gaps, and pass selected verified source records and stable curriculum IDs into generation. Review produced artifacts independently before teaching acceptance.

#### Fresh verification

Commands ran under scratch export cwd with Node v26.8.1, synthetic SQLite fixture data only:

1. INTEGRATION: `node --test tests/unit/booking-intake.test.mjs tests/unit/native-preparation-brief.test.mjs tests/unit/native-preparation-brief-evidence.test.mjs tests/unit/native-lesson-worker.test.mjs tests/unit/native-lesson-jobs.test.mjs tests/unit/plan-template-content.test.mjs tests/unit/plan-foundations.test.mjs tests/unit/report-records-coverage.test.mjs tests/unit/official-questions.test.mjs` — **138 passed, 0 failed**.
2. MAIN: same command excluding integration-only `native-preparation-brief-evidence.test.mjs` — **120 passed, 0 failed**.
3. INTEGRATION: `node --test tests/unit/report-prepopulate.test.mjs tests/unit/native-homework-share.test.mjs tests/unit/native-games-approval.test.mjs tests/unit/native-results.test.mjs tests/unit/plan-skill-id-stability.test.mjs` — **48 passed, 0 failed**.
4. Initial additional `tests/characterization/report-api.test.mjs` attempt could not start its HTTP server: scratch `build/index.js` absent. After the commercial verifier built INTEGRATION scratch successfully, `node --test tests/characterization/report-api.test.mjs` ran fresh: **15 passed, 0 failed**, including one confirmation, stale-binding rollback, disabled delivery, retry without re-filing, and scoped parent evidence. These run real local HTTP routes against synthetic fixture SQLite and intercepted Google responses, not production. The initial missing-build startup failure is not an application defect verdict.

Mock boundaries: worker tests inject generation/publication/registration; authored lesson tests use supplied generator responses; Google approval/share tests use fake Sheets/Drive adapters; report-store tests supply verified synthetic bundles; source tests validate the local catalogue. A test named “live Drive version” in this suite still uses test adapters and does not prove real Google access. No real model invocation, Google artifact write, student gameplay, desktop/mobile screenshot or live parent view was performed by this verifier. Parent reported browser tools unavailable; no visual approval is claimed.

Positive sub-results are SIMULATED_VERIFIED only: intake persistence/ownership, queue durability, evidence scoping, report coverage/assessment separation, stable skill keys, replacement retaining results, tutor-reviewed game outcomes and family evidence projection. No requirement above is LIVE_VERIFIED.

## Appendix C — Educational feedback evidence

### H independent acceptance findings — 2026-11-30

Verifier-only review using the learning-reviewer criteria. The review made no app changes, releases, scheduling changes, customer messages or private runtime data reads.

#### Evidence identity and verdict

- Main export: `325afa62b5786e1fc3059f996b370997b21df253`, `<private-evidence-path>`.
- Integration export: `40cec35e996780a972a44c6b840eba414bfa118b`, `<private-evidence-path>`.
- File and line references use the integration snapshot unless noted. Learning-feedback worker/store and native authoring were byte-identical on both snapshots.
- Supplemental, unmerged PR178 fetched ref: `origin/improvement/feedback-readiness`, `1d64bae104d44fb68b77534e2c853bb20c566211`. Source inspection only; its improvements are not present in the audited snapshots and were not credited as deployed.

| Acceptance area | Status | Basis |
|---|---|---|
| H educational feedback mechanism, synthetic acceptance | SIMULATED_VERIFIED | Actual SQLite stores and workflow exercised; models, Google, evidence and human actions are mocks/fixtures. |
| H real correction → independent review → human approval → separate rule approval → later real prompt/output | IMPLEMENTED_UNVERIFIED | Code and synthetic prompt delta proven; no real human/model/Google end-to-end lineage supplied or inspected. |

The audit established no live educational quality improvement.

#### H — education feedback and reusable guidance

Trace implemented in source:

1. Google collection and human commands are managed in the existing Learning Reviews/Feedback tabs, with review-bound tokens: `src/lib/server/learning-feedback/google.ts:123`, `:127`, `:137`. Owner-only endpoint is `src/routes/api/learning-feedback/+server.ts:9`; it returns artifact titles, summaries and guidance, so it is not a sanitized Hermes operations view.
2. Source registration rejects changed kind/MIME/booking binding, invalidates pending work on changed source version, and preserves previous run records: `src/lib/server/learning-feedback/store.ts:24`, `:31`, `:59`. Comment snapshots and feedback hashes invalidate work: `:43`. Original source version is distinct from editorial revisions.
3. Proposer has bounded wording-only patches and cannot change numeric/math quantities or structural content; structural requests block for generator changes: `src/lib/server/learning-feedback/proposal.ts:12`, `:28`, `src/lib/server/learning-feedback/worker.ts:130`. This is not a general automated lesson-redesign loop.
4. Independent reviewer boundary uses a fresh ephemeral Codex session with tool restrictions: `src/lib/server/native-learning/validation.ts:48`, `:55`; the feedback worker supplies native snapshot, exact proposed patches and captured evidence: `src/lib/server/learning-feedback/worker.ts:63`.
5. Human Accept persists acceptance intent before Google writes; expected revision/unique target guards and full readback prevent replayed edits: `src/lib/server/learning-feedback/worker.ts:69`, `src/lib/server/learning-feedback/google.ts:104`. Post-apply independent validation and unchanged readback precede accepted state: worker `:81-86`. Outcome record includes editorial parent and `policyActive:false`.
6. Separate policy approval requires accepted artifact, explicit human acceptance and passing validation: `src/lib/server/learning-feedback/store.ts:112`. Revocation is separate and durable (`:118`). Normal deck acceptance does not approve future guidance.
7. New generation reads accepted guidance, inserts it into the generation context, fingerprints policy/rules/context, and preserves cached candidates' original policy: `src/lib/server/native-learning/authoring.ts:46`, `:55`, `:76`, `:98`. `tests/unit/native-preparation-review.test.mjs:107` exercises absent-before/present-after context and changed policy/rules hashes using a stub generator. This proves a future generation-input delta, not better real model output.

Regression coverage observed: stale review token, feedback/native edit during review, failed post-apply review, lost Google acknowledgement, revoked rule replay, late notification not resolving new feedback, claimed-worker fences, source version invalidation, cancellation and cached generation provenance. The exact Google/model implementation is replaced by services in `tests/unit/learning-feedback-workflow.test.mjs:9-14`; its reported fresh reviewer session and PNG path are fixture values.

PR178 supplemental review: its worker `:185-187` excludes homework with delivery started; `:228-229` blocks assigned materials again at boundary. The audited integration has only the job-review check at worker `:181` and no delivery-start exclusion at registration. Do not claim the newer assignment/delivery fences exist on these snapshot SHAs. PR178 also adds safe worker status/error categories at worker `:175-178`; source inspection is not live-readiness proof.

#### Fresh verification commands/results

In integration export with shared existing node_modules symlink (no dependency install):

```text
The original combined feedback/review and operations command ran the feedback workflow, Google adapter, feedback store, native preparation review and ops-health unit suites.
Historical combined result: 86 passed, 0 failed, 0 skipped.

```

The historical combined Node suite used synthetic SQLite, fixture model responses and mocked Google boundaries. It did not exercise an actual reviewer, paid generation, live Google artifact correction, human acceptance, browser or PR178 tests.

#### Minimal prioritized follow-up tasks

3. **P1 evidence, H:** after normal PR/release review for assignment/delivery fences, execute one authorized synthetic native Google correction with actual separate reviewer and recorded human artifact approval, then separate reusable-rule approval. Retain source/candidate/image/review/policy hashes and show later real generation context difference without touching existing assigned content.

Real educational improvement still required a live correction, separate human approvals and evidence of later output.

## Appendix D — Sanitized actual runtime and browser traces

### Sanitized runtime evidence — 2026-11-30

All commands below were read-only except ephemeral Codex probe files under the staging container's `/tmp` and normal authentication/token refresh. No auth file contents, cookies, access tokens, user rows or provider raw output are included.

#### R1 — Application and lesson engine identity

The audit read production and staging application image identities.

Production `mea-beclick-app-1` and staging `meabeclick-staging-app-1` both inspected as `ghcr.io/its-nix/meabeclick@sha256:46f10ce71db83ee0f406cf625f956f442490a8a4fc4d095e211c976a3bf5c820`. Image labels are null; labels alone did not establish a source revision. Separate whitelisted BUILD_SHA read by commercial audit identifies 325afa62b5786e1fc3059f996b370997b21df253 in both containers.

`docker exec <container> codex --version` → `codex-cli 0.149.0` in both.

`docker exec <container> codex login status` → `Logged in using ChatGPT` in both. This establishes the CLI's reported auth mode, not subscription tier, account identity, usable quota or model success.

Whitelisted configuration:

| Key | Production | Staging |
|---|---|---|
| SITE_URL | https://meabeclick.com | https://staging.meabeclick.com |
| NODE_ENV | production | production |
| NATIVE_LESSON_AUTHORING_ENABLED | true | true |
| NATIVE_LESSON_MODEL | gpt-5.6-terra | unset; source default gpt-5.6-terra |
| CODEX_BIN | unset; source default codex | unset; source default codex |

Staging presence-only checks returned true for LEARNING_GOOGLE_CLIENT_ID, LEARNING_GOOGLE_CLIENT_SECRET, LEARNING_GOOGLE_WORKSPACE_FILE, LEARNING_GOOGLE_TOKEN_KEY, CRON_KEY, GOOGLE_LOGIN_CLIENT_ID, CALENDAR_ID. Presence is not operational proof.

#### R2 — actual structured Codex invocation

Executed inside **staging app container**, not on the auditor's laptop. One ephemeral private directory held a minimal strict JSON schema requiring `answer:integer` and `unknownReadiness:boolean`. Prompt requested 2+2 and explicitly unknown learner readiness. No student record or generated lesson was fabricated.

Arguments matched the booking execution restrictions: `codex exec -C <ephemeral-dir> --skip-git-repo-check --ephemeral --ignore-user-config --sandbox read-only --disable shell_tool --disable unified_exec -c web_search="disabled" --output-schema <schema> -o <answer> -m gpt-5.6-terra -`. Timeout 90 seconds. Raw provider output captured internally and classified without printing; temporary files removed.

```json
{"kind":"authorized-staging-codex-structured-probe","model":"gpt-5.6-terra","exit":1,"signal":null,"errorCode":null,"classification":"quota","structuredResult":null,"valid":false}
```

Installed/authenticated does not imply successful generation. No configured-model availability success, native bundle, or independent reviewer success was established. Quota reset/recovery was not observed. A second costly call was not attempted after this external blocker.

#### R3 — browser evidence and concrete tooling blockers

T3 preview opened https://meabeclick.com/ and navigated to /booking; reported titles `מאה בקליק — שיעורים פרטיים במתמטיקה` and `הזמנת שיעור — מאה בקליק` at viewport 1536×960. This is only navigation/title evidence.

- `preview_snapshot(save:true)` twice failed: `Preview automation snapshot timed out after 15000ms.`
- `preview_evaluate` of title/body/links also failed: `Preview automation evaluate timed out after 15000ms.`
- Authorized fallback CUA inventory: `The browser access host is unavailable`.
- CUA native Brave and Chrome selection each failed: `Computer Use server error -10005: cgWindowNotFound`.

**No valid screenshot was produced. No booking interaction, responsive/RTL rendering, Google login, tutor session, private notes visibility, or payment UI is visually approved.** A screenshot from a mock/local fixture would not replace this missing evidence.

#### R4 — external delegate limits

Independent T3 attempts failed before findings:

- Grok grok-4.7: API 402 `personal-team-blocked:spending-limit`; credits/subscription unavailable.
- Claude claude-sonnet-5-5: API rate limit reached.
- Antigravity gemini-4-carbon: quota exhausted.

User subsequently authorized Codex subagents; three independent clean-context Codex reviewers produced the attached audit findings. They are distinct sessions of the same provider, not cross-provider successes.

#### R5 — real Google scoped read, not artifact generation

Inside the staging application container, imported the built application's `learningService` and its existing token client. Used the app's scoped connection in memory, with 20-second request deadlines; no credentials or file identifiers were printed. No permissions, files or connection settings were changed. GET requests checked the authenticated account and configured learning root metadata only.

```json
{"kind":"staging-live-google-read-probe","savedState":"verified","automaticSyncEnabled":true,"automaticPublishing":false,"aboutHttp":200,"ownerMatches":true,"folderHttp":200,"folderTypeCorrect":true,"folderParentMatches":true,"folderOwnerMatches":true,"folderNoPublicPermission":true,"folderNotTrashed":true}
```

These booleans establish a real owner-matching Google Drive read and a root folder with user/group-only permissions. They do not establish the trustworthiness of every permitted group, access to unrelated files, Slides conversion fidelity, private notes behavior, Google Docs homework creation, or interactive game operation. No real lesson was generated: R2 blocked authoring before a candidate could exist. No mock/sample artifact was substituted, no preparation fields were injected, and no approval was manufactured.

## Appendix E — Final report verification

- Parent independently inspected the critical questionnaire, preparation, authoring, prompt, partial-coverage delivery and payment-provider source seams; source findings are not accepted solely from delegate summaries.
- Parent read the fresh commercial test log: 198 passed, 0 failed, 0 skipped; scratch build ends with adapter-node done. Logs were not copied wholesale because sanitized evidence is sufficient.
- Latest main L was exported independently, its M→L changes inspected, and `node --test tests/unit/native-homework-share.test.mjs` executed in that export: 26 tests, 26 passed, 0 failed, 0 skipped; no WhatsApp configured in the fixture, no external message sent. This checks real SQLite/access logic with fake Google, not a live delivery.
- The original report recorded one overall status for each A–J requirement and passed whitespace and credential-pattern checks. This excerpt retains the platform findings.
- Temporary reviewer findings were consolidated here and removed from the repository documentation area, leaving one acceptance report. No application, tests, dependencies or runtime files were changed by the audit. Existing unrelated dirty files remain.
