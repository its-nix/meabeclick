// Import dynamically, after the test has pointed DB_PATH at its isolated database.
import { handle } from '../src/lib/server/db.ts';
import { replayInputHash } from '../src/lib/server/learning-feedback/replay.ts';
import * as S from '../src/lib/server/learning-feedback/store.ts';

/** Records a completed replay of one compared lesson, bound to the run and the rules active right now. */
export function recordReplay(run, { before = 'pass', after = 'pass', timedOut = false } = {}) {
 const newlyFail = before === 'pass' && after !== 'pass' ? 1 : 0;
 const result = { candidates: [{ candidate: { jobId: 0, bookingId: 0, parent: false, inputHash: 'fixture' }, before, after }],
  sample: false, timedOut, wouldPass: after === 'pass' ? 1 : 0, newlyFail,
  passToRevise: before === 'pass' && after === 'revise' ? 1 : 0, reviseToPass: before === 'revise' && after === 'pass' ? 1 : 0,
  blocked: after === 'blocked' ? 1 : 0 };
 handle().prepare('UPDATE learning_feedback_runs SET rule_replay=? WHERE id=?')
  .run(JSON.stringify({ attempt: 1, inputHash: replayInputHash(run), expiresAt: 0, refs: [], result }), run.id);
}

/** Owner approval of a rule after a clean replay, for tests whose subject is what an active rule does next. */
export function approveReplayedRule(id) {
 const prior = process.env.LEARNING_RULE_REPLAY_ENABLED;
 process.env.LEARNING_RULE_REPLAY_ENABLED = '1';
 try {
  recordReplay(S.getFeedbackReview(id));
  return S.approveFeedbackPolicy(id);
 } finally {
  if (prior === undefined) delete process.env.LEARNING_RULE_REPLAY_ENABLED; else process.env.LEARNING_RULE_REPLAY_ENABLED = prior;
 }
}

/** Replay on for one test, with the worker's replay replaced by a clean recorded result. */
export function useRecordedReplay(t, services) {
 process.env.LEARNING_RULE_REPLAY_ENABLED = '1';
 t.after(() => delete process.env.LEARNING_RULE_REPLAY_ENABLED);
 if (services) services.replay = async run => recordReplay(run);
}
