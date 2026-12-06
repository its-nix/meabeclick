import type { DeckFinding } from './learning/deck/model.ts';

export type VisualOutputDiagnostic =
  | { kind: 'unreadable_output' | 'output_too_large' | 'empty_output' | 'invalid_json' | 'invalid_revision' | 'validation_error'; path: '$'; reason: string }
  | { kind: 'lesson_contract'; violations: DeckFinding[] };

export interface NativeAuthoringDiagnostics {
  version: 1;
  jobAttempt: number;
  rejections: {
    attempt: number;
    phase: 'initial' | 'review-repair';
    model: string;
    cliVersion: string;
    elapsedMs: number;
    diagnostic: VisualOutputDiagnostic;
  }[];
}
