/**
 * Sanitized runtime identity and worker aggregates for operations/Hermes
 * oversight. This is deliberately a read-only projection of existing state
 * and status paths: it exposes no student, family, comment, prompt, token or
 * payment content, and it does not create a scheduler or orchestration layer.
 */
import { openSync, closeSync, readSync, fstatSync, constants } from 'node:fs';
import { handle } from './db.ts';
import { engineDown } from './lesson/engine-health.ts';
import { nativePreparationHorizonHours, nativeQuestionnaireGraceDays, NATIVE_QUESTIONNAIRE_HOLD_UNTIL_SQL } from './native-learning/jobs.ts';
import { CURRENT_FEEDBACK_RUN_SQL } from './learning-feedback/current-run.ts';
import { replayEnabled } from './learning-feedback/replay.ts';
import { checkedPolicyScope } from './learning-feedback/rules.ts';
import { countUnavailableCurrentQuizVersions, resolveQuizVersion } from './quiz/approvals.ts';

export interface SanitizedMarketingWorkerHealth {
  available: boolean;
  status: string | null;
  ready: boolean | null;
  blockerCodes: string[];
  checkedAt: string | null;
  /** Age of the tick start while running, or the last result otherwise. */
  ageSeconds: number | null;
  healthy: boolean;
  reason?: 'unavailable' | 'invalid_export' | 'unreadable_export';
}

export interface SanitizedRuntimeHealth {
  at: string;
  buildSha: string | null;
  image: string | null;
  siteUrl: string | null;
  workers: {
    nativeLesson: { enabled: boolean; intervalSeconds: number; lastQueueRequestedAt: string | null };
    learningFeedback: { enabled: boolean; intervalSeconds: number; lastQueueRequestedAt: string | null; ruleActivationBlockedReason: ReturnType<typeof ruleActivationBlockedReason> };
  };
  marketingWorker: SanitizedMarketingWorkerHealth;
  nativeLessonJobs: { available: boolean; byState: Record<string, number> | null; total: number | null };
  workflowHealth: WorkflowsHealth;
}

/* ── Six MVP workflows: failure and stall signals ──────────────────────
 * Counts, ages and codes only. Each bound comes from the workflow's own
 * lease or timeout; see "Six MVP workflows" in
 * docs/operations/reliability-monitoring.md for the table and runbook. */
export const WORKFLOW_HEALTH = {
  /** Covers the daily timer's DST and jitter, including a 25-hour interval. */
  failureWindowHours: 48,
  questionnaireWindowHours: 24,
  questionnaireFallbackLimit: 3,
  /** One 25 s model call plus request overhead and whole-second claim timestamps. */
  questionnaireClaimGraceSeconds: 60,
  /** Grace after W2's persisted lease expires or queued work becomes eligible. */
  lessonLeaseGraceSeconds: 5 * 60,
  /** W3 delivery runs in-process; practice preparation can take 2×15 min generation + 5 min review + Drive. */
  deliveryPendingSeconds: 2 * 60 * 60,
  /** W4 worker leases a run for 30 min and ticks every 300 s. */
  feedbackLeaseGraceSeconds: 10 * 60,
} as const;

export type WorkflowId = 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6';
export interface WorkflowHealth {
  id: WorkflowId;
  status: 'ok' | 'degraded' | 'unavailable';
  /** Terminal failures inside the window; null when the workflow keeps no such state. */
  failedRecent: number | null;
  /** Work past its lease/bound; null when the workflow keeps no in-progress timestamp. */
  stalled: number | null;
  oldestStalledSeconds: number | null;
  /** Failure or blocker code → count. Non-code text is reported as "other". */
  codes: Record<string, number>;
  quizSelectionFallbacks?: number;
  quizCoverageGaps?: number;
  quizUnavailableVersions?: number;
  quizUnavailableCurrentVersions?: number;
  quizUnassignedRecent?: number;
  alerts: string[];
}
export interface WorkflowsHealth {
  status: 'ok' | 'degraded';
  /** Every actionable code, workflow alerts first. Look each up in WORKFLOW_ALERT_ACTIONS. */
  alerts: string[];
  engine: { available: boolean; down: boolean; kind: string | null; retryAt: string | null };
  workflows: WorkflowHealth[];
}

/** What to check first, per alert code. The runbook rows carry the detail. */
export const WORKFLOW_ALERT_ACTIONS: Record<string, string> = {
  ENGINE_CODEX_DOWN: 'Codex is down (engine_status); W1-W4 fall back or wait. Check the engine kind and retry time, then sign-in or quota on the VPS.',
  ENGINE_STATE_UNREADABLE: 'engine_status could not be read; check the app database and migrations.',
  W1_QUESTIONNAIRE_FALLBACKS: 'Questionnaires fell back to the fixed questions; check the failure codes and Codex.',
  W1_QUIZ_VERSION_UNAVAILABLE: 'Restore the exact approved quiz file and hash so saved quiz progress and evidence can resolve.',
  W1_QUIZ_CURRENT_VERSION_UNAVAILABLE: 'Restore the exact file and hash for the newest unrevoked approval for each affected quiz tree or generic pool.',
  W1_QUIZ_GENERIC_UNAVAILABLE: 'Make an approved generic quiz pool available and verify its file hash. The next family status request can complete the assignment.',
  W2_LESSON_JOB_FAILED: 'A lesson draft failed with no retry left; open the dashboard generation notice and the job error code.',
  W2_LESSON_JOB_STALLED: 'An eligible job or expired lease was not picked up. Check the worker, app restarts and job state.',
  W3_DELIVERY_FAILED: 'A lesson delivery to the student failed; open the report and retry delivery after fixing the code.',
  W3_DELIVERY_STALLED: 'A lesson delivery stayed pending past its bound; the app likely restarted mid-run. Retry from the report.',
  W4_FEEDBACK_BLOCKED: 'A content-improvement run was blocked; open teaching review and check the error code.',
  W4_FEEDBACK_STALLED: 'An eligible feedback run or expired lease was not picked up; check the learning feedback worker.',
  W5_MARKETING_WORKER_UNHEALTHY: 'Marketing heartbeat or export failed. Check the timer and marketingWorker.reason for mount or permission errors.',
  W5_MARKETING_PREPARATION_BLOCKED: 'Marketing preparation reports blockers; check the blocker codes in the worker status export.',
  W6_MARKETING_WORKER_UNHEALTHY: 'Publishing heartbeat or export failed. Check the worker and marketingWorker.reason for mount or permission errors.',
  W6_MARKETING_PUBLISHING_BLOCKED: 'Marketing publishing or analytics reports blockers; check Buffer and feedback sync codes.',
};

// A held learning inference is an exception or interrupted run in feedback_learning.py.
// Expired schedules and submission exceptions occur after approval in machine.py.
const PUBLISHING_BLOCKERS = new Set(['buffer_delivery_failed', 'buffer_delivery_unverified',
  'destination_mismatch', 'feedback_after_scheduling', 'feedback_correction_held', 'feedback_refresh_failed',
  'feedback_sync_failed', 'post_status_sync_failed', 'learning_review_held', 'preview_mismatch',
  'published_despite_feedback', 'publisher_unverified', 'reconciliation_required', 'schedule_expired', 'submission_attention']);
// Calendar coverage includes future slots awaiting approval or publishing.
const INFORMATIONAL_BLOCKERS = new Set(['paused', 'runner_busy', 'approval_missing', 'daily_calendar_gaps',
  'buffer_rate_limited', 'fresh_catalog_required']);
const MARKETING_HEARTBEAT_MAX_SECONDS = 65 * 60;
// Match run-worker.py. A daily tick can prepare two posts and repair two others in series.
const MARKETING_RUNNING_MAX_SECONDS = 16 * 3_600;
const marketingMaxAge = (status: string | null) => status === 'running' ? MARKETING_RUNNING_MAX_SECONDS : MARKETING_HEARTBEAT_MAX_SECONDS;
const ENGINE_KINDS = ['engine-missing', 'engine-home-guidance', 'engine-auth', 'engine-quota', 'engine-timeout', 'engine-failed'];

// Match known producer codes before returning any rows. In particular, delivery
// errors can contain provider text or identifiers that look like machine codes.
const QUESTIONNAIRE_CODES = [...ENGINE_KINDS, 'invalid-model', 'context-limit', 'invalid-output', 'insufficient-evidence', 'interrupted'];
const PROVIDER_CODES = [...ENGINE_KINDS, 'authorization', 'permissions', 'ownership', 'privacy',
  'conflict', 'api_setup', 'quota', 'disconnected', 'disabled', 'paused', 'source_limit'];
// The worker uses paused for a superseded claim and disabled for owner-disabled Drive sync.
// native_review_blocked/revise are independent verification failures, before tutor review.
const LESSON_HOLD_CODES = ['paused', 'disabled'];
const LESSON_CODES = [...PROVIDER_CODES, 'bad-output', 'native_preparation_failed', 'native_register_schema', 'native_evidence_refresh',
  'native_lease_expired', 'native_lease_timeout',
  'native_authoring_invalid', 'native_authoring_locked', 'native_feedback_policy_limit', 'native_text_overflow',
  'native_review_revise', 'native_review_blocked', 'native_review_invalid', 'native_review_repair_limit',
  'native_review_failed', 'native_review_evidence', 'native_review_input', 'native_player_controls',
  'native_player_evidence', 'native_player_evidence_limit', 'native_player_input', 'native_player_layout',
  'native_player_math', 'native_player_missing_task', 'native_player_privacy', 'native_player_runtime'];
// Delivery stops safely when tutor input or a current approval is required.
const DELIVERY_HOLD_CODES = ['practice_review_required', 'practice_diagnostic_review_required',
  'practice_native_review_required', 'practice_coverage_required', 'practice_objective_required',
  'report_approval_changed', 'practice_approval_changed', 'practice_in_progress', 'practice_lease_lost'];
const DELIVERY_CODES = ['lesson_unavailable', 'workspace_unavailable', 'practice_coverage_mismatch',
  'practice_diagnostic_already_taught', 'practice_diagnostic_unsuitable', 'practice_generation_required',
  'practice_policy_changed', 'practice_item_limit', 'practice_attempts_exhausted', 'practice_resume_failed'];
// Superseded decisions and protected student material require an owner action.
// A recheck that lost its lease is an interrupted run and still alerts.
const FEEDBACK_HOLD_CODES = ['feedback_stale_approval', 'feedback_changed', 'feedback_assigned_material', 'paused', 'disabled'];
const FEEDBACK_CODES = [...PROVIDER_CODES, 'feedback_failed', 'feedback_validation',
  'feedback_proposal_invalid', 'feedback_source_unavailable', 'feedback_recheck_expired', 'feedback_conflict',
  'feedback_restore_failed', 'feedback_apply_paused_too_long', 'feedback_attempts_exhausted', 'feedback_apply_attempts_exhausted',
  'native_review_invalid', 'native_review_evidence', 'native_feedback_policy_limit', 'google_response'];

function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('count');
  return value as number;
}
function failureCounts(column: string, fromAndWhere: string, allowlist: string[], ...params: string[]): Record<string, number> {
  const rows = handle().prepare(`SELECT CASE WHEN ${column} IN (${allowlist.map(() => '?').join(',')})
    THEN ${column} ELSE 'other' END AS safe_code, COUNT(*) AS n
    ${fromAndWhere} GROUP BY safe_code`).all(...allowlist, ...params) as Array<{ safe_code: string; n: unknown }>;
  const codes: Record<string, number> = {};
  for (const row of rows) {
    codes[row.safe_code] = count(row.n);
  }
  return codes;
}
const sum = (codes: Record<string, number>) => Object.values(codes).reduce((a, b) => a + b, 0);
function ageSeconds(nowMs: number, stamp: unknown): number | null {
  const time = typeof stamp === 'string' && stamp.length <= 40 ? Date.parse(stamp) : NaN;
  return Number.isFinite(time) ? Math.max(0, Math.floor((nowMs - time) / 1000)) : null;
}
const iso = (ms: number) => new Date(ms).toISOString();

function workflow(id: WorkflowId, read: () => Omit<WorkflowHealth, 'id' | 'status'>): WorkflowHealth {
  try {
    const w = read();
    return { id, status: w.alerts.length ? 'degraded' : 'ok', ...w };
  } catch {
    return { id, status: 'unavailable', failedRecent: null, stalled: null, oldestStalledSeconds: null, codes: {}, alerts: [`${id}_STATE_UNREADABLE`] };
  }
}

/** One stall query shape: rows past `bound`, and how far past the oldest is. */
function stalls(sql: string, params: (string | number)[], nowMs: number) {
  const row = handle().prepare(sql).get(...params) as { n: unknown; oldest: unknown };
  const stalled = count(row.n);
  return { stalled, oldestStalledSeconds: stalled ? ageSeconds(nowMs, row.oldest) : null };
}

function marketingWorkflow(id: 'W5' | 'W6', m: SanitizedMarketingWorkerHealth, nowMs: number): WorkflowHealth {
  const mine = m.blockerCodes.filter(code => !INFORMATIONAL_BLOCKERS.has(code) &&
    (id === 'W6') === PUBLISHING_BLOCKERS.has(code));
  const alerts: string[] = [];
  if ((m.available && !m.healthy) || m.reason === 'invalid_export' || m.reason === 'unreadable_export') {
    alerts.push(`${id}_MARKETING_WORKER_UNHEALTHY`);
  }
  if (m.available && mine.length) alerts.push(id === 'W5' ? 'W5_MARKETING_PREPARATION_BLOCKED' : 'W6_MARKETING_PUBLISHING_BLOCKED');
  const pulseAge = ageSeconds(nowMs, m.checkedAt);
  const stalledAge = m.ageSeconds !== null && m.ageSeconds > marketingMaxAge(m.status) ? m.ageSeconds
    : pulseAge !== null && pulseAge > MARKETING_HEARTBEAT_MAX_SECONDS ? pulseAge : null;
  return {
    id,
    status: alerts.length ? 'degraded' : m.available ? 'ok' : 'unavailable',
    failedRecent: null,
    stalled: stalledAge !== null ? 1 : m.ageSeconds === null ? null : 0,
    oldestStalledSeconds: stalledAge,
    codes: Object.fromEntries(mine.map(code => [code, 1])),
    alerts,
  };
}

export function workflowHealth(now: Date = new Date(), marketing: SanitizedMarketingWorkerHealth = readMarketingWorkerHealth(now)): WorkflowsHealth {
  const T = WORKFLOW_HEALTH;
  const nowMs = now.getTime();
  const since = iso(nowMs - T.failureWindowHours * 3_600_000);
  const nowIso = iso(nowMs);
  const lessonWorker = process.env.NATIVE_LESSON_AUTHORING_ENABLED === 'true';
  const feedbackWorker = process.env.LEARNING_FEEDBACK_ENABLED === 'true';

  const w1 = workflow('W1', () => {
    const recent = `julianday(created_at) BETWEEN julianday(?) AND julianday(?)`;
    const overdue = `generation_finished_at IS NULL AND julianday(generation_started_at)<julianday(?)`;
    const start = iso(nowMs - T.questionnaireWindowHours * 3_600_000);
    const bound = iso(nowMs - T.questionnaireClaimGraceSeconds * 1000);
    const codes = failureCounts('failure', `FROM (
      SELECT CASE
        WHEN generation_finished_at IS NOT NULL THEN generation_failure
        WHEN ${overdue} THEN 'interrupted'
        WHEN json_extract(result_json,'$.failure')='in-progress' THEN
          CASE WHEN generation_started_at IS NULL AND answers_json IS NULL
            AND julianday(created_at)<julianday(?) THEN 'interrupted' END
        ELSE json_extract(result_json,'$.failure')
      END AS failure
      FROM booking_questionnaires
      WHERE CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.source') END = 'fallback'
      AND ${recent}
    ) WHERE failure IS NOT NULL AND failure<>'rate-limit'`,
      QUESTIONNAIRE_CODES, bound, bound, start, nowIso);
    const version = "CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.version') END";
    const source = "CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.source') END";
    const s = stalls(`SELECT COUNT(*) AS n,
      strftime('%Y-%m-%dT%H:%M:%fZ', MIN(julianday(generation_started_at))) AS oldest
      FROM booking_questionnaires WHERE ${recent} AND ${overdue} AND (${version}) IS NOT 3`, [start, nowIso, bound], nowMs);
    let quizStats: Partial<WorkflowHealth> = {};
    if (handle().prepare(`SELECT 1 FROM booking_questionnaires WHERE (${version})=3 LIMIT 1`).get()) {
      const failures = failureCounts('failure', `FROM (
        SELECT COALESCE(generation_failure, CASE WHEN generation_finished_at IS NULL
          AND json_extract(result_json,'$.deadline')<=CAST(? AS INTEGER) THEN 'engine-timeout' END) AS failure
        FROM booking_questionnaires WHERE (${version})=3 AND ${recent}
      ) WHERE failure IS NOT NULL AND failure<>'rate-limit'`, QUESTIONNAIRE_CODES, String(nowMs), start, nowIso);
      const coverage = handle().prepare(`SELECT COUNT(*) AS n FROM booking_questionnaires
        WHERE (${source})='quiz-generic' AND json_extract(result_json,'$.coverageGap')=1 AND ${recent}`).get(start, nowIso);
      const unassigned = handle().prepare(`SELECT COUNT(*) AS n FROM booking_questionnaires
        WHERE (${source})='quiz-pending' AND julianday(generation_finished_at) BETWEEN julianday(?) AND julianday(?)`).get(start, nowIso);
      const versions = handle().prepare(`SELECT DISTINCT (${source}) AS source,
        json_extract(result_json,'$.identity.treeId') AS treeId,
        json_extract(result_json,'$.identity.treeVersion') AS treeVersion,
        json_extract(result_json,'$.identity.poolVersion') AS poolVersion,
        json_extract(result_json,'$.identity.contentHash') AS contentHash
        FROM booking_questionnaires WHERE (${source}) IN ('quiz-tree','quiz-generic')`).all();
      const quizUnavailableVersions = versions.filter(({source, treeId, treeVersion, poolVersion, contentHash}) =>
        !resolveQuizVersion(source === 'quiz-tree' ? String(treeId) : 'generic',
          Number(source === 'quiz-tree' ? treeVersion : poolVersion), String(contentHash))).length;
      quizStats = {quizSelectionFallbacks:sum(failures), quizCoverageGaps:count(coverage?.n),
        quizUnavailableVersions, quizUnassignedRecent:count(unassigned?.n)};
      for (const [code, n] of Object.entries(failures)) codes[code] = (codes[code] ?? 0) + n;
    }
    const failedRecent = sum(codes);
    const quizUnavailableCurrentVersions = countUnavailableCurrentQuizVersions();
    // Keep an interrupted claim visible through the daily check even though its fallback is usable.
    return { failedRecent, ...s, codes, ...quizStats, ...(quizUnavailableCurrentVersions ? {quizUnavailableCurrentVersions} : {}),
      alerts: [
        ...(s.stalled || failedRecent >= T.questionnaireFallbackLimit ? ['W1_QUESTIONNAIRE_FALLBACKS'] : []),
        ...(quizStats.quizUnavailableVersions ? ['W1_QUIZ_VERSION_UNAVAILABLE'] : []),
        ...(quizUnavailableCurrentVersions ? ['W1_QUIZ_CURRENT_VERSION_UNAVAILABLE'] : []),
        ...(quizStats.quizUnassignedRecent ? ['W1_QUIZ_GENERIC_UNAVAILABLE'] : []),
      ] };
  });

  const w2 = workflow('W2', () => {
    const codes = failureCounts('error_code', `FROM native_lesson_jobs
      WHERE state='failed' AND retry_at IS NULL AND julianday(updated_at)>=julianday(?)
      AND COALESCE(error_code,'') NOT IN (${LESSON_HOLD_CODES.map(() => '?').join(',')})`,
      LESSON_CODES, since, ...LESSON_HOLD_CODES);
    const failedRecent = sum(codes);
    const bound = iso(nowMs - T.lessonLeaseGraceSeconds * 1000);
    // Use the same lease deadline the claim reads, including heartbeats and the run cap.
    // A third expiry becomes terminal on the next worker claim and then counts above.
    // Unreadable snapshots and missing lease timestamps can strand eligible work.
    // native-learning/worker.ts awaits each job before claiming the next, across students.
    // A new booking waiting for W1 gets the usual pickup window from the end of the hold.
    // workflow-health.test.mjs checks queue eligibility against claimNativeLessonJob.
    const s = stalls(`WITH eligible AS (
      SELECT CASE
        WHEN j.state='preparing' THEN COALESCE(julianday(j.lease_until), julianday(j.updated_at))
        WHEN j.state IN ('queued','failed')
          AND NOT EXISTS (SELECT 1 FROM native_lesson_jobs
            WHERE state='preparing' AND julianday(lease_until)>julianday(?))
          AND b.status='confirmed'
        THEN MAX(julianday(b.start)-?,
          julianday(CASE WHEN j.state='queued' THEN j.updated_at ELSE j.retry_at END),
          CASE WHEN j.state='queued' THEN ${NATIVE_QUESTIONNAIRE_HOLD_UNTIL_SQL} ELSE 0 END)
      END AS eligible_at
      FROM native_lesson_jobs j
      LEFT JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
      WHERE CASE WHEN json_valid(j.snapshot) THEN json_type(j.snapshot,'$.reviewRecheck') IS NULL ELSE 1 END
    ) SELECT COUNT(*) AS n, strftime('%Y-%m-%dT%H:%M:%fZ', MIN(eligible_at)) AS oldest
      FROM eligible WHERE eligible_at<julianday(?)`, [nowIso, nativePreparationHorizonHours() / 24, nativeQuestionnaireGraceDays(), bound], nowMs);
    const alerts: string[] = [];
    if (failedRecent) alerts.push('W2_LESSON_JOB_FAILED');
    // A disabled worker leaves jobs waiting by design; the flag is reported separately.
    if (s.stalled && lessonWorker) alerts.push('W2_LESSON_JOB_STALLED');
    return { failedRecent, ...s, codes, alerts };
  });

  const w3 = workflow('W3', () => {
    const codes = failureCounts('last_error', `FROM lesson_deliveries
      WHERE status='failed' AND COALESCE(last_error,'') NOT IN (${DELIVERY_HOLD_CODES.map(() => '?').join(',')})
      AND julianday(updated_at)>=julianday(?)`, DELIVERY_CODES, ...DELIVERY_HOLD_CODES, since);
    const s = stalls(`SELECT COUNT(*) AS n, MIN(strftime('%Y-%m-%dT%H:%M:%fZ', d.updated_at)) AS oldest FROM lesson_deliveries d
      WHERE d.status='pending' AND julianday(d.updated_at)<julianday(?)
      AND NOT EXISTS (SELECT 1 FROM native_practice_candidates c
        WHERE c.booking_id=d.booking_id AND c.release_id=d.release_id AND c.state='review')`,
      [iso(nowMs - T.deliveryPendingSeconds * 1000)], nowMs);
    const failedRecent = sum(codes);
    // native_practice_candidates keeps no timestamps: counts only, no stall bound.
    for (const row of handle().prepare(`SELECT state, COUNT(*) AS n FROM native_practice_candidates
      WHERE state IN ('preparing','failed') GROUP BY state`).all() as Array<{ state: string; n: unknown }>) {
      codes[`practice_${row.state}`] = count(row.n);
    }
    const alerts: string[] = [];
    if (failedRecent) alerts.push('W3_DELIVERY_FAILED');
    if (s.stalled) alerts.push('W3_DELIVERY_STALLED');
    return { failedRecent, ...s, codes, alerts };
  });

  const w4 = workflow('W4', () => {
    const codes = failureCounts('error_code', `FROM learning_feedback_runs
      WHERE (state='blocked' OR (state='stale' AND error_code='feedback_apply_attempts_exhausted'))
      AND julianday(updated_at)>=julianday(?)
      AND COALESCE(error_code,'') NOT IN (${FEEDBACK_HOLD_CODES.map(() => '?').join(',')})
      AND (CASE WHEN json_valid(validation) THEN json_extract(validation,'$.kind') END) IS NOT 'requires-owner-decision'`,
      FEEDBACK_CODES, since, ...FEEDBACK_HOLD_CODES);
    const failedRecent = sum(codes);
    // The worker drains up to five reviews per 300 s tick. completeFeedbackReview writes
    // awaiting-review after a pass. Owner actions exit that state, and rechecks are fenced separately.
    const bound = iso(nowMs - T.feedbackLeaseGraceSeconds * 1000);
    const s = stalls(`WITH eligible AS (
      SELECT CASE WHEN state='queued' THEN julianday(updated_at)
        ELSE COALESCE(julianday(lease_until), julianday(updated_at)) END AS eligible_at
      FROM learning_feedback_runs
      WHERE state IN ('working','applying') OR (state='queued' AND ${CURRENT_FEEDBACK_RUN_SQL}
        AND NOT EXISTS (SELECT 1 FROM learning_feedback_runs WHERE
          (state IN ('working','applying') AND julianday(lease_until)>julianday(?))
          OR (state='awaiting-review' AND attempts>0 AND recheck_state IS NULL
            AND CASE WHEN json_valid(validation) THEN json_extract(validation,'$.status')='pass' END
            AND julianday(updated_at)>=julianday(?))))
    ) SELECT COUNT(*) AS n, strftime('%Y-%m-%dT%H:%M:%fZ', MIN(eligible_at)) AS oldest
      FROM eligible WHERE eligible_at<julianday(?)`, [nowIso, bound, bound], nowMs);
    const alerts: string[] = [];
    if (failedRecent) alerts.push('W4_FEEDBACK_BLOCKED');
    if (s.stalled && feedbackWorker) alerts.push('W4_FEEDBACK_STALLED');
    return { failedRecent, ...s, codes, alerts };
  });

  let engine: WorkflowsHealth['engine'];
  try {
    const row = engineDown();
    const retryAt = typeof row?.until === 'string' ? safeStamp(row.until) : null;
    const recordedAt = row?.kind === 'engine-quota' && row.until === null
      ? safeStamp(row.at.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z')) : null;
    const quotaUntil = retryAt !== null ? Date.parse(retryAt)
      : recordedAt !== null ? Date.parse(recordedAt) + 24 * 3_600_000 : NaN;
    engine = {
      available: row?.kind !== 'engine-quota' || Number.isFinite(quotaUntil),
      down: !!row && (row.kind !== 'engine-quota' || quotaUntil > nowMs),
      kind: row ? (ENGINE_KINDS.includes(row.kind) ? row.kind : 'other') : null,
      retryAt,
    };
  } catch {
    engine = { available: false, down: false, kind: null, retryAt: null };
  }

  const workflows = [w1, w2, w3, w4, marketingWorkflow('W5', marketing, nowMs), marketingWorkflow('W6', marketing, nowMs)];
  const alerts = workflows.flatMap(w => w.alerts);
  if (engine.down) alerts.push('ENGINE_CODEX_DOWN');
  if (!engine.available) alerts.push('ENGINE_STATE_UNREADABLE');
  return { status: alerts.length ? 'degraded' : 'ok', alerts, engine, workflows };
}

// Process-local timer queue requests, including disabled/busy workers.
// These do not establish work started, completed, or made progress.
let nativeLessonLastQueueRequestedAt: string | null = null;
let learningFeedbackLastQueueRequestedAt: string | null = null;

function ruleActivationBlockedReason() {
  if (process.env.LEARNING_FEEDBACK_ENABLED !== 'true' || replayEnabled()) return null;
  let pending;
  try {
    pending = handle().prepare(`SELECT r.proposal
      FROM learning_feedback_artifacts a JOIN learning_feedback_runs r
      ON r.id=(SELECT MAX(id) FROM learning_feedback_runs WHERE file_id=a.file_id)
      WHERE r.source_version=a.source_version AND a.state<>'cancelled'
        AND r.state IN ('awaiting-review','accepted')
        AND r.proposal IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM learning_feedback_policies WHERE run_id=r.id)`).all();
  } catch {
    return 'feedback_status_unavailable';
  }
  for (const row of pending) {
    try {
      const proposal = JSON.parse(String(row.proposal));
      if (typeof proposal?.policySuggestion === 'string' && proposal.policySuggestion && checkedPolicyScope(proposal)) {
        return 'feedback_policy_replay_disabled';
      }
    } catch { continue; }
  }
  return null;
}

function safeStamp(at: string): string | null {
  const time = at.length <= 40 ? Date.parse(at) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function markNativeLessonWorkerRequest(at: string = new Date().toISOString()): void {
  nativeLessonLastQueueRequestedAt = safeStamp(at);
}

export function markLearningFeedbackWorkerRequest(at: string = new Date().toISOString()): void {
  learningFeedbackLastQueueRequestedAt = safeStamp(at);
}

function marketingWorkerStatePath(): string {
  return process.env.CONTENT_MACHINE_HEALTH_DIR?.trim() || '/run/content-machine-health';
}

// Existing worker entry points mark queue requests, not completed work.
export const markNativeLessonWorkerCycle = markNativeLessonWorkerRequest;
export const markLearningFeedbackWorkerCycle = markLearningFeedbackWorkerRequest;

export function readMarketingWorkerHealth(now: Date = new Date()): SanitizedMarketingWorkerHealth {
  const directory = marketingWorkerStatePath();
  const path = `${directory}/worker-health.json`;
  const unavailable: SanitizedMarketingWorkerHealth = {
    available: false, status: null, ready: null, blockerCodes: [],
    checkedAt: null, ageSeconds: null, healthy: false, reason: 'unavailable',
  };
  const invalid = { ...unavailable, reason: 'invalid_export' } as const;
  let raw: Record<string, unknown>;
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return invalid;
    const buffer = Buffer.alloc(4097);
    let length = 0;
    while (length < buffer.length) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (!n) break;
      length += n;
    }
    if (length > 4096) return invalid;
    raw = JSON.parse(buffer.subarray(0, length).toString('utf8'));
    if (!raw || Array.isArray(raw) || typeof raw !== 'object' ||
        typeof raw.checked_at !== 'string' || typeof raw.status !== 'string') return invalid;
  } catch (error) {
    if (error instanceof SyntaxError) return invalid;
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? unavailable : { ...unavailable, reason: 'unreadable_export' };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  const readTime = (stamp: unknown) =>
    typeof stamp === 'string' && stamp.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(stamp) ? Date.parse(stamp) : NaN;
  const checked = readTime(raw.checked_at);
  if (!Number.isFinite(checked) || checked > now.getTime()) return invalid;
  const checkedAt = iso(checked);
  const status = ['ok', 'running', 'error'].includes(String(raw.status)) ? String(raw.status) : null;
  const progress = status === 'running' ? readTime(raw.tick_started_at) : checked;
  const ageSeconds = Number.isFinite(progress) && progress <= checked
    ? Math.floor((now.getTime() - progress) / 1000) : null;
  const fresh = ageSeconds !== null && ageSeconds <= marketingMaxAge(status) &&
    now.getTime() - checked <= MARKETING_HEARTBEAT_MAX_SECONDS * 1000;
  const ready = status === 'ok' && fresh && typeof raw.ready === 'boolean' ? raw.ready : null;
  const allowedCodes = new Set(['approval_missing', 'asset_store_unavailable', 'buffer_delivery_failed', 'buffer_delivery_unverified', 'buffer_rate_limited', 'calendar_sync_failed', 'content_review_failed', 'daily_calendar_gaps', 'destination_mismatch', 'document_sync_failed', 'feedback_after_scheduling', 'feedback_correction_held', 'feedback_refresh_failed', 'feedback_sync_failed', 'fresh_catalog_required', 'google_auth_or_sync', 'google_credentials_missing', 'learning_review_held', 'owner_review_unavailable', 'paused', 'planner_attention', 'post_status_sync_failed', 'preparation_attention', 'preparation_failed', 'preview_mismatch', 'published_despite_feedback', 'publisher_unverified', 'reconciliation_required', 'release_review_sync', 'schedule_expired', 'submission_attention', 'runner_busy']);
  // Keep the 32-code limit aligned with the worker. Check headroom before adding codes.
  const blockerCodes = Array.isArray(raw.blocker_codes)
    ? [...new Set(raw.blocker_codes.map(x => typeof x === 'string' && allowedCodes.has(x) ? x : 'unknown'))].slice(0, 32)
    : [];
  const healthy = (status === 'ok' || status === 'running') && fresh;

  return {
    available: true,
    status,
    ready,
    blockerCodes,
    checkedAt,
    ageSeconds,
    healthy,
  };
}

export function nativeLessonJobCounts(): SanitizedRuntimeHealth['nativeLessonJobs'] {
  const byState: Record<string, number> = {};
  let total = 0;
  try {
    const rows = handle().prepare(`SELECT state, COUNT(*) AS n FROM native_lesson_jobs GROUP BY state LIMIT 7`).all() as Array<{ state: string; n: number }>;
    for (const row of rows) {
      if (!['queued', 'preparing', 'needs-preparation', 'review', 'failed', 'cancelled'].includes(row.state) || !Number.isSafeInteger(row.n) || row.n < 0) throw new Error();
      byState[row.state] = row.n;
      total += Number(row.n) || 0;
    }
  } catch {
    return { available: false, byState: null, total: null };
  }
  return { available: true, byState, total };
}

function siteOrigin(): string | null {
  try {
    const value = process.env.SITE_URL ?? '';
    if (value.length > 2048) return null;
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin.length <= 255 ? url.origin : null;
  } catch { return null; }
}

export function sanitizedRuntimeHealth(now: Date = new Date()): SanitizedRuntimeHealth {
  const marketingWorker = readMarketingWorkerHealth(now);
  return {
    at: now.toISOString(),
    buildSha: /^[a-f0-9]{40}$/.test(process.env.BUILD_SHA ?? '') ? process.env.BUILD_SHA! : null,
    image: /^ghcr\.io\/its-nix\/meabeclick@sha256:[a-f0-9]{64}$/.test(process.env.STAGING_IMAGE ?? '') ? process.env.STAGING_IMAGE! : null,
    siteUrl: siteOrigin(),
    workers: {
      nativeLesson: {
        enabled: process.env.NATIVE_LESSON_AUTHORING_ENABLED === 'true',
        intervalSeconds: 30,
        lastQueueRequestedAt: nativeLessonLastQueueRequestedAt,
      },
      learningFeedback: {
        enabled: process.env.LEARNING_FEEDBACK_ENABLED === 'true',
        intervalSeconds: 300,
        lastQueueRequestedAt: learningFeedbackLastQueueRequestedAt,
        ruleActivationBlockedReason: ruleActivationBlockedReason(),
      },
    },
    marketingWorker,
    nativeLessonJobs: nativeLessonJobCounts(),
    workflowHealth: workflowHealth(now, marketingWorker),
  };
}
