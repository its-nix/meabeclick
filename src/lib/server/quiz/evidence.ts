import type {SQLOutputValue} from 'node:sqlite';
import type {Questionnaire} from '../booking-questionnaire.ts';
import {resolveAssignment} from './approvals.ts';
import {replayQuiz, resultOutcome} from './play.ts';
import {countSignals} from './rules.ts';
import {isQuizResult, type Assignment, type Draft, type Outcome, type Player, type SignalCounts} from './types.ts';

export interface BookingDiagnosticEvidence {
  source: 'family-diagnostic';
  evidenceHash: string;
  context: Record<string, unknown>;
  questionnaire: Questionnaire | Assignment;
  answers: Record<string, string>;
  prompts?: Record<string, string>;
  answeredBy?: Player;
  provenance?: 'parent-reported' | 'student-answered';
  outcome?: Omit<Outcome, 'when'>;
  signals?: SignalCounts;
  revoked?: boolean;
  unavailable?: boolean;
  note?: string;
  answeredAt?: string;
}

/** All completed questionnaire consumers use this versioned projection. */
export function readDiagnosticEvidence(row: Record<string, SQLOutputValue>, forTutor = false): BookingDiagnosticEvidence | null {
  try {
    return projectDiagnosticEvidence(row, forTutor);
  } catch {
    console.error('[quiz] could not read questionnaire evidence for booking', Number(row.booking_id));
    return null;
  }
}

function projectDiagnosticEvidence(row: Record<string, SQLOutputValue>, forTutor: boolean): BookingDiagnosticEvidence | null {
  if (!row.answers_json) return null;
  const result = JSON.parse(String(row.result_json)) as Questionnaire | Assignment;
  const common = {
    source: 'family-diagnostic' as const,
    evidenceHash: String(row.evidence_hash),
    context: JSON.parse(String(row.evidence_json)) as Record<string, unknown>,
  };
  if (result.version === 1 || result.version === 2) {
    if (!['model', 'fallback', 'skipped'].includes(result.source)) return null;
    return {...common, questionnaire: result, answers: JSON.parse(String(row.answers_json))};
  }
  if (!isQuizResult(result)) return null;
  const completed = JSON.parse(String(row.answers_json)) as Draft;
  if (completed.answeredBy !== 'student' && completed.answeredBy !== 'parent') return null;
  const {note, ...questionnaire} = result;
  const evidence: BookingDiagnosticEvidence = {...common, questionnaire, answers:{}, answeredBy: completed.answeredBy,
    provenance: completed.answeredBy === 'parent' ? 'parent-reported' : 'student-answered',
    ...(note ? {note} : {}), ...(row.answered_at ? {answeredAt:String(row.answered_at)} : {})};
  const resolved = resolveAssignment(result);
  if (!resolved) return forTutor ? {...evidence, unavailable:true} : null;
  const {question, answers, prompts, signals} = replayQuiz(result, resolved.content, completed);
  if (question) return null;
  evidence.answers = answers;
  evidence.prompts = prompts;
  evidence.revoked = resolved.revoked;
  if (result.source === 'quiz-tree' && 'nodes' in resolved.content) {
    const {id, label, level, lessonFocus} = resultOutcome(resolved.content, signals);
    if (id !== result.outcomeId) return null;
    const prefix = `${result.identity.templateId}:`;
    evidence.outcome = {id, label, level, lessonFocus:lessonFocus.map(skill => prefix + skill)};
    if (completed.answeredBy === 'student') {
      evidence.signals = countSignals(signals.map(s => ({...s, skillRef:prefix + s.skillRef})));
    }
  }
  return evidence;
}
