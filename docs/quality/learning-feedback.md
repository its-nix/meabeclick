# Learning feedback history

## 2026-12-01 — Visible inverse operations after the exact 2e59 live failure

Status: source policy correction and offline regression only; live replacement and
human teaching acceptance remain unproven. Actual source was
`2e59a2ebeaf4c8cd9774fb9cf9700ad30b66c135`. The retained local evidence is
`<private-evidence-path>,AUTHORED-CANDIDATE.json,PARENT-CANDIDATE.json,LIVE-EVIDENCE.json,previews.html}`.
The ordinary retry reused parent `905701ae…`; two fresh real reviews and the one
permitted creator repair ended at `native_review_revise`, repaired `ebf5fce4…`.
The final reviewer found correct answers and hidden independent answers, but
teachingClear=false and feedbackAddressed=false. No Google lesson was created.

Sanitized regression: `tests/fixtures/inverse-operations-live.json` retains exact
s13/s21 equations, private explanation excerpts and candidate hashes, with a
paraphrased family difficulty about division on both sides and unknown readiness.
The parent skipped the same-operation bridges; repair added subtraction, but s13
still jumped from 3x=15 to x=5 and s21 from 2x=12 to x=6. Inspection of the actual
repaired native montages `native-031-036.png` and `native-055-060.png` confirmed the
missing division. Notes were insufficient for this family's reported difficulty.

Root cause and fix: generic “explain why” and working-layout guidance of 2–4
stages did not require every inverse operation to be visible. Shared
`deck/rules.ts` now asks for each same-operation bridge before simplification,
including final division, when readiness is unknown or evidence indicates the
need. Repair checks the whole targeted example. `review-rules.ts` checks the same
contract; the presentation guide agrees. This is static generator source policy,
not human-approved future-feedback guidance. No approval record is created.

No schema/engine/version API was added. The validator already allows five blocks
and reveals 0–4; native export builds maxReveal+states pages and evidence allows
180 pages. Author five short stages or split consecutive worked slides/short
chains within those limits. Keep independent tasks question-only and answers
private. Historical artifacts still validate; customer versions, cache identities,
review counters, budgets and publication guards are unchanged.

Verification (Node 26.8.1): 92 focused tests passed (visual generation, actual
booking-authoring context, preparation review, deck validation, native export),
plus 19 retry/validation/render tests. The existing unsuccessful-second-review
and manual-retry regression still forbids another repair. Manifest regeneration
and `--check`, build and `git diff --check` passed. Typecheck passed after build
created the generated Svelte config: 0 errors, 3 warnings in untouched page files.
Native rasterization emitted a nonfatal local Fontconfig warning.

Source-consumption proof uses the actual `generateVisualLesson` CLI boundary with
an inert executable, not a model. The same regression failed on the old policy
and passed after the edit. Fence-nonce-normalized initial CLI prompt SHA changed
from `2b5eee0f2d0dcf57904b13574dca5632bd770255df6a2892a1ea7ac2d3f2e5b5`
to `57501589107309a44a18421cfe38adf6307ce4125c9dc66b8a03b4e08acb9dcf`;
the actual contract-repair prompt also contains the policy. Actual temporary-DB
booking authoring persisted rulesHash
`90719de03917250bd321a117d7eb6b354bb82928c315c8123e9968a09ec62660`
(previous policy with empty feedback: `d3759fef63461e7569194dba7f50e8338f303a11b60706daed7cccfc0c3a53df`)
and source fingerprint `8067918f6cf26499b615d79c9c3fdd7b5cb633259f903b6f17f5f6c20a03cb6a`.
The separate feedbackPolicyHash remains the hash of `[]`; no guidance was accepted.
These prove prompt/provenance consumption, not improved real model output.

`node tests/browser/inverse-operations.mjs` exports the portable authored fixture
and inspects all five reveals at 1280px and 390px (20 screenshots), with explicit
division before the answer and no horizontally scrolling equations. The longer
s21 subtraction is a short wrapped equality. Native export produces five pages
per worked scene (32 for the containing test bundle, below 180). Inspected both
final mobile examples, desktop s13 and native stages. This fixture borrows the
existing test bundle; unrelated normal-distribution scenes are test scaffolding,
not a proposed linear-equation lesson. No actual candidate JSON was edited or
regenerated. Reproduction logs and PNGs are under `<private-evidence-path>`.

Remaining live paths, not executed: keep exhausted A terminal; another retry
cannot grant another creator repair. A new, separately authorized synthetic
booking through the existing booking/questionnaire flow can exercise this source
policy with its own fresh authoring/review lineage. Existing authenticated
`GET /api/native-lessons/:bookingId` can reconcile state; the existing POST retry
is only for eligible jobs, not exhausted A. There is no new-version endpoint here.
Offline inspection can rerun the portable browser test without model/Google calls.
The existing `export-native-review.mjs` exports the calibration pilot only; its
`--publish` is not authorized, and it is not an A-regeneration tool. The existing
targeted text revision path cannot insert a missing equation block. Registered
native feedback editing requires actual native files, which A never produced.
Any later live candidate still needs actual image review and separate human
teaching acceptance; no source/synthetic result supplies them.

No live calls, Google writes, approvals, push, deployment, new model calls or
subagents were used. The skill's retired `presentation-standard.md` and
`interactive-learning.md` paths are missing; current presentation/math/homework/
games guides, PRODUCT and the 2026-11-30 acceptance audit were read instead.

## 2026-11-30 — H1 acceptance fences for native feedback corrections

Synthetic reproduction: a token-bound correction still applied after its material
was released; the native patch boundary also ignored a last-moment delivery guard.
Reuse the assignment/publication checks from PR #178 (`1d64bae`), independently
of its broader readiness/status work. Only the uniquely registered draft with
draft assignments can be corrected. Existing delivery/grant history permanently
reserves the exact document, including pending or withdrawn grants. Check before
recording acceptance and again after native revision readback, before writing.
Unreadable register rows fail closed. Stable file IDs, source versions, revision
controls, human acceptance, and fresh post-apply independent review remain intact.

The original failure tests went red before the fix. Unit coverage exercises
released/assigned/submitted/reviewed/cancelled materials, pending grants, a delivery
starting during native readback, and explicit artifact acceptance followed by a
separate reusable-rule approval. The latter changes later generation guidance and
policy hashes while cached candidates keep their original provenance; revocation
removes the guidance from subsequent generation. It reuses PR #178's synthetic
future-generation case without changing native authoring.

Follow-up L1 review regression files a synthetic report, applies its
approved/published/assigned register state, and runs the real homework share sync
with named student/parent grants. The job deliberately remains `review`. Named ACLs
pass the existing privacy validator, yet source registration excludes the Doc and
an already-discovered review cannot begin application. Doc contents and write
counts stay unchanged. Both subchecks fail against `48537a3` and pass with the H1
fences. A replacement regression also retains the reservation through the durable
`native_homework_documents` history after current delivery/grants move to a new Doc;
it failed against the initial H1 helper before that existing history was included. The registration function is exported only as a server-module test seam;
no route or authoring behavior is added.

This is simulated verification with temporary SQLite and fake Google/model
boundaries. No real correction, model output improvement, human approval, deployment,
or visual acceptance is claimed. Live closure still needs usable Codex quota,
real native Google evidence, a fresh independent reviewer and explicit artifact
and reusable-rule approvals. Assigned/released customer material must stay intact.

## 2026-11-14 — Archive the rejected corpus and start fresh in Drive

The owner approved archiving old generated content rather than converting it
into the fresh teaching library. The one-time operator migration verifies every
source copy and reads back a separate immutable archive register before retiring
the exact captured slugs. New or edited source, a running publication or changed
database revision prevents retirement. The library becomes a branded native
workspace hub, while historical readers, versions, teacher edits and progress
remain intact. Stale prepare/import/reuse and booking-generation paths cannot
bring back legacy HTML. The fresh workspace is not a claim that native lesson
authoring passed teaching review. See the cutover design and workspace runbook.

## 2026-11-13 — Preserve safe reasons for Google verification failures

The owner reached the generic Google-check failure after folder selection. The old helper discarded the HTTP stage/status/reason, making token exchange indistinguishable from Drive account verification. Normalize fixed failure codes and log only a fixed code, stage, numeric status and allowlisted provider reason. Never retain or echo response descriptions, bodies, URLs, tokens or credentials. A disabled Drive API gets a specific setup message and a Cloud link derived from the public OAuth project number; rejected clients, codes and malformed callbacks have distinct guidance. Failures preserve saved credentials and do not activate sync. Regression cases cover SERVICE_DISABLED, rejected client/code, unknown sensitive descriptions, missing code and the real callback failure path. This improves diagnosis; the owner's specific provider rejection and real Google completion still require confirmation.

## 2026-11-13 — Allow browsing to the central Drive folder

The owner could not select the Learning folder in Google's authorization picker. The outgoing URL restricted results to a single folder ID, excluding the parent hierarchy. Remove that browsing filter, retain folder-only single selection and the narrow drive.file scope, and keep exact configured-root, personal-owner, parent and privacy validation on the server. The connection page now explains how to reach or search for Learning. A failing URL regression covers the removed restriction; callback fixtures supply an independent user selection instead of echoing the request's filter. Browser cases reject selecting the project parent before retrying the correct Learning folder. Real Google picker completion remains an owner-consent check.

## 2026-11-12 — One personal storage connection for the business

The owner clarified that central storage must be authorized once from the tutor dashboard and keep syncing all existing/future learning content automatically. A read-only nine-resource setup did not satisfy that workflow. The revised connection selects one Learning folder, creates an isolated Website sync subtree, backfills immutable source snapshots, creates editable student Docs and maintains a native three-view index. Shared dashboard controls and a five-minute worker handle retries and pauses; activation latches off legacy business learning transfers. Customer lessons/versions/links and teacher Drive edits are preserved. See `google-learning-workspace.md` and the central-sync design/plan. Synthetic source, interruption, privacy, managed-tab, policy and browser checks exercise this contract; actual owner consent/backfill remain an external acceptance gate.

Leave feedback in native Google comments and use the existing teaching Sheet to submit a batch and accept verified changes. Conversation remains an optional supplement; see [the feedback loop](learning-feedback-loop.md). A useful message is: “Example 04, stage 2: the jump from 15% to 0.15 is confusing; show why we divide by 100.” Case/stage details help but are optional.

The reusable workflow is [meabeclick-learning-iteration](../../skills/meabeclick-learning-iteration/SKILL.md). Keep entries sanitized: this repository is public.

## Pilot 1 — awaiting teaching review

Ten synthetic briefs cover fractions, negative numbers, equations, percentages, Pythagoras, linear graphs, quadratic transformations, linear/quadratic representations, factorisation and derivatives. Exact generation provenance is included with the review corpus. The review index is `/app/learning-review` (tutor login).

Each bundle includes the interactive presentation, private presenter notes, homework and playable games. This is a teaching review, not approval to replace assigned lessons or make the examples reusable library masters. The synthetic run is separate from PRODUCT.md's production generation streak.

## Already addressed in the baseline

- Branding drift: original logo and shared blue/slate palette now come from the shared brand module.
- Cumbersome explanations: generation instructions ask for concrete, friendly Hebrew, a focused sequence and visible intermediate steps.
- Missing teaching support: every newly generated stage requires private notes with explanation, question, expected answer and help if stuck.

These changes need owner feedback on real generated examples; passing automated checks alone does not establish that students find the teaching clear.

## Pilot hardening — candidate generated, teaching review pending

The real synthetic run exposed strict TeX failures and games shorter than their template contracts. New generation instructions keep Hebrew/currency outside mathematical TeX and derive item-count ranges from the registry. Fresh game output now passes the same validator as authored games, with the existing single retry for bad output. Historical lesson reads are unchanged. Failed/short candidates are regenerated separately; the assembled review retains each case's generation configuration and checksum.

Runner regressions cover resume without repeated generation, checksum verification, exclusive batch ownership, shared-engine failure stop and targeted case generation. Every case remains pending human teaching feedback. These are synthetic local-account calls, not the production-generation reliability streak.

## Review observation to discuss — example 01, stage 4 notes

The independent reviewer found correct arithmetic throughout the refined fractions bundle. The oral phrase for \(3/12\) and \(4/12\) should use fractional units (“שלוש שתים־עשריות”, “ארבע שתים־עשריות”), rather than sounding like integer counts. This is recorded for the teaching-language iteration; the numbered pilot remains an authentic generated candidate awaiting owner feedback.

### V2 candidate review: publication and evidence seams (2026-11-10)

The independent critic found computed answers in derived-family questions, captured-time homework replacement, missing automatic-game navigation, missing live report goal coverage, lost original presentation access after homework replacement, optional source links treated as mandatory, unsupported normal precision, and discarded known library grades. Reproducing unit and live API tests now cover these cases. The fixes preserve givens and private keys across screen/print/video, use a fresh release-time guard, restore immutable game links with tutor-only score-free previews, append explicit goal coverage, retain original presentation/editor/API access, distinguish source intent, bound precision and compare authoritative reuse context. Ten fresh synthetic bundles are generated separately; owner teaching approval and production-v2 activation remain pending.

### Real v2 corpus: mathematical and rendering corrections (2026-11-10)

The first sealed real batch exposed false amount/percentage equality in04, missing/independently scaled graph coordinates in06/07, and a normal cumulative frame whose shaded upper bound contradicted its explanation in08. Validation also held05's duplicate diagram labels,09's fractional agenda times and10's choice-index source check. These cases are regenerated in a separate candidate with per-case provenance;01–03 retain their validated original artifacts.

The independent reading also found that checked homework hid its shared task, removing temperature/price/distribution givens from the visible question and student print. The renderer now retains that stimulus. Additional HTTP/source/print regressions cover stale saved goal selections, optional enrichment language beside mandatory question links and contradictory guided/challenge metadata. Browser and decoded-video inspection caught chart axis fill, PDF page breaks and HyperFrames root sizing; visual inspection supplements numerical/layout tests.

The next independent pass found unmarked a/b target identities and unsupported square-area graphics in05, coefficient/width wording in07, parameters shared across separately released objectives in08, an off-centre diameter in09, and a privately defined polynomial/unspecified recurring-decimal precision in10. The mechanism now supplies checked labelling diagrams, exposes the supported a control, and strengthens standalone givens, visual-capability and exact-answer conventions. Five affected cases are regenerated under a third source checkpoint, preserving previous evidence.

The final pass caught bare TeX in graph labels and games whose shared distribution givens existed only in preview metadata. Graph labels now render formulas consistently; new generated games require a persistent stimulus rendered above the activity. A later08 run fixed its game but repeated a worked answer in its independent scene. Explicit game-only assembly keeps corrected08's lesson/homework and fresh31% check, importing only the later verified `twoTruths`. Separate provenance and context-mismatch regressions protect that selection. The independent critic cleared all ten selected examples and the assembly seam; owner teaching approval remains pending.

### Owner rejected v2 teaching presentation quality (2026-11-10)

Lior rejected the candidate gallery: it does not resemble the presentation quality produced with Nikol's ChatGPT skill. Requested improvements are more meaningful slides, engaging illustrations, dynamic visual explanations, delightful and insightful student experiences, and stronger alignment to genuine official Israeli assessments. Website branding, private notes and existing customer materials remain requirements. The next refinement is being grilled with the owner; v2 is not approved for production promotion.

Inspection found6–8 scenes per candidate and a12-scene validation cap. Percentages04 and integrals10 use only typeset-step scenes; the latter explains signed area without plotting or shading the region. Pythagoras05's area explanation shows arithmetic instead of a square-area model. The same large card/sidebar composition repeats across subjects. Only one candidate uses a verified official source. These are visual capability and teaching-design limitations; passing structural, mathematical and browser tests did not establish the desired presentation quality.

The supplied ZIP contains a skill and references, not a rendered benchmark deck. Its authoring instructions explicitly delegate deck creation to a platform presentation skill. Incorporating selected teaching rules into the fixed HTML renderer did not reproduce that separate authoring workflow. Research and owner decisions are recorded separately before changing the generation contract: [visual math workflow research](../research/2026-11-10-visual-math-learning-workflows.md).

The owner then accepted fuller teacher-controlled decks (roughly20–30 meaningful slides per90 minutes), authentic original assessment questions followed by annotations/reconstruction/solutions, and one complete calibration lesson before another ten-example batch. Three subsequently supplied reference decks total54 slides/pages; their layout, progression and source-question treatment were inspected. The expanded skill identifies the presentation-authoring dependency explicitly. The reference comparison and assessment-source checks are recorded in the research note; website branding, complete private notes and historical customer materials remain protected. The calibration brief is being settled through the requested grilling process.

The calibration brief is now agreed: a90-minute introduction to school-profile normal distribution for the three-unit35372 target, assuming percentages and averages are understood but normal distribution is new. The worked exam anchor is summer2025 questionnaire35372 question3, matching the reference for a fair workflow comparison. Independent practice, homework and games use fresh problems.

## Deferred owner idea — readiness clarification and activity reuse

2026-11-14 native-pipeline update: the first private draft worker now requires an
explicit tutor confirmation of the narrow normal-distribution calibration brief,
including readiness and exact source. This confirmation is planning context;
it does not infer understanding from a file view or claim assessment evidence.
Bookings persist independently of Google, unsupported contexts remain visible
for tutor preparation, and the same introductory source is not silently repeated
after a prior native review. Draft artifacts and linked Sheets assignments stay
private and unreleased. General adaptive authoring, automatic reuse selection,
student clarification and owner-approved delivery remain separate work; existing
customer history and the rejected legacy authoring boundary are preserved.

Revisit after the visual calibration lesson and generation-skill refinement are completed and reviewed. The owner observed that the design interview itself improves alignment: ask the student or tutor a few targeted questions about understanding before choosing the teaching sequence. Track the resulting context and material versions so the agent can reuse suitable parts of previous presentations and generate only missing or unsuitable material, controlling duplication without sacrificing fit. This would build on the existing context/reuse safeguards. Student/tutor clarification flows, broader component-library selection and automated reuse decisions are outside the current visual-calibration task. Returning to this note is a discussion checkpoint, not permission to silently enable a new customer workflow.

## Visual calibration: first real candidate rejection (2026-11-10)

Synthetic normal-distribution pilot,35372,90 minutes. Candidate01 generated26 slides,90 minutes of notes, four homework tasks and two four-round games through Codex0.149.0 / gpt-5.6-sol / high;697.14 seconds including one structured-output repair. It was rejected in local review, rather than promoted as polished.

Observed failures: an unknown-mean task hid the center tick but exposed the solved mean in its caption/formula and neighboring labels; a comparison attached an unrelated single distribution; single-dollar prose mathematics appeared literally; independently scaled tick labels crowded the narrower curve; a classroom choice task clipped; stacked diagrams/working produced32 PDF pages for26 slides. Initial renderer fixes reduced this to27, with the remaining overflow belonging to the invalid comparison task. Live exploration appeared too late and z was used before an accessible introduction.

Mechanism corrections: reject mean/visible numeric answer disclosure, mismatched hidden labels and pre-shaded region construction; require live spread and area explorations; reject unsupported prose delimiters; specify an early concrete z explanation and concise cumulative reasoning. Share comparison axes/tick positions, render authored diagram cues, lay out diagrams beside working, and let tasks without a model use full width. Preserve the source original, private notes, fresh practice and existing customer invariants. Regression tests demonstrated disclosure, tick mismatch and delimiter failures before correction. Candidate02 is a new sealed generation, not a hand-edited version of candidate01. Owner teaching approval remains required before production promotion.

The independent code reviewer reproduced two further defects: crossing/replaying/printing a live model could desynchronize controls and plotted state; the validator accepted quarter-step region answers or hidden-axis targets absent from the available controls. Focused regressions failed before the fixes. Control synchronization and print restoration now use the effective model state; grading targets are restricted to selectable half-steps/tail sentinels while ordinary1.75 score calculations remain supported. Candidate02 failed its bounded repair on source-part metadata and was never packaged. The generator now constrains official identities/answers in source-specific schema branches, reports the precise missing/mismatched part and retains rejected output in isolated candidate storage. Candidate03 is a fresh generation under those changes.

Candidate03 sealed at624.353s and passed mechanical review:26 printed pages,52 desktop/tablet slide views,9 graded activities, no browser errors; mathematics/keys were independently correct. Teaching review still rejected five Important issues: live spread labels collided; the shape check repeated its worked data; prose exposed internal tail constants; a requested live-tail demonstration exceeded the controls; the same-boundary band/cumulative contrast was absent. Corrections stabilize live axes, enlarge/space diagram labels, add actual infinite-tail control states, constrain question-model schema flags, require the explicit visual contrast and strengthen freshness/tail-language authoring. Candidate04 will be generated separately and checked against this concrete failure list. None of these synthetic passes establishes the production reliability streak or owner teaching approval.

Candidate04 passed on its first generation attempt (347.168s):26slides/90min notes, fresh reversed-order shape comparison,19%/69% same-boundary diagrams and correct tail language. All class/homework/game keys recomputed correctly. Actual browser export found an orphaned footer on the new four-block comparison (27pages for26slides). Shared comparison summaries now share a row; the same real bundle passes26pages/52slide views/9activities after this renderer correction. The four-block comparison is retained in the synthetic browser fixture. A diagnostic escaping concern about a note proved to be a misread of JSON-escaped tool output; its actual formula was correct and no normalization change was retained. Candidate05 will carry the final renderer fingerprint.

Candidate05 sealed on its first attempt (373.266s), with correct answers and the refined teaching sequence. Content inspection found unwrapped TeX commands in task/homework worked solutions. The shared validator now rejects bare commands in every prose field, reports exact field paths, and exempts raw equation blocks; delimited prose remains valid. This closes a formatting failure that the earlier math renderer treated as ordinary text. The repair instruction preserves unaffected mathematics and givens. Candidate06 uses this final format gate.

Candidate06 passed the format gate on its first attempt (338.434s) and has correct numerical keys. A remaining prompt counted two half-s bands while its diagram/notes correctly used four; mean notation also alternated between μ and barred x. A bounded editorial-revision mode now lets the engine replace only selected string leaves of a verified parent. It verifies the parent's source commit and bytes, retains all other content/keys/models, records feedback/patch lineage and validates the complete child. This preserves already checked teaching content during future feedback iterations. Common rules now require correct band counts and consistent mean notation. Customer materials and the deferred readiness/reuse idea remain untouched.

Candidate08 is the final protected review candidate: a10.546s bounded revision of06 changes exactly four strings, correcting the four-band prompt and aligning three mean symbols with the diagrams. All other data, diagrams, keys and notes are byte-equivalent after parsing. Its source/artifact/feedback/patch lineage is sealed. A focused review of the new revision interface found a historical-parent evidence bypass; one shared checker now rejects missing/changed evidence in both readers, with a reproduced RED→GREEN chained-revision test.19 targeted tests pass. This is an owner-review candidate, not approval to promote automatic generation or replace customer materials.

Integration with current main3d98341 adds the pilot routes to the PR learning-impact catalog and includes its selected browser outcome in the CI report; a workflow regression failed before the integration fix and28 PR-QA tests pass afterward. Candidate09 repeats the same four-field revision after main's dependency-lock change:11.163s, content exactly identical to08, new source seal. Earlier candidates remain intact for comparison.

PR109's first CI run reproduced an incomplete pre-existing route catalog when shared lesson dependencies were traced. Mapped the affected report/preparation/legacy source boundaries to their actual learning/workspace checks, added a selection regression, and exercised the unsaved editor preview through its real sandboxed form POST.29 PR-QA unit checks and both phone/desktop learning journeys pass; the impact plan now has no unmapped routes. No generator input or final bundle content changed.


## Presenter notes must travel with the native deck — 2026-11-14

The owner rejected a separate teacher Doc as the default presenter workflow.
Every generated native teacher slide now gets real speaker notes, including a
cue for its current progressive build and relevant private solutions. The final
notes page retains the homework/game answer guide. New bundles create no
separate notes Doc. Historical receipts remain readable; the combined deck is
classified as staff material, and student artifacts must exclude private notes.
Regression checks inspect actual Office notes pages, projected-slide and homework
answer separation, teacher-only register records and native import count. Actual
Google import/readback must verify notes survive conversion before acceptance.
The associated request for lively motion is a separate delivery choice: use
teacher-paced reveals and brief mathematical demonstrations; do not promise that
PowerPoint object animations survive Google conversion without playback proof.


## Include animations in the complete native workflow — 2026-11-14

After the verified three-slide animated-GIF example, the owner requested default
workflow integration. Native lesson export/publishing now appends labelled motion
builds after eligible static spread/area explanations. These derive frames from
the same mathematical model, use exact supported school percentages, preserve
prediction pauses and add motion-specific speaker cues. Metadata and renderer
identity cover the animation so retries preserve edits and later versions never
silently reuse a stale render. Independent questions, original exam sources,
comparison figures and question-only homework retain their answer-safe static
representations. Browser/Google acceptance checks must inspect both moving cases,
notes, embedded frame counts/timing and the actual static PDF fallback. Existing
customer artifacts/progress and student-release approval gates stay intact.

## 2026-11-15 — Short, sortable Drive review names

Long identical lesson titles hid the version distinction on phones. Native review
folders now start with the creation date and local Israel time (YYYY-MM-DD HHmmss),
followed by a topic of at most 24 characters and an animation/draft label. Inside,
01 מצגת and 02 שיעורי בית sort by material type. Full teaching titles stay in the
artifacts; technical hashes stay in immutable receipts/appProperties. Existing review
files can be renamed without changing their IDs, links, content, sharing or progress.
Publisher retry tests preserve existing native files and tutor edits.

## 2026-11-15 — One teaching workspace and one current review candidate

An unused initial setup and seven superseded/probe review folders obscured the
current lesson on phones. Keep the connected root organized as 01 שיעורים and
02 תלמידים ומעקב. Retired setup lives inside the teaching archive. Review edits
should reuse the current private native files where supported; complete regenerated
candidates are validated before archiving the predecessor. Separate files are not
Google revisions, and customer-assigned material must remain intact. Managed folder
keys and parent relationships are unchanged; setup defaults and the existing guide
now match this organization and the embedded-speaker-notes contract.

## 2026-11-15 — From booking brief to fresh private native draft

The worker previously copied the calibration bundle and its activity links opened
the shared pilot. Supported booking drafts now use tutor-reported goals/readiness
and enrollment-scoped observations to generate fresh content. Output is saved before
publishing; unchanged retries reuse it and material identities. Activities load and
grade the exact saved booking version behind tutor authentication. Student profiles,
folders, native materials and draft assignments are linked through Sheets. Unknown
readiness, assigned sources and revealed practice retain their actual evidence status.

An isolated real 26-scene example adapted to a difficulty with percentages, exported
67 native slides with two animations, and passed 130 reveal-state overflow checks.
Visual inspection also caught comparison content crossing its prompt; smaller
comparison diagrams and safe centering fix the shared HTML layout, with header
intersection assertions in the pilot browser check. No real bookings or learning
scores were created for this validation. Student delivery remains owner-review gated.

Production-model validation used the live ChatGPT connection with gpt-5.6-terra
and CLI 0.149.0 in isolated temporary storage. Its raw candidate had correct keys
but needed clearer complement wording and a worked percentage bridge. The shared
policy was refined. A 15-string editorial child records parent/patch hashes and
retains every model, key, ID and agenda item; it is labelled reviewed generation,
not untouched automatic output. Independent math review cleared the child.
The canonical private sample serves its own activities without a fake booking.
Native Google conversion preserved all 64 presenter-note bodies. All 64 Google
PDF pages were rendered and visually inspected, including the forward and reverse
percentage correspondences. This remains a tutor-review sample, not evidence of
student comprehension or the required production generation streak.

Native Docs conversion exposed oversized inline formula images overlapping Hebrew
wrapped lines. The shared exporter now uses prose-sized formula images, a minimum
paragraph line height and a larger brand mark. The corrected two-page native Doc
was exported back to PDF and visually checked; its superseded private candidate
was archived. Acknowledged publication receipts are now saved under the same job
lease before Sheets registration and retained through paused preparation. Retry
tests cover renderer changes, wrong archive and manual resume without republishing.
The dashboard refreshes pending drafts automatically; 12 desktop/mobile flow
checks passed. Student delivery remains blocked.

Follow-up: cached publication skips re-export, so registration independently
revalidates the private folder chain and each native file's current MIME, owner,
parent, scope and sharing. Deleted, moved, foreign or publicly shared files stop
registration; saved IDs remain available for repair and retry. This preserves the
original publisher's privacy checks across registration-only retries.

## 2026-11-15 — Native comments and a fresh same-model reviewer

Human comments now have a durable batch/proposal/acceptance loop in the existing
teaching index. Exact review-attempt tokens prevent stale Sheet approvals. Google
text edits preserve IDs and notes, bind native revisions and get another fresh
review of actual Google output after application. Changed comments or native text
invalidate stale work; failed final reports remain visible instead of showing an
earlier proposal pass. Reply delivery has a separate outbox and cannot downgrade
a verified edit or resolve newly changed human feedback. Global guidance requires
separate approval and has per-rule revocation/provenance. Structural/code requests
remain explicitly blocked implementation work, not pretend prompt-only fixes.

Fresh generation now runs a separate ephemeral reviewer session using the same
model, with no creator conversation or self-rating. It checks render evidence and
canonical maths, allows one bounded creator repair, and blocks unsupported passes.
Renderer/policy upgrades invalidate unpublished visual approvals; sealed publication
retries keep their exact old files and matching original review.

Real production-model pressure check (isolated storage, no customer booking) used
gpt-5.6-terra and four captured preview images. The fresh reviewer rejected an80%
claim where the diagram showed38%, and independently flagged an answer-revealing
practice state in the synthetic fixture. This is reviewer behavior evidence, not
a production generation streak or proof of student learning. Live Google comment
updates still require enabling Docs/Slides APIs in the site Cloud project.

The real fresh reviewer then checked the current full example and correctly asked
for a larger official-question excerpt plus actual student-player evidence. The
shared native exporter now presents the complete original question in three
legible reading panels. Real browser capture found clipped class-task buttons;
interactive task slides now grow with their content. The canonical capture passed
150desktop/mobile states across questions, wrong answers, hints, solutions, games
and controls, with no external requests or customer writes. Automated preview
grading is isolated from human preview sessions. With65native slide previews and
25student-player contact pages (36images total), the same production model in a
fresh session returned PASS with zero findings. This is still an isolated teaching
example, not a real-student reliability streak or owner teaching approval.


Live integration verification found native Google comment/reply IDs containing
internal dots, which the initial adapter rejected before collecting feedback.
The boundary now accepts dotted identifier segments while rejecting path/query
characters and dot-only segments. A regression covers real-shape IDs and unsafe
alternatives. The disposable integration probe uses only private archive files,
never customer bookings or scores.

## 2026-11-26 — Scoped slide repair for fresh native drafts

PR #104's independent critique is already present in native preparation. It checks
the complete lesson against rendered evidence in a fresh same-model session.
Native preparation records one automatic reviewer-driven repair and reviews the
result again. The legacy critic, artifact catalog, classic game engine and
candidate gallery were retired. Native games use ten to twelve ordered rounds
with difficulty recorded per result (#141). PR #104's answer- and hint-driven
selection of the next unseen question has no native equivalent.

In the synthetic native preparation test, the reviewer requests a change to
`slide-2`. The author supplies the corrected slide but also reverses slide order,
changes another slide's private notes and rewrites a homework prompt. Previously
those changes reached the second review. Now, when every finding names an
unambiguous slide ID, the authoring step takes only those slides from the response
and retains the parent order and related artifacts. The complete assembled draft
must pass validation and independent review. Missing or duplicate replacements
and broken references fail before re-review. Other findings retain whole-bundle
repair, including findings that span slides and homework. The model still returns
a complete proposal using the existing schema.

Evidence: `tests/unit/native-preparation-review.test.mjs` uses an isolated synthetic
booking, stubbed creator and reviewer, and checks the full bundle received at
the second review. This local check does not establish teaching quality or native
Google conversion behavior.

### Fraction diagrams in generated lessons

A synthetic elementary lesson described a shaded strip but showed only repeated square characters after a review requested a diagram. The author can now specify the relative cell widths and the number of shaded cells in a partition bar. The player, native slides and homework render the same geometry. Use equal widths for fraction examples and unequal widths only when illustrating why equal parts matter. Compare the original and repaired slides at desktop and mobile widths, including the order of both fractions and the comparison sign. The native export regression in `tests/unit/native-learning-bundle.test.mjs` also checks the question diagram reaches the homework document.

### 2026-11-30 acceptance P1 C and P2 C/G/F — booking-driven preparation

Synthetic reproduction: a confirmed booking with saved family goal, school topics,
level and duration stopped at `missing_brief` until a tutor repeated its goal and
supplied prior knowledge. Changing booking requests, report coverage, homework
grades and prerequisite evidence did not change the actual generation context.
Family evidence arriving after that first attempt also left the job paused.

Preparation now uses the stated booking/family/plan goal with its source. Unknown
readiness remains unknown and selects diagnostic checks, visible worked bridges
and supported alternatives before independent practice. Tutor-confirmed overrides
remain separate. The existing authoring, rendering, validation, fresh independent
review and explicit human release gates remain in place. Family free prose is
projected to known curriculum terms for independent review; raw wording stays out
of reviewer context. Uninterpretable curriculum requirements still cannot acquire
an automatic review pass. Untouched missing-brief jobs can resume when sufficient
family evidence arrives; sealed candidates and other pause reasons are preserved.

The actual authoring context includes source-labelled family answers, plan goals,
recommendations, prerequisite states, reports, homework and games. Student identity,
material URLs and intake/assembly refresh timestamps are excluded from that
projection. Context hashes bind the serialized prompt context. No skill IDs or
customer assignments are migrated or replaced.

`tests/unit/native-booking-authoring-context.test.mjs` captures the real CLI
boundary's serialized prompt using a synthetic executable, checks 37 independent
field changes against the authoring hash, exercises no-tutor-input worker flow and
fresh reviewer orchestration, and verifies booking-owned questionnaire answers and
late-arriving family evidence. Every reproduced defect failed before its fix.
These are simulated regressions, not real model/Google acceptance or visual approval.

Integration prerequisites: #192/#182 native privacy, alignment and freshness
(commit `019c3a3` here; equivalent files are present in #165 at `2d3da12`),
Q1 `6d490c3a15b48d959c6aba73ddf12e10dec473ea`, and F1
`5dc7d1957453fd32d9a2cd243108415535a5bf95` plus reviewed correction
`69f2db34e647ea750d36ec002c455dc2312e3595`. Q1/F1 remain separate prerequisite
commits; this change does not edit their generator, selectors, routes or templates.
Preparation calls Q1's exact `getBookingDiagnosticEvidence` reader, retains its
family-diagnostic provenance, immutable answers, model/version/failure and evidence
hash, and projects only necessary intake fields from its context. This context can
supply the goal even if an earlier booking intake snapshot was empty. Queued and
untouched missing-brief jobs refresh at the existing claim/reconciliation boundary;
authored/sealed jobs retain their original evidence.

F1 selectors supply at most three visible stable targets and eight relevant
prerequisite diagnostics, their qualified earlier-grade refs, citations and annual
restrictions. The corrected F1 `restrictions[]` retain resolved S6 citations
(URL, document hash, pages, evidence), and `restrictionCoverage: 'partial'` stays
explicit; `not-flagged` is never exam certification. An explicit questionnaire
focus uses its exam's placements and earlier foundations. Unsupported/ambiguous track selection stays empty; it never becomes
an all-grade skill dump. Only compatible `moe-*` question IDs enter visual authoring,
with prior assignment exclusions, private canonical-answer validation and source
hash receipts. The exact selected curriculum, diagnostics and source IDs enter the
actual prompt/context hash. The dedicated official-source regression supplies a
canonical synthetic response; this is not real generated teaching acceptance.

Q1's migration 065 collides with #165's report-material migration and must be
allocated uniquely by integration owners. Do not register both under one version.

A fresh actual staging structured probe at 2026-11-30 17:31:53 UTC used configured
model `gpt-5.6-terra` and returned exit 1, classification `quota`, no valid structured
result. Therefore no two-history real lesson generation, native Google artifact
creation, real fresh reviewer success or human artifact/rule approval is claimed.
Q1 separately reports successful local questionnaire model calls; these do not
establish staging lesson generation or native Google artifact acceptance.
No deployment or publication was performed; live acceptance remains blocked.

Final verification on the combined prerequisites and this patch:

```sh
# Disposable Linux container: node:22-bookworm, Node 22.23.5, locked npm ci,
# Chromium 156, CHROME_BIN=/usr/bin/chromium; tracked-source export with Git index.
npm ci --no-audit --no-fund
npm run build
npm test
npm run check:ci
node scripts/native-authoring-manifest.mjs --check
node scripts/native-renderer-manifest.mjs --check
```

All commands exit 0. Full suite: **1,826 passed, zero failed, 31 skipped** out of
1,857 tests. All 31 skips are the existing backup-restore checks requiring the
unavailable sqlite3 CLI; they are not preparation checks. Type gate: three baseline
warnings. The first combined run exposed the stale renderer fingerprint caused by
F1's source-selector addition; regenerating the immutable receipt fixed its
regression, and the entire suite was rerun. No customer material was rewritten.

Additional fresh focused command on local Node 26.8.1:

```sh
node --test tests/unit/native-preparation-brief*.test.mjs tests/unit/native-lesson-{jobs,worker}.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/native-validation.test.mjs tests/unit/native-booking-authoring-context.test.mjs tests/unit/visual-generation.test.mjs tests/unit/curriculum-selection.test.mjs tests/unit/official-questions.test.mjs tests/unit/booking-questionnaire.test.mjs tests/unit/native-learning-bundle.test.mjs
git diff --check
```

**136 passed, zero failed/skipped**; whitespace check exits 0. The new regression
file has ten cases, including empty intake snapshots, generic family goals with
known topics, immutable Q1 answers, qualified earlier-year revision and corrected
F1 restrictions. Before-fix failures were retained in the implementation session;
no incorrect expectation was weakened. Runtime model/Google boundaries in these
checks remain synthetic.

Focused closure files (prerequisite-owned files are excluded):

- `src/lib/server/native-learning/{preparation-brief,authoring,jobs,worker,preparation-review,review-alignment}.ts`
- `src/lib/server/native-learning/{authoring-manifest,renderer-manifest}.json`
- `src/lib/server/lesson/visual-generation.ts`
- `src/lib/learning/deck/{rules,review-rules}.ts`
- `scripts/native-authoring-manifest.mjs`
- `tests/unit/native-booking-authoring-context.test.mjs`
- `tests/characterization/student-games.test.mjs` (existing #182 preparation-horizon fixture adjustment)
- `docs/quality/learning-feedback.md`


### H1 — durable edit/delivery reciprocity (synthetic concurrency regression, 2026-11-30)

The independent renewal probe reproduced a native POST after delivery reserved the
same Doc during token refresh; discovery also admitted Sheet-assigned homework
before local delivery rows existed. The focused correction adapts PR178's
`homework_edit_pending`, prior-review history and exact post-apply review semantics
through migration 067. Existing assigned/released documents and history stay intact.

`feedbackHomeworkHeld(docId): boolean` in `learning-feedback/store.ts` is synchronous
and durable. Delivery must consult it in the same SQLite transaction that reserves
or publishes the exact document. Lease expiry, worker restart, cancellation, new
feedback, uncertain writes and failed reviews never release it. Only passing
independent post-apply review clears the exact reviewed attempts; guidance-only
acceptance cannot release an artifact edit. Native writes additionally recheck local
reservation and attempt/lease state after authentication, immediately before transport.
Discovery reads the Native Materials/Assignments Sheet and requires the exact
material ID, learner, booking, export hash, URL and draft/unassigned state.

Focused synthetic regressions cover the real transport adapter with token renewal,
real SQLite plus a fresh process, migration backfill, failed/uncertain edits, previous
unresolved edits in full-document review, and assigned discovery before local delivery.
These are regression evidence, not live acceptance. The L1 delivery owner must wire
atomic reciprocal checks to the exported helper before combined acceptance. R1
still needs usable staging quota, actual Google correction/reviewer evidence and
explicit human artifact and separate reusable-rule approvals. No deployment or
external write was performed for this correction.


### H1 final Sheet and alias fences — coordinator correction

Independent review reproduced two remaining write-boundary defects: a Sheet assignment could change during token renewal without a local delivery reservation, and a released alias could point at the same Doc under another material ID. New regressions failed before correction. The transport now awaits the final live Sheet check after authentication and refuses a changed/expired authentication generation rather than carrying a stale check to the write. The callback ends with synchronous local attempt/hold/reservation validation. All material references to the exact Google file ID are considered; a released or non-draft-assigned alias prevents in-place correction while a uniquely bound private draft remains eligible.

Fresh coordinator focused command across feedback store/Google/workflow/hold migration/learning migrations/native homework/preparation review: 115 passed, zero failed/skipped. Live Google/human lineage remains unverified; L1 reciprocal consumers and combined independent review are still required.

### 2026-11-30 — acceptance L1: partial coverage and practice authorization

Status: safety fix simulated-verified; full L1 acceptance remains partial. Synthetic
objective B was marked not taught while the tutor selected whole practice files
containing B. The report stack accepted that selection. The first three new unit
regressions failed before the fix (including a queued release becoming visible
following a coverage correction). A fourth reproduced an older authorization
reviving after coverage was changed and then restored.

The report now resolves exercise objective IDs from the sealed authored bundle.
Each chosen whole file must have known objective mappings and all of them must be
confirmed taught in the current native report. Suitable homework can be reused
while an unsuitable games file stays private. Free-text coverage cannot establish
objective identity. Unknown mappings stay unknown. The ordinary form removes
unsuitable selections, explains the preparation/review requirement, and still
files the report with one confirmation. Crafted unsafe requests roll back both
report and delivery intent. Delivery, retry and the timer's effective approval
view recheck coverage. The release identity includes the exact report filing,
coverage token/objectives and existing content binding, preventing restored
checkboxes from reviving an old grant. Original Drive files, material/skill IDs,
student results, owner gate and delivery identity/retry/privacy checks are retained.

Inspected sources before editing: origin/main `48537a3`, #179 (already merged),
report stack #184 `efcb2bd`, #185 `ee0c902`, #186 `8911b45`, and #165 `2d3da12`.
Those PRs had no submitted reviews, conversation comments or inline review comments
at inspection. The report stack was reused locally as separate prerequisite
commits; none of #165's unrelated booking, authoring or curriculum changes was
imported. The full simulated chain was verified in an immutable export of #165
with this focused diff applied, because its next-lesson assertions require the
existing richer preparation-evidence implementation (`f434995`, the #182 stack).
The report-stack-only base does not contain that preparation prerequisite.

Verification (all external authoring/Google boundaries synthetic):

- `node --test --test-name-pattern='L1:' tests/unit/lesson-delivery.test.mjs`:
  initially 3 failed; the same cases passed after the fix.
- `node --test --test-name-pattern='restoring old coverage' tests/unit/lesson-delivery.test.mjs`:
  initially failed with games/homework visible; passed with filing-version binding.
- `node --test tests/characterization/report-api.test.mjs tests/characterization/report-page.test.mjs tests/unit/lesson-delivery.test.mjs tests/unit/native-homework-share.test.mjs tests/unit/native-games-approval.test.mjs tests/unit/native-games-google.test.mjs tests/unit/report-prepopulate.test.mjs tests/unit/report-records-coverage.test.mjs`:
  113 passed, 0 failed/skipped.
- `node --test tests/unit/migrations.test.mjs`: 22 passed, 0 failed/skipped.
- `npm run build`: exit 0 on this branch and the #165 validation export.
- `node tests/browser/report-journey.mjs`: exit 0; synthetic desktop 1280×800 and
  mobile 390×844, one filing, suitable-only selection, retry and no overflow.
- In the #165 validation export,
  `node --test tests/characterization/lesson-loop-integration.test.mjs`: 1 passed;
  actual local HTTP report → simulated Google homework access/game practice →
  student submission → tutor assessment → next-booking evidence. Its assertions
  about richer next-lesson context were retained. The fixture now supplies normal
  Drive metadata and recognizes hashed build chunks so it never accidentally
  invokes the real model. It explicitly supplies tutor preparation and a synthetic
  authored bundle; this is not booking-only or real-service acceptance.
- `npm run check:ci`: fails with the same 6 errors / 3 warnings on the untouched
  report-stack baseline and this patch using the shared installed dependencies
  (hooks Handle typing and three Google-start call signatures). No new diagnostics
  in changed files. Local `$app/tsconfig` bootstrap was required; it is untracked.
- RTL detector on the report page: 0 errors/warnings. `git diff --check`: exit 0.

Remaining engineering: this patch conservatively blocks unsuitable whole files;
it does not filter/rebuild a replacement Doc/game file, regenerate missing
exercises, or introduce a prerequisite/diagnostic exception selector. The current
publisher creates a complete booking-bound lesson receipt and the job is unique
per booking. A supported practice replacement lifecycle must use the existing
pipeline while preserving assigned identities and obtain exact human content
approval; changing preparation authoring is outside this report-surface patch.
Direct native Google content edits are not proved equivalent to the sealed authored
objective mapping by these simulations. Full L1 acceptance is withheld.

External/human evidence still required: real configured Codex recovery after the
audit's quota failure; real Google practice contents/permissions and student
opening/playing; actual report-to-assessment/next-lesson lineage; explicit human
artifact approval and any separate reusable-rule approval. These services were
not re-probed and no live claim is made. No real content was generated, published,
shared, sent or deployed, and no customer records or prohibited local directories
were read. Rollback is the focused commit's revert; prerequisite report commits
remain independent. No PR was created, pushed, merged or taken over.

## 2026-11-30 — L1 partial coverage and exact publication boundaries

Acceptance baseline: `<private-evidence-path>`, L1/G;
acceptance remains withheld. This supersedes the earlier whole-file rejection
candidate's incomplete delivery behavior. Original report stack 465dddc,
4375f9e, cc2710d, 8739904, 8e89cd3 and b62c915 was reused, not reimplemented.
Inspected origin/main 1c6f64a and PR165 head 2d3da12 plus PR184–186 conversation,
reviews and inline comments (none returned). No whole integration merge.

Observed: a report correction during awaited Drive read could publish games
from stale coverage; stored report grants could complete publication after the
owner gate closed. Homework approval pinned export inputs but not the editable
Doc. Rejecting mixed A/B files protected privacy but did not complete L1.

Changes:

- Report overlays carry exact local authorization guards through async work.
  Games reread the current approval before their synchronous commit, then check
  report filing, learner, receipt and grant again inside the transaction.
- Owner gating applies to consuming report grants and final publication.
  Already released access and independent manual Sheet decisions are retained.
- Report confirmation binds the actual Google Doc revision and content digest.
  The tutor can open the exact Doc from the report form. Content changes require
  renewed approval; checks run before grants and final readiness. Original Drive
  files and tutor edits are never overwritten by coverage preparation.
- Mixed practice queues a private version. Suitable A homework/round IDs are
  reused, missing A homework/rounds use the existing structured generator, full
  validator, native/player renderers and fresh independent reviewer. Generation
  and review are durable before Drive writes, so a storage retry reuses them.
  Newly prepared content requires explicit exact human approval. Report filing
  remains one routine confirmation; it never manufactures an artifact approval.
- An explicit tutor diagnostic/prerequisite choice can include a named untaught
  objective. Its provenance remains diagnostic, never taught or a confirmed gap.
- Migration 068 is reserved for coverage practice. Coordinator assigned 065 to
  report authorization, 066 to questionnaire and 067 to H1 durable edit holds.

Regression evidence (synthetic SQLite and mocked external seams only):

- Immutable b62 adversarial tests reproduced 2/2 failures: stale correction
  exposed two games, and the closed-gate timer exposed two games plus homework.
  Both original assertions now pass, with the correction actually reaching false
  coverage during Drive read. The source adversarial file was not edited.
- Baseline delivery restored temporarily for the new tests: edited Doc was shared
  (1 instead of 0), and mixed A/B selection raised practice_coverage_mismatch.
  Restoring the implementation makes both pass. The mixed test releases A-only
  homework and rounds, checks exact suitable A reuse, fills missing work, requires
  review/human approval, preserves the original receipt, and retries a lost Drive
  acknowledgement without repeating generation/review.
- `node --test tests/unit/lesson-delivery.test.mjs tests/unit/homework-approval.test.mjs tests/unit/native-homework-share.test.mjs tests/unit/native-games-approval.test.mjs tests/unit/native-games-publish.test.mjs tests/unit/native-games-google.test.mjs tests/unit/native-results.test.mjs tests/unit/report-records-coverage.test.mjs tests/unit/report-store.test.mjs tests/unit/report-prepopulate.test.mjs tests/unit/migrations.test.mjs tests/unit/learning-migrations.test.mjs`: 145 passed, zero failed/skipped.
- `node --test tests/characterization/report-api.test.mjs`: 15 passed.
- `node tests/browser/report-journey.mjs`: synthetic desktop/phone journeys pass.
- `npm run test:pilot:browser`: all four scripts pass; native-player evidence
  reports 17 images, 98 states and unchanged customer tables in its disposable DB.
- `DB_PATH=<private-evidence-path> npm run build`: passes. An earlier default
  build encountered this checkout's unshipped 067 prototype table after renumbering;
  no table/data was dropped to work around it. Fresh test databases use 068.
- `npm run check`: fails, 264 errors/3 warnings. A temporary diagnostic config
  extending generated `.svelte-kit/tsconfig.json` reduces this to six existing
  errors in hooks and three OAuth redirect call sites, and three warnings. No
  affected-file diagnostics; shipped tsconfig/dependencies were not changed.
- RTL detector on the report page: zero errors/warnings; `git diff --check` clean.
- `node --test tests/characterization/lesson-loop-integration.test.mjs`: still
  fails at unchanged `familyReported.schoolTopics` assertion. Requires the P1/P2
  owner's preparation/context integration. No next-lesson assertion was weakened.

H1 reciprocal edit/delivery hold is a separate pending integration: coordinator
owns helper `feedbackHomeworkHeld(docId):boolean`, durable
`homework_edit_pending`, migration 067, feedback store/worker/Google and final
transport fence. This owner retains homework-share. Share reservation and final
publication must check that helper inside the same SQLite transaction; grants
must also recheck it synchronously. Two real-store applying/reservation probes
were reproduced red against this pre-H1 stack. Do not claim combined H1 closure
until its actual helper is integrated and those regressions pass.

External acceptance blockers remain the audit's real Codex quota failure,
unverified real Google generation/conversion and partial-coverage release,
real independent review/human artifact approval, and live browser/OAuth evidence.
No live artifacts, messages, approvals, deployments or publications were made.
No preparation/context or feedback worker files were edited. Unit mocks prove
regressions, not real Google/Codex acceptance or teaching quality.


### H1 — durable edit/delivery reciprocity (synthetic concurrency regression, 2026-11-30)

The independent renewal probe reproduced a native POST after delivery reserved the
same Doc during token refresh; discovery also admitted Sheet-assigned homework
before local delivery rows existed. The focused correction adapts PR178's
`homework_edit_pending`, prior-review history and exact post-apply review semantics
through migration 067. Existing assigned/released documents and history stay intact.

`feedbackHomeworkHeld(docId): boolean` in `learning-feedback/store.ts` is synchronous
and durable. Delivery must consult it in the same SQLite transaction that reserves
or publishes the exact document. Lease expiry, worker restart, cancellation, new
feedback, uncertain writes and failed reviews never release it. Only passing
independent post-apply review clears the exact reviewed attempts; guidance-only
acceptance cannot release an artifact edit. Native writes additionally recheck local
reservation and attempt/lease state after authentication, immediately before transport.
Discovery reads the Native Materials/Assignments Sheet and requires the exact
material ID, learner, booking, export hash, URL and draft/unassigned state.

Focused synthetic regressions cover the real transport adapter with token renewal,
real SQLite plus a fresh process, migration backfill, failed/uncertain edits, previous
unresolved edits in full-document review, and assigned discovery before local delivery.
These are regression evidence, not live acceptance. The L1 delivery owner must wire
atomic reciprocal checks to the exported helper before combined acceptance. R1
still needs usable staging quota, actual Google correction/reviewer evidence and
explicit human artifact and separate reusable-rule approvals. No deployment or
external write was performed for this correction.

### L1/H1 consumer integration — final local verification

Actual H1 chain reused: aa764b8 → 6d7a619 → 01b4b93, locally cherry-picked as
776a6c1 → 82cc287 → ec7bac5. Only registry/documentation conflicts were resolved,
retaining both migrations 067 (H1) and 068 (coverage practice). No H1 store,
worker, Google or transport implementation was duplicated or rewritten here.

Homework sharing imports the actual synchronous `feedbackHomeworkHeld(docId)`.
It checks the hold in the transaction reserving `native_homework_delivery`, in
both sides of awaited approval/content reads, in the grant reservation
transaction, and inside `publishHomework`'s `BEGIN IMMEDIATE`. A held/uncertain
Doc earns no new grant/readiness; any obsolete attempted grant is revoked.
Manual Sheet decisions and historical document/assignment records are retained.
The feedback owner's matching `feedbackDeliveryStarted` check prevents a new edit
from starting after the reciprocal delivery reservation.

Red/green evidence against the actual helper/migration (no stub export): before
consumer changes, applying and failed-verification homework edits still became
visible (1 instead of 0); delivery-first reservation already blocked feedback.
After consumer changes, all three lifecycle tests pass. Two additional tests
inject durable SQLite hold state at the awaited grant/final-publication seam and
use the real store helper to prove both consumer guards. These are synthetic
boundary fixtures, not live Google evidence. Successful exact post-review clears
the real hold and the retained report decision delivers the same Doc on retry.

Fresh final commands/results:

```text
node --test tests/unit/lesson-delivery.test.mjs tests/unit/homework-approval.test.mjs tests/unit/native-homework-share.test.mjs tests/unit/native-games-approval.test.mjs tests/unit/native-games-publish.test.mjs tests/unit/native-games-google.test.mjs tests/unit/native-results.test.mjs tests/unit/report-records-coverage.test.mjs tests/unit/report-store.test.mjs tests/unit/report-prepopulate.test.mjs tests/unit/migrations.test.mjs tests/unit/learning-migrations.test.mjs tests/unit/learning-feedback-store.test.mjs tests/unit/learning-feedback-google.test.mjs tests/unit/learning-feedback-workflow.test.mjs tests/unit/learning-feedback-hold-migration.test.mjs
218 passed, 0 failed, 0 skipped; exit 0.

DB_PATH=<private-evidence-path> npm run build
exit 0.

node --test tests/characterization/report-api.test.mjs
15 passed, 0 failed; exit 0.

node tests/browser/report-journey.mjs
syntheticOnly:true, desktop+phone, ok:true; exit 0.

node --test tests/characterization/lesson-loop-integration.test.mjs
1 failed; unchanged familyReported.schoolTopics assertion at line 126;
requires P1/P2 preparation/context integration. Exit 1.

npm run check
264 errors/3 warnings; exit 1. Temporary generated-config diagnostic:
6 errors/3 warnings, only preexisting hooks/OAuth surfaces; config removed.

git diff --check
exit 0.
```

L1 implementation commit `a239347` changes the delivery/game/approval/homework
boundaries, adds `coverage-practice.ts`, `homework-approval.ts` and migration 068,
and connects the existing report route/loader/page. QA changes are
`lesson-delivery.test.mjs`, `homework-approval.test.mjs`, report browser/HTTP
fixtures and the synthetic loop's new Doc token; its next-lesson assertions are
unchanged. The following consumer commit changes only `homework-share.ts`, its
regressions in `lesson-delivery.test.mjs`, and this record.

Integration order: reused report stack → a239347 → actual H1 chain → consumer
commit. If the coordinator already carries equivalent report/H1 commits, apply
only the two focused L1 implementation/consumer changes and preserve registry
065/066/067/068. The parent has newer main/Q1/F1/M1 work; it was not imported into
this branch. P1/P2 next-lesson integration and independent combined review remain
required. Real configured Codex quota, real Google artifacts and partial-coverage
review/release, explicit artifact/rule approvals, and live OAuth/browser proof
remain external acceptance gates. No deployment, publication, customer message,
charge, approval invention or private student/pricing read occurred.


### H1 final Sheet and alias fences — coordinator correction

Independent review reproduced two remaining write-boundary defects: a Sheet assignment could change during token renewal without a local delivery reservation, and a released alias could point at the same Doc under another material ID. New regressions failed before correction. The transport now awaits the final live Sheet check after authentication and refuses a changed/expired authentication generation rather than carrying a stale check to the write. The callback ends with synchronous local attempt/hold/reservation validation. All material references to the exact Google file ID are considered; a released or non-draft-assigned alias prevents in-place correction while a uniquely bound private draft remains eligible.

Fresh coordinator focused command across feedback store/Google/workflow/hold migration/learning migrations/native homework/preparation review: 115 passed, zero failed/skipped. Live Google/human lineage remains unverified; L1 reciprocal consumers and combined independent review are still required.

## 2026-11-30 — L1 native revision and diagnostic suitability revalidation

Acceptance audit L1 remains **SIMULATED_VERIFIED** for these source regressions;
R1 live acceptance is still blocked by the configured staging model quota. No
human artifact or reusable-rule approval is supplied by this change.

Two independently reproduced bypasses are corrected in the existing report /
native practice flow. A renewed live Doc token could release a tutor-edited
replacement with the previous bundle review; explicit diagnostic choice could
release ordinary untaught exercises without any candidate. The regression first
observed one visible homework Doc and two visible games respectively.

Replacement homework now uses `readFeedbackSnapshot`, actual native PDF evidence
from `feedbackVisualEvidence`, and the existing fresh same-model
`reviewNativeCandidate` boundary. Its context names taught objectives, diagnostic
objectives and their distinct provenance, and treats generated JSON as reference
only. Native revision/content readback fences review and the subsequent human
approval. Edited, failed, quota-blocked and legacy candidates retain their exact
Doc and review/finding lineage, invalidate the old human token and stay private.
A passing re-review returns for a later exact human approval; it cannot deliver
on that same request. Edits after approval reopen review before delivery.

Diagnostic choice now requests preparation. Suitable taught questions retain
stable IDs; ordinary untaught questions cannot be reused by changing labels.
Selected diagnostics require new relevant questions, givens, guided support and
hints, plus pedagogical suitability review against unknown readiness. Both native
and generated review rules explicitly reject unsuitable advanced independent
practice. Actual report coverage remains false; no mastery/gap is inferred and no
second routine report filing is required. Original receipts, customer histories,
H1 reciprocal holds, alias fences and final publication guards are preserved.

Focused prerequisites were reused from the cited L1/H1 commits, rather than a
whole integration import. Migrations 065/066/067/068 retain their coordinated
numbers and ascending order. The authoring fingerprint includes the changed
practice/native evidence boundary. The native practice table is declared in the
existing storage inventory. The H1 future-booking test uses the real preparation
claim fence with an explicit synthetic horizon, matching the parent's P1 tests.

Exact commands, results, integration prerequisites and remaining evidence limits
are recorded in [the bounded verification record](2026-11-30-l1-native-revalidation.md).


## 2026-11-30 — Wording corrections and future lesson guidance

A synthetic wording edit could replace the multiplication sign in `8 × 2` with division while retaining both numbers. Both proposal validation and native application now compare mathematical notation across the complete text target. The regression covers operators, decimals, powers, variables, ratios and named angles. The fresh reviewer still checks meaning, calculations and wording. A model can change mathematical meaning using prose alone.

In the isolated workflow case, simulated tutor acceptance authorized one native wording change after proposal review. A second review examined the applied edit. Subsequent booking drafts received zero, one and then zero guidance entries as the tutor separately approved and revoked the future rule. Previously authored drafts retained their exact bundles. The collector and tutor evidence export retained the original failure when feedback changed and the failed application review when an accepted edit needed a retry.

Run `node --test tests/unit/learning-feedback-*.test.mjs tests/unit/native-preparation-review.test.mjs` for the repeatable case. These tests use temporary SQLite state and controlled Google and model responses. The native player browser smoke checks actual student-facing states and verifies that the database bytes are unchanged. The evidence export and its operator instructions are in [Feedback and independent review](learning-feedback-loop.md).

A paired run used the actual `gpt-5.6-terra` author, the approved guidance from the synthetic booking workflow and the existing one-field revision mode. The first slide changed from “מבינים את ההתפלגות” to “מה השטח מספר לנו על הקבוצה?”. The full bundles were otherwise equal. Independent review verified all eight before/after image hashes, inspected the opening slide at native size, and found that the other three contact sheets were byte-identical. The two highlighted 19% bands still support the displayed 38%. The calculation is visible with the question, so this opening supports discussion. The bundle SHA-256 changed from `11c7b0b4b1584e7326bc1a0fc1d4d775d9b52e953eaaf1e263d6d19d9b155dc9` to `b0b0b425da31027658e9095f2f7e6a972fed5080504f1cc2a347fb3ee33629ac`.

A second run used full booking authoring with the production worker’s one-hour lease. It generated the exact opening question on the first slide (bundle SHA-256 `e971f7bedb593da7862aab98e32bef6996752031dc4c72f211422869cbc6c2c5`). Independent inspection found the expected answer in private notes. The question also appears in body copy and points to a curve absent from that slide. This draft needs teaching review before release. An earlier test harness used the default ten-minute claim and the lease guard correctly refused its late save.

## 2026-12-01 — Bounded linear-equation alignment and fresh admission

A synthetic grade8 family request, “משוואות קוויות עם נעלם אחד”, was admitted for authoring but rejected by local review before rendering. Q1 selected no curriculum target. Live whole-clause aliases now distinguish explicit first-degree equations from the broader “משוואה עם נעלם אחד”; single-variable wording never implies linearity. Q1 and preparation share the existing earlier-foundation eligibility contract, retaining `math-7:alg.eq.linear`, original citations, hidden-ancestor exclusions and unknown mastery. No catalog identities or titles change.

Equation alignment requires a bounded first-degree solve task (including solve-and-check wording) or an explicit arithmetic method with first-degree worked math. Titles, agendas, negated/injected directions, powers and multiple variables cannot supply that evidence. Independent rendering/review remains required. Fresh authoring checks the same goal/prior admission statuses as review before engine discovery or generation and raises `native_review_blocked` on unsupported input. Cached candidates return verbatim; the frozen v1 receipt vocabulary is unchanged. Retry/job/context behavior belongs to the separate integration work.

Regressions: `tests/unit/native-linear-alignment.test.mjs`, `booking-questionnaire-curriculum.test.mjs`, `native-booking-authoring-context.test.mjs` and `native-preparation-review.test.mjs`. Numeric prompts are minimal synthetic scope fixtures; these tests are not live acceptance proof. No live model/Google invocation, booking rewrite, approval, publication or deployment is included. The authoritative November30 audit and historical receipts remain unchanged.

## 2026-12-01 — Show the pre-attempt explanation denial to independent reviewers

The real isolated B2 review inferred a solution leak from a visible full-explanation button. The existing renderer already clicked that button before an attempt and required the exact try-first denial; no answer-release defect was reproduced. Review evidence now captures this tested state as `solution-denied` for each fully exercised task at desktop and phone widths. Later game rounds retain their bounded initial-only captures. Reviewer policy distinguishes control presence from answer release, preserving all initial-content and attempt-gating requirements.

Regression: the evidence plan lacked the denial state before the patch. Afterward57 focused player/validation/preparation checks pass. A real Chromium fixture smoke captured108 states in18 montage images, including both viewport denial states; the isolated sentinel database stayed unchanged. The inspected first montage shows the denial before attempts and the separate legitimate post-attempt solution. The actual retained B2 plan fits178 frames including exploration/final-game states within the unchanged180-frame cap. This is renderer/fixture evidence, not a new model verdict, live student delivery, or Google-native lesson acceptance. The original unknown B2 verdict was not reconstructed and no retry/approval occurred.
## 2026-12-01 — retained B2 normal-region scope rejection (local fix; acceptance open)

Observed: exact source `76ee24e9a6c1c34bad3dce8d93d8558f9026ffbf` rejected both retained synthetic bundles despite the verified goal clause `{concept:"normal distribution",action:"teach"}`. Readiness remains `{concept:"readiness",action:"unassessed"}`. Parent `0ed0151972b7327da374d9122462d07e2c6e2ee3fe37d14b9f3629ceae724f5a` and creator-repaired child `6a1f151026df09e494309db7a72f1b770c8fb6113f07e8e8ebb1437be4ba0a17` contain genuine curve/spread/standardized-position teaching. In particular, unchanged task t3 asks learners to construct the central 68% region on a structured normal model. This is a deterministic scope-recognition blind spot, not evidence of missing normal-distribution work.

Fix: `review-alignment.ts` recognizes a learner region instruction with a quantified percentage/standardized-position target, bound to an existing normal-model region task. It does not infer scope from titles, objectives, agendas, source IDs, a decorative model, or the concept label alone. Normal-distribution labels are excluded from the generic keyword activity/relation path. Frozen v1 vocabulary, goal interpretation, unknown-readiness handling, prerequisite fences, schema/math validation and independent review remain unchanged. This deliberately bounded evidence path does not recognize every possible normal-distribution lesson or prove mathematical correctness/mastery.

Portable regression: `tests/fixtures/native-alignment/retained-normal-region.json` contains complete unchanged t3 excerpts separately extracted from the actual retained synthetic parent and child, their original version/context/file hashes and distinct excerpt provenance. These are minimal regression inputs, not rewritten or newly generated lessons. Tests establish both fail against the old functions and pass with the fix, while negation/injection, unrelated histogram/mean/percentage/equation work, label-only claims, metadata and model-only decoration fail. Alternate Hebrew/English learner instructions avoid requiring an exact stock phrase. Existing fraction/percentage scaffolding, linear-equation, curriculum/hidden-reference, review, worker and retry checks are included in local focused validation.

Evidence boundary: local retained-full-bundle replay accepts scope for both original bundles without changing the goal or either candidate. A fresh isolated build and full type check use matching-lock existing dependencies and a private generated `$app` type path; the full check reports zero errors and the three existing warnings. This local code/fixture verification does not close the independent product audit. The first durable reviewer report remains revise; the child's missing second report is not reconstructed from the pass-only source inference. The visible full-explanation control finding needs separate reviewer calibration against the renderer's passed try-first probe; this fix changes neither UI/privacy nor review/repair limits.

No model/Google calls, live database access, retry, counter/receipt change, artifact edit, push or deployment occurred. Existing A failed attempt2/repair1, B cancelled and B2 failed attempt2/repair1 are untouched. Any subsequently authorized normal retry must use the existing API and cached child, and still needs a fresh independent review plus actual native Google artifact/ACL/render evidence and owner teaching acceptance. No local scope result substitutes for those gates.

Independent review of the first normal-region matcher found a scope bypass: a region-like prefix and later percentage could accept a square-area question carrying the unchanged normal stimulus. The correction matches the entire bounded learner instruction after removing only supported math delimiters. Unrelated objects and trailing clauses/commands cannot supply normal-region evidence. The exact square and appended-command cases fail before the correction and pass afterward as rejection tests; both original full retained bundles still pass topic scope unchanged.97 combined alignment/context/review/privacy/worker checks pass. This recognizes scope only; mathematical and teaching acceptance, a fresh actual independent review and native Google proof remain separate. The separately reviewed pre-attempt denial captures and both manifest contracts are retained.

## 2026-12-01 — separate pre-attempt and earned-feedback evidence sheets

Observed: the retained B2 t3 review attributed the darker central 55–75 region in a mixed-state contact sheet to initial. Root and independent visual inspection confirmed initial/solution-denied have uniform pale whole-curve fill and empty selectors; the darker region belongs to post-attempt feedback. The actual failed reviewer report remains durable history; the older handoff cause remains unknown.

Fix: only student evidence packaging changes. Stable phase-family grouping keeps initial, solution-denied and exploration apart from incorrect/tutor-attempt, hint, correct-assisted, solution and completion. Each sheet still contains at most six tiles at the existing density and size. Viewport/task remainders can share their own phase family; capture order within each family is preserved. Raw-file IDs in captions and report.json sheet mappings retain task/state/viewport and source-version provenance. No captures, assertions, grading, runtime/UI, privacy or review criteria changed. Unknown states and capacity overflow fail closed before contact-sheet rendering. Both manifest scripts were refreshed and verified; authoring bytes remain unchanged.

Validation: a meaningful red/green regression detects mixed phases, exact-once IDs, stable ordering, multiple viewports and the 180-raw/31-sheet remainder rejection.50 focused evidence/preparation/name tests pass. The retained full, unchanged synthetic candidate ran in actual local Chromium:178 raw frames (88 entry/exploration +90 post-attempt),30 sheets, database hash unchanged, no runtime errors; every frame mapped exactly once, initial/denial ordering and all image bounds checked. Capacity is ceil(88/6)+ceil(90/6)=30; there is no density change or budget expansion. Student montages total1,937,524 bytes (largest95,227); combined with the retained11 native-image manifest entries,41 images total6,245,960 bytes, below128/32MB. Existing8MB/20-megapixel/height guards remain. Validation-budget tests also pass. Desktop/mobile t3 sheets and correct-assisted raw frames were visually inspected: entry/denial controls are empty, and earned central shading is separate.

Build and full typecheck pass in an isolated RAM-backed scratch checkout using existing dependencies and private generated $app types (0 errors,3 existing warnings). Initial filesystem attempts failed with ENOSPC; missing generated KaTeX assets were restored for browser verification. Logs, all local frames and report mapping are retained locally under <private-evidence-path>; no model, Google-native acceptance or live deployment is claimed. Canonical audit and B2 attempt3/repair1 stopped state remain unchanged. No further B2 retry is authorized by this source change; no counter edits, external writes, push or deployment occurred.

The independent grouping review reproduced a preflight omission:180 raw frames split88 pre/92 post require31 sheets. Planning now applies the exact same phase grouping/ceiling function used after capture, including exploration and game-completion states, before directory creation or browser launch. The new red/green regression checks rejection, zero launches and absent output directory.61 focused tests pass; the unchanged retained B2 plan still accepts29 task targets (178 actual frames/30 sheets were previously rendered). Final output guards, all captures and privacy assertions remain unchanged. No live model/Google call, exhausted-job retry or receipt replacement occurred.

## 2026-12-01 — B2 exhausted candidate evidence revision

User authorized one review-only recheck after the current renderer's evidence revision, retaining all failed attempts and repair lineage. The last durable model finding conflicts with the retained exact montage; this is evidence to re-review, not an override or a pass. Add a default-off exact operational tuple and owner-only action on the existing native lesson API. Persist one reservation and old failed report/binding before work; claim monotonically to attempt 4; forbid creator/repair calls and any paid reclaim. Candidate, Q1, brief, readiness and original authoring provenance stay unchanged. Synthetic regression evidence only; original audit and live history are untouched. Exact parent procedure and privacy/approval limits: `docs/operations/2026-12-01-b2-review-only-recheck.md`. Real teaching acceptance remains pending.
