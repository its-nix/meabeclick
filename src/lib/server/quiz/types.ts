import type {IntakeField} from '../booking-intake.ts';
import type {SkillStatus} from '../../plan-status.ts';

export const UNSURE = {id: 'unsure', text: 'לא יודע/ת'} as const;
export type QuizLength = 3 | 5;
export type Player = 'student' | 'parent';
export type ChoiceSignal = 'correct' | `misconception:${string}`;
export type Signal = ChoiceSignal | 'unsure';
export type RuleSignal = Signal | 'asked';
export interface Choice {id: string; text: string}
export interface TreeOption extends Choice {signal: ChoiceSignal; next: string | null}
export interface TreeNode {
  prompt: string;
  skillRef: string;
  options: TreeOption[];
  unsure: {next: string | null};
}
export interface Predicate {skillRef: string; signal: RuleSignal; min?: number; max?: number}
export interface Outcome {
  id: string;
  label: string;
  level: 'foundation' | 'core' | 'advanced';
  lessonFocus: string[];
  when: Predicate[];
}
export interface Tree {
  id: string;
  version: number;
  grades: string[];
  topicRefs: string[];
  start: string;
  nodes: Record<string, TreeNode>;
  entryNodes: Record<string, {select: Array<{skillRef: string; statusIn: SkillStatus[]}>}>;
  outcomes: Outcome[];
}
export interface Pool {
  id: 'generic';
  version: number;
  unsure: {text: typeof UNSURE.text};
  questions: Array<{id: string; prompt: string; choices: Choice[]; intakeDependencies: IntakeField[]}>;
}
export type QuizContent = Tree | Pool;
export type Step = {node: string; choice: string};
export type Draft = {answeredBy: Player; path: Step[]};
export type SignalCounts = Record<string, Partial<Record<RuleSignal, number>>>;

export interface TreeIdentity {
  treeId: string;
  treeVersion: number;
  contentHash: string;
  templateId: string;
  entry: string;
  length: QuizLength;
}
export interface GenericIdentity {poolVersion: number; contentHash: string; questionIds: string[]}
export type Assignment =
  | {version: 3; source: 'quiz-tree'; identity: TreeIdentity; outcomeId?: string; note?: string}
  | {version: 3; source: 'quiz-generic'; identity: GenericIdentity; note?: string; coverageGap?: true};
export type Pending = {version: 3; source: 'quiz-pending'; deadline: number; length: QuizLength; coverageGap?: true};
export type QuizResult = Assignment | Pending;
export interface QuizResponse {
  version: 3;
  status: 'pending' | 'ready' | 'complete' | 'unavailable';
  total: QuizLength;
  answered: number;
  answeredBy: Player | null;
  receipt?: string;
  question?: {id: string; prompt: string; choices: Choice[]};
  note?: string;
  message?: string;
}

export function isQuizResult(result: {version?: number; source?: string}): result is QuizResult {
  return result.version === 3 && ['quiz-pending', 'quiz-tree', 'quiz-generic'].includes(result.source ?? '');
}

/** Owner approval page shapes. The frontend imports these, so they stay free of server modules. */
export type QuizApproval = {tree_id: string; version: number; content_hash: string; approved_by: number; approved_at: string; revoked_at: string | null};
export type QuizApprovalState = 'unapproved' | 'approved' | 'revoked';
export type QuizVersionReview = {
  id: string; version: number; content: QuizContent | null; hash: string | null; approval: QuizApproval | null;
  validationError: string | null; state: QuizApprovalState;
};
export type QuizReview = QuizVersionReview & {canDecide?: boolean; curriculum: {id: string; track: string; topics: string[]; skills: Record<string, string>}[]};
export type QuizCatalog = {
  versions: {id: string; version: number; hash: string | null; validationError: string | null; state: QuizApprovalState}[];
  invalidFiles: string[];
};
