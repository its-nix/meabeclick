import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handle } from '../db.ts';
import { generateVisualLesson } from '../lesson/visual-generation.ts';
import { factualPinnedMemory } from '../student-memory/store.ts';
import { nativeReviewRules } from '../../learning/deck/review-rules.ts';
import { bookingGenerationContext, pinnedRunRules, type AuthoredLesson, type PinnedAuthoringPolicy } from '../native-learning/authoring.ts';
import type { NativeLessonSnapshot } from '../native-learning/jobs.ts';
import { reviewPreparedCandidate, nativeReviewSubmission, type PreparationReviewDependencies } from '../native-learning/preparation-review.ts';
import { bookingRuleContext } from '../native-learning/rule-context.ts';
import { teachingGuidanceHash } from '../native-learning/run-folder.ts';
import type { NativeValidation } from '../native-learning/validation.ts';
import authoringManifest from '../native-learning/authoring-manifest.json' with { type: 'json' };
import rendererManifest from '../native-learning/renderer-manifest.json' with { type: 'json' };
import { checkedPolicyScope, feedbackRules, feedbackPolicyHash, selectRunRules, type FeedbackRule, type RunRuleContext } from './rules.ts';
import type { FeedbackRun } from './store.ts';

const CANDIDATE_LOOKBACK = 60;
const MAX_REVIEWS = 5;
const MAX_ATTEMPTS = 3;
const MAX_SAMPLE = 3; // At most six Codex calls, one generation and one review per booking.
const WALL_MS = 12 * 60_000;
const CALL_MS = 5 * 60_000;
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
const fingerprint = (data: unknown) => digest(JSON.stringify(data));
export const replayEnabled = () => ['1', 'true'].includes(process.env.LEARNING_RULE_REPLAY_ENABLED ?? '');

type Binding = { contextHash: string; contentHash: string; evidenceHash: string };
type Snapshot = NativeLessonSnapshot & {
 authored?: AuthoredLesson; authoredParent?: AuthoredLesson;
 validation?: NativeValidation; reviewParentValidation?: NativeValidation;
 validationBinding?: Binding; reviewParentValidationBinding?: Binding;
 authoringPolicy?: PinnedAuthoringPolicy;
 reviewerPolicy?: Extract<PinnedAuthoringPolicy, { context: RunRuleContext }>;
};
type CandidateRef = { jobId: number; bookingId: number; parent: boolean; inputHash: string };
type Candidate = {
 ref: CandidateRef; authored: AuthoredLesson; report: NativeValidation;
 submitted: ReturnType<typeof nativeReviewSubmission>; generationContext?: ReturnType<typeof bookingGenerationContext>;
 generator: RunRuleContext; reviewer: RunRuleContext; generatorRules: FeedbackRule[]; reviewerRules: FeedbackRule[];
};
type Outcome = { candidate: CandidateRef; before: 'pass' | 'revise'; after: NativeValidation['status'] | 'unavailable' };
type ReplayResult = {
 candidates: Outcome[]; sample: boolean; timedOut: boolean;
 wouldPass: number; newlyFail: number; passToRevise: number; reviseToPass: number; blocked: number;
};
type Receipt = { attempt?: number; inputHash: string; expiresAt: number; refs: CandidateRef[]; result?: ReplayResult };
type ReplayDependencies = Pick<PreparationReviewDependencies, 'review' | 'render'> & {
 generate?: typeof generateVisualLesson; sampleSize?: number; wallMs?: number;
};

function proposedRule(run: FeedbackRun): FeedbackRule | null {
 const scope = run.proposal?.policySuggestion && checkedPolicyScope(run.proposal);
 // Match the position a newly approved rule will have among its peers.
 return scope ? { ...scope, id: Number.MAX_SAFE_INTEGER, runId: run.id, guidance: run.proposal!.policySuggestion!, revokedAt: null } : null;
}
function proposalHash(run: FeedbackRun, rule: FeedbackRule) {
 const active = feedbackRules(true).filter(activeRule => activeRule.runId !== run.id);
 return fingerprint([run.fingerprint, rule, feedbackPolicyHash(active), authoringManifest.fingerprint, rendererManifest.rendererHash]);
}
/** Binding a receipt must carry for this proposal under the current active rules, or null without a scoped rule. */
export function replayInputHash(run: FeedbackRun) {
 const rule = proposedRule(run);
 return rule ? proposalHash(run, rule) : null;
}
const jobSource = `FROM native_lesson_jobs j JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
 WHERE b.status='confirmed' AND j.state<>'cancelled'`;

function candidateFrom(row: Record<string, unknown>, parent: boolean, sample: boolean, hasFindingTable: boolean, proposalId: number): Candidate | null {
 const snapshot = JSON.parse(String(row.snapshot)) as Snapshot;
 const authored = parent ? snapshot.authoredParent : snapshot.authored;
 const report = parent ? snapshot.reviewParentValidation : snapshot.validation;
 const binding = parent ? snapshot.reviewParentValidationBinding : snapshot.validationBinding;
 if (!authored?.model || !report || !binding || (report.status !== 'pass' && report.status !== 'revise') ||
     report.contentHash !== authored.version || binding.contentHash !== authored.version || binding.evidenceHash !== report.evidenceHash ||
     report.rulesHash !== digest(nativeReviewRules()) || authored.version !== fingerprint(authored.bundle)) return null;

 const submitted = nativeReviewSubmission(snapshot, authored);
 // A hypothesis-era verdict is not a baseline for testing a teaching rule against factual memory.
 if (submitted.contextHash !== binding.contextHash) return null;
 const generator = snapshot.authoringPolicy && 'context' in snapshot.authoringPolicy
  ? snapshot.authoringPolicy.context : bookingRuleContext(snapshot.brief, 'generator');
 const reviewer = snapshot.reviewerPolicy?.context ?? bookingRuleContext(snapshot.brief, 'reviewer');
 const generatorRules = pinnedRunRules(snapshot.authoringPolicy, generator);
 const reviewerRules = pinnedRunRules(snapshot.reviewerPolicy, reviewer)
  .filter(rule => report.feedbackPolicyIds === undefined || report.feedbackPolicyIds.includes(rule.id));
 if (report.runFolderHash && report.runFolderHash !== teachingGuidanceHash(reviewer, reviewerRules)) return null;
 let generationContext: Candidate['generationContext'];
 if (sample) {
  const memory = authored.memoryHash ? snapshot.studentMemory : undefined;
  const factual = memory && factualPinnedMemory(memory);
  if (!Number.isFinite(Date.parse(String(row.start))) || Date.parse(String(row.start)) > Date.now() ||
      (authored.sources?.length ?? 0) > 0 ||
      (authored.runFolderHash && authored.runFolderHash !== teachingGuidanceHash(generator, generatorRules))) return null;
  try {
   generationContext = bookingGenerationContext(snapshot.brief, factual);
   if (authored.contextHash !== fingerprint(generationContext)) return null;
  } catch { return null; }
 }

 // Record dispositions by reference and hash their state without copying tutor prose.
 const feedback = handle().prepare(`SELECT r.id,r.state,r.accepted_at FROM learning_feedback_runs r
  JOIN learning_feedback_artifacts a ON a.file_id=r.file_id
  WHERE a.booking_id=? AND r.source_version=? AND r.state IN ('accepted','rejected') AND r.id<>?
  ORDER BY r.id`).all(Number(row.booking_id), authored.version, proposalId);
 const dispositions = hasFindingTable ? handle().prepare(`SELECT finding_id,disposition,disposition_at
  FROM review_finding_comments WHERE scope=? ORDER BY finding_id`).all(`job:${row.id}:${authored.version}`) : [];
 const ref = { jobId: Number(row.id), bookingId: Number(row.booking_id), parent,
  inputHash: fingerprint([snapshot.brief, authored.version, report, binding, generator, generatorRules, reviewer, reviewerRules, feedback, dispositions]) };
 return { ref, authored, report, submitted, generationContext, generator, reviewer, generatorRules, reviewerRules };
}

function findingDispositionsAvailable() {
 return Boolean(handle().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='review_finding_comments'").get());
}

function selectCandidates(rule: FeedbackRule, sample: boolean, cap: number): Candidate[] {
 const hasFindingTable = findingDispositionsAvailable();
 const rows = handle().prepare(`SELECT j.id,j.booking_id,j.snapshot,b.start ${jobSource}
  AND (json_extract(j.snapshot,'$.validation.status') IN ('pass','revise')
   OR json_extract(j.snapshot,'$.reviewParentValidation.status') IN ('pass','revise'))
  ORDER BY j.id DESC LIMIT ?`).all(CANDIDATE_LOOKBACK);
 const selected: Candidate[] = [];
 for (const row of rows) {
  const final = candidateFrom(row, false, sample, hasFindingTable, rule.runId);
  const parent = candidateFrom(row, true, sample, hasFindingTable, rule.runId);
  // Generation starts from the original brief, so compare with the initial (pre-repair) verdict.
  const candidates = sample ? [parent ?? final] : [final, parent];
  for (const candidate of candidates) {
   if (candidate && selectRunRules(sample ? candidate.generator : candidate.reviewer, [rule]).length) {
    selected.push(candidate);
    if (selected.length === cap) return selected;
   }
  }
 }
 return selected;
}

export function hasReplayReceipt(id: number) {
 return Boolean(handle().prepare('SELECT 1 FROM learning_feedback_runs WHERE id=? AND rule_replay IS NOT NULL').get(id));
}

function storedReceipt(id: number): string | null {
 const row = handle().prepare('SELECT rule_replay FROM learning_feedback_runs WHERE id=?').get(id);
 return row?.rule_replay == null ? null : String(row.rule_replay);
}

export function replayState(run: FeedbackRun) {
 return readReplayState(run, replayEnabled() ? storedReceipt(run.id) : null);
}

function readReplayState(run: FeedbackRun, raw: string | null) {
 if (!replayEnabled()) return { status: 'off', attempt: 0, retryable: false } as const;
 const rule = proposedRule(run), receipt = raw ? JSON.parse(raw) as Receipt : undefined;
 if (!rule || !receipt) return { status: 'pending', attempt: 0, retryable: false } as const;
 const attempt = receipt.attempt ?? 1;
 const running = !receipt.result && Date.now() < receipt.expiresAt;
 const retryable = attempt < MAX_ATTEMPTS && !running;
 const hasFindingTable = findingDispositionsAvailable(), sample = rule.target !== 'reviewer';
 const read = handle().prepare(`SELECT j.id,j.booking_id,j.snapshot,b.start ${jobSource} AND j.id=?`);
 if (receipt.inputHash !== proposalHash(run, rule) || receipt.refs.some(ref => {
  const row = read.get(ref.jobId);
  return !row || candidateFrom(row, ref.parent, sample, hasFindingTable, run.id)?.ref.inputHash !== ref.inputHash;
 })) return { status: 'stale', attempt, retryable } as const;
 if (!receipt.result) return { status: running ? 'running' : 'interrupted', attempt, retryable } as const;
 return { status: 'complete', result: receipt.result, token: fingerprint(receipt).slice(0, 16),
  attempt, retryable: retryable && (receipt.result.timedOut || !receipt.result.candidates.some(candidate => candidate.after !== 'unavailable')) } as const;
}

export function replayApprovalToken(state: ReturnType<typeof replayState>) {
 if (state.status === 'off') return '';
 if (state.status === 'complete' && !state.result.timedOut && state.result.candidates.some(candidate => candidate.after !== 'unavailable')) return '.r' + state.token;
 return state.attempt > 1 ? '.p' + state.attempt : '.pending';
}

export function replayText(run: FeedbackRun, state = replayState(run), { retryReplay = state.retryable } = {}) {
 if (state.status === 'off') return 'replay not run';
 const retry = retryReplay ? ' · בחרו בדיקה חוזרת' : state.attempt >= MAX_ATTEMPTS ? ' · replay attempt limit reached · עדכנו את המשוב ובחרו מוכן לסוכן כדי לפתוח בדיקה חדשה.' : '';
 if (state.status === 'stale') return 'replay stale' + retry;
 if (state.status === 'interrupted') return 'replay interrupted' + retry;
 if (state.status !== 'complete') return 'replay pending';
 const r = state.result, compared = r.candidates.filter(c => c.after !== 'unavailable').length;
 if (!r.candidates.length) return 'replay unavailable · no matching candidates · המתינו לשיעור מתאים ואז הפעילו בדיקה חוזרת.' + retry;
 const label = r.sample ? 'sample' : 'replay';
 return `would pass ${r.wouldPass}, newly fail ${r.newlyFail} (${label} of ${compared}) · pass→revise ${r.passToRevise}, revise→pass ${r.reviseToPass}, blocked ${r.blocked}` +
  (compared < r.candidates.length ? ` · unavailable ${r.candidates.length - compared}` : '') + (r.timedOut ? ' · time limit reached' : '') + (compared === 0 || r.timedOut ? retry : '');
}

async function replayCandidate(candidate: Candidate, rule: FeedbackRule, deps: ReplayDependencies, signal: AbortSignal) {
 const directory = await mkdtemp(join(tmpdir(), 'mea-rule-replay-'));
 try {
  signal.throwIfAborted();
  let { authored, submitted } = candidate;
  const sample = rule.target !== 'reviewer';
  if (sample) {
   const rules = selectRunRules(candidate.generator, [...candidate.generatorRules, rule]);
   const bundle = await (deps.generate ?? generateVisualLesson)({
    context: candidate.generationContext!, model: authored.model, sourceIds: [], rules,
    ruleContext: candidate.generator, maxAttempts: 1, timeoutMs: CALL_MS, signal,
   });
   authored = { bundle, version: fingerprint(bundle), model: authored.model };
  }
  const rules = selectRunRules(candidate.reviewer, [...candidate.reviewerRules, rule]);
  return await reviewPreparedCandidate({
   candidate: authored, submitted, directory, policy: { context: candidate.reviewer, rules },
   reviewOptions: { timeoutMs: CALL_MS, signal, ...(!sample ? { expectedEvidenceHash: candidate.report.evidenceHash } : {}) },
  }, deps);
 } finally { await rm(directory, { recursive: true, force: true }); }
}

/** Reserve an attempt before the first Codex call, including across worker restarts. */
export async function replayProposal(run: FeedbackRun, deps: ReplayDependencies = {}, { retry = false } = {}) {
 if (!replayEnabled() || !['awaiting-review', 'accepted'].includes(run.state)) return;
 const prior = storedReceipt(run.id);
 if (retry !== (prior !== null)) return;
 const state = readReplayState(run, prior);
 if (retry && !state.retryable) return;
 const rule = proposedRule(run);
 if (!rule) return;
 const sample = rule.target !== 'reviewer';
 const cap = sample ? Math.max(1, Math.min(MAX_SAMPLE, Math.trunc(deps.sampleSize || 2))) : MAX_REVIEWS;
 const deadline = Math.max(1, Math.min(WALL_MS, deps.wallMs || WALL_MS));
 const candidates = selectCandidates(rule, sample, cap);
 const receipt: Receipt = { attempt: state.attempt + 1, inputHash: proposalHash(run, rule),
  refs: candidates.map(c => c.ref), expiresAt: Date.now() + deadline };
 const initial = JSON.stringify(receipt);
 const claimed = handle().prepare(`UPDATE learning_feedback_runs SET rule_replay=?
  WHERE id=? AND attempts=? AND state=? AND rule_replay IS ?
  AND NOT EXISTS (SELECT 1 FROM learning_feedback_policies WHERE run_id=learning_feedback_runs.id)`)
  .run(initial, run.id, run.attempts, run.state, prior);
 if (!claimed.changes) return;

 const timer = new AbortController();
 const timeout = setTimeout(() => timer.abort(), Math.max(0, receipt.expiresAt - Date.now()));
 let stop: () => void;
 const elapsed = new Promise<never>((_, reject) => {
  stop = () => reject(timer.signal.reason);
  timer.signal.addEventListener('abort', stop, { once: true });
 });
 const outcomes: Outcome[] = [];
 try {
  for (const candidate of candidates) {
   let after: Outcome['after'] = 'unavailable';
   if (!timer.signal.aborted) {
    try {
     const report = await Promise.race([elapsed, replayCandidate(candidate, rule, deps, timer.signal)]);
     after = report.status;
    } catch { /* Keep the candidate and show that it could not be compared. */ }
   }
   outcomes.push({ candidate: candidate.ref, before: candidate.report.status as Outcome['before'], after });
  }
 } finally {
  clearTimeout(timeout);
  timer.signal.removeEventListener('abort', stop!);
 }
 const count = (before: Outcome['before'], after: Outcome['after']) => outcomes.filter(c => c.before === before && c.after === after).length;
 const passToRevise = count('pass', 'revise');
 receipt.result = {
  candidates: outcomes, sample, timedOut: timer.signal.aborted,
  wouldPass: count('pass', 'pass') + count('revise', 'pass'), newlyFail: passToRevise + count('pass', 'blocked'),
  passToRevise, reviseToPass: count('revise', 'pass'), blocked: outcomes.filter(c => c.after === 'blocked').length,
 };
 handle().prepare('UPDATE learning_feedback_runs SET rule_replay=? WHERE id=? AND rule_replay=?')
  .run(JSON.stringify(receipt), run.id, initial);
}
