import type { Evidence, FilterKind, SkillStatus, Visibility } from './plan-status.ts';

export type PlanRow = {
  id: number;
  student_id: number;
  enrollment_id: number;
  template_id: string;
  template_version: number;
  goal: string;
  exam_date: string | null;
  focus: string | null;
  created_at: string;
};

export type EventRow = {
  id: number;
  node_id: number | null;
  type: 'created' | 'status' | 'visibility' | 'move' | 'goal' | 'covered';
  status: SkillStatus | null;
  visibility: Visibility | null;
  note: string | null;
  evidence: Evidence | null;
  source: string;
  report_id: number | null;
  /** The event this one replaces, or null for an original observation.
   *  See effectiveStatusEvents() for what that does to the timeline. */
  corrects: number | null;
  at: string;
};

/** An earlier-grade skill the tutor could attach to strengthen a struggling one. */
export interface FoundationSuggestion {
  /** "<templateId>:<skillKey>" — also the node key it gets once attached. */
  ref: string;
  title: string;
  templateId: string;
  /** The grade(s) its template covers, e.g. "כיתה ט"; null when unconstrained. */
  grade: string | null;
}

export interface SkillView {
  id: number;
  key: string;
  title: string;
  visibility: Visibility;
  status: SkillStatus;
  /** Its status moved after the student's last lesson began. */
  changed: boolean;
  blocked: boolean;
  /** Titles of the prerequisites that are not met yet. */
  blockedBy: string[];
  recommended: boolean;
  /** When this skill was last TAUGHT, independent of how it went. Null when
   *  it has never been covered. A skill with a coveredAt and a status of
   *  not_checked is the honest state after a first lesson: shown as
   *  «נלמד, טרם נבדק», not as a bare «לא נבדק». */
  coveredAt: string | null;
  /** Earlier-grade skills this one declares as foundations that are not yet in
   *  the plan. Present only for a skill that is struggling and has some left. */
  foundationSuggestions?: FoundationSuggestion[];
}

export type Counts = Record<SkillStatus, number>;

export interface ProgressSummary {
  total: number;
  completed: number;
  mastered: number;
  percent: number;
}

export interface BranchView {
  id: number; key: string; title: string; visibility: Visibility;
  counts: Counts; skills: SkillView[];
  progress: ProgressSummary;
}

export interface TopicView {
  id: number; key: string; title: string; visibility: Visibility;
  counts: Counts; branches: BranchView[];
  progress: ProgressSummary;
}

type TemplateReview = { by: string; date: string };
type PlanSubject = { id: number; subject: string; level: string | null };

export interface PlanSnapshot {
  plan: PlanRow;
  tree: TopicView[];
  events: EventRow[];
}

export interface PlanPageData {
  student: { code: string; name: string };
  subjects: PlanSubject[];
  current: PlanSubject | null;
  filter: FilterKind;
  plan: { row: PlanRow; tree: TopicView[]; events: EventRow[]; templateReviewed: TemplateReview | null } | null;
  templates: { id: string; track: string; fitsLevel: boolean; reviewed: TemplateReview | null }[];
}

export type PlanChange =
  | { type: 'status'; nodeId: number; status: SkillStatus; evidence: Evidence | null; note: string | null }
  | { type: 'visibility'; nodeId: number; visibility: Visibility }
  | { type: 'move'; nodeId: number; direction: 'up' | 'down' }
  | { type: 'attach_foundation'; nodeId: number; refs: string[] }
  | { type: 'goal'; goal: string; examDate: string | null; focus: string | null };
