# Learning feedback history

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

## 2026-11-30 — Wording corrections and future lesson guidance

A synthetic wording edit could replace the multiplication sign in `8 × 2` with division while retaining both numbers. Both proposal validation and native application now compare mathematical notation across the complete text target. The regression covers operators, decimals, powers, variables, ratios and named angles. The fresh reviewer still checks meaning, calculations and wording. A model can change mathematical meaning using prose alone.

In the isolated workflow case, simulated tutor acceptance authorized one native wording change after proposal review. A second review examined the applied edit. Subsequent booking drafts received zero, one and then zero guidance entries as the tutor separately approved and revoked the future rule. Previously authored drafts retained their exact bundles. The collector and tutor evidence export retained the original failure when feedback changed and the failed application review when an accepted edit needed a retry.

Run `node --test tests/unit/learning-feedback-*.test.mjs tests/unit/native-preparation-review.test.mjs` for the repeatable case. These tests use temporary SQLite state and controlled Google and model responses. The native player browser smoke checks actual student-facing states and verifies that the database bytes are unchanged. The evidence export and its operator instructions are in [Feedback and independent review](learning-feedback-loop.md).

A paired run used the actual `gpt-5.6-terra` author, the approved guidance from the synthetic booking workflow and the existing one-field revision mode. The first slide changed from “מבינים את ההתפלגות” to “מה השטח מספר לנו על הקבוצה?”. The full bundles were otherwise equal. Independent review verified all eight before/after image hashes, inspected the opening slide at native size, and found that the other three contact sheets were byte-identical. The two highlighted 19% bands still support the displayed 38%. The calculation is visible with the question, so this opening supports discussion. The bundle SHA-256 changed from `11c7b0b4b1584e7326bc1a0fc1d4d775d9b52e953eaaf1e263d6d19d9b155dc9` to `b0b0b425da31027658e9095f2f7e6a972fed5080504f1cc2a347fb3ee33629ac`.

A second run used full booking authoring with the production worker’s one-hour lease. It generated the exact opening question on the first slide (bundle SHA-256 `e971f7bedb593da7862aab98e32bef6996752031dc4c72f211422869cbc6c2c5`). Independent inspection found the expected answer in private notes. The question also appears in body copy and points to a curve absent from that slide. This draft needs teaching review before release. An earlier test harness used the default ten-minute claim and the lease guard correctly refused its late save.
