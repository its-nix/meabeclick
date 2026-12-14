import type { SkillStatus } from './plan-status.ts';
import type { Suggestion } from './skill-suggestion.ts';
import type { Topic } from '../routes/app/report/[booking]/coverage-skills.ts';
import type { Outcome, Player, SignalCounts } from './server/quiz/types.ts';

export interface ReportSkill {
  id: number;
  title: string;
  topic: string;
  branch: string;
  draft: Suggestion | null;
}

export interface DeliveryIntent {
  revision: string;
  status: 'pending' | 'applied' | 'failed' | 'disabled';
  lastError: string | null;
  materialIds: string[];
  titles: string[];
  updatedAt: string;
  appliedAt: string | null;
}

export interface DeliveryOffer {
  binding: string;
  enabled: boolean;
  coveredObjectiveIds: string[];
  diagnosticObjectiveIds: string[];
  homeworkApproval: { token: string; revision: string; url: string } | null;
  practiceReview: {
    releaseId: string;
    token: string;
    homeworkToken: string;
    homeworkEditedAfterReview: boolean;
    reviewError: string | null;
    reviewFindings: { issue: string; requestedChange: string }[];
    homeworkUrl: string;
    slidesUrl: string;
    gameUrl: string | null;
  } | null;
  materials: { materialId: string; kind: 'homework' | 'games'; title: string; objectiveIds: string[] | null }[];
  intent: DeliveryIntent | null;
}

type Presentation = { token: string; slides: { version: string; name: string; modifiedAt: string } };
type Coverage =
  | { source: 'manual'; topics: Topic[] }
  | { source: 'native'; topics: Topic[]; bundle: Presentation };

interface ReportBase {
  booking: { id: number; start: string; end: string };
  student: { code: string; name: string };
  subject: string | null;
  quiz?: ReportQuiz;
  upcoming?: boolean;
}

/** The quiz block of the tutor report. It mirrors BookingDiagnosticEvidence without importing server modules into the frontend. */
export interface ReportQuiz {
  answeredBy: Player;
  provenance?: 'parent-reported' | 'student-answered';
  revoked?: boolean;
  unavailable?: boolean;
  answers: Record<string, string>;
  prompts?: Record<string, string>;
  outcome?: Omit<Outcome, 'when'>;
  signals?: SignalCounts;
  note?: string;
  skillTitles: Record<string, string>;
}

export interface ReportableLesson extends ReportBase {
  reportable: true;
  planId: number | null;
  canOpenEnrollmentPlan: boolean;
  report: { note: string | null } | null;
  expectedFiling: number;
  coverageHistory: { id: number; at: string; coverage: Coverage }[];
  requiresCoverage: boolean;
  nativeUnavailable: boolean;
  nativeSource: (Presentation & { objectives: { id: string; title: string }[]; url: string }) | null;
  filedEntries: { title: string; status: SkillStatus }[];
  coveredSkillIds: number[];
  objectiveSkills: Record<string, number | null>;
  savedObjectiveSkills: Record<string, number | null>;
  legacySkillChecklist: boolean;
  defaultMode: '' | 'current';
  delivery: DeliveryOffer | null;
  suggested: ReportSkill[];
  rest: ReportSkill[];
}

export type ReportPageData = ReportableLesson | (ReportBase & { reportable: false; reason: string });

export interface ReportResponse {
  error?: string;
  delivery?: DeliveryIntent | null;
  planTarget?: { subject: string; code: string };
}
