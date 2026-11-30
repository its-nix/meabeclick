/**
 * Plan rows in, rendered tree out.
 *
 * PURE — no database, no clock, no filesystem. Every rule the page shows
 * (current status, counts, blocked, changed since the last lesson, recommended)
 * is decided here and tested directly, because these are the judgements a tutor
 * acts on and they must not be buried in a Svelte component or an SQL string.
 */
import { SATISFIED, STATUSES, type Evidence, type SkillStatus, type Visibility } from '../../plan-status.ts';
import { isEarlierFoundation, isFoundationContainerKey, type PlanTemplate } from './templates.ts';

export type NodeRow = {
  id: number;
  key: string;
  parent_id: number | null;
  kind: 'topic' | 'branch' | 'skill';
  title: string;
  position: number;
  visibility: Visibility;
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

export type PrereqRow = { skill_id: number; requires_id: number };

/** An earlier-grade skill the tutor could attach to strengthen a struggling one. */
export interface FoundationSuggestion {
  /** "<templateId>:<skillKey>" — also the node key it gets once attached. */
  ref: string;
  title: string;
  templateId: string;
  /** The grade(s) its template covers, e.g. "כיתה ט"; null when unconstrained. */
  grade: string | null;
}

/** What buildTree needs to resolve foundationRequires: the catalog, and
 *  which template this plan's own (un-prefixed) node keys belong to. */
export interface FoundationContext { planTemplateId: string; templates: PlanTemplate[] }

/** Statuses at which an earlier-grade gap is worth suggesting. */
const STRUGGLING: SkillStatus[] = ['needs_review', 'started', 'guided'];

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

const zeroCounts = (): Counts =>
  Object.fromEntries(STATUSES.map(s => [s, 0])) as Counts;

const progressFor = (skills: SkillView[]): ProgressSummary => {
  const total = skills.length;
  const completed = skills.filter(s => SATISFIED.includes(s.status)).length;
  const mastered = skills.filter(s => s.status === 'independent').length;
  return { total, completed, mastered, percent: total ? Math.round((completed / total) * 100) : 0 };
};

/** The latest status event for a node, or not_checked when there is none.
 *  Ordered by event id: two events can share a timestamp, ids cannot. */
/**
 * The status events that still stand, with corrections applied in place.
 *
 * A correction replaces an earlier event; it does not pile a newer opinion
 * on top of it. Those differ whenever the corrected event is not the most
 * recent one: fixing a typo in last month's entry must not override what
 * the tutor recorded last week, which is what "newest row wins" would do,
 * since the correction is appended last.
 *
 * So a correcting event takes the CORRECTED event's position in the
 * timeline, and the corrected event drops out. Correct a chain (a fix of a
 * fix) and it still resolves to one event at the original position.
 *
 * Exported for the history view, which needs to show a superseded event
 * struck through beneath its replacement rather than hide it — the log is
 * append-only, and being able to read what was first written is the point.
 */
export function effectiveStatusEvents(events: EventRow[], nodeId: number): EventRow[] {
  const mine = events.filter(e => e.type === 'status' && e.node_id === nodeId && e.status);
  const byId = new Map(mine.map(e => [e.id, e]));
  const correctedBy = new Map<number, EventRow>();
  for (const e of mine) {
    if (e.corrects !== null && byId.has(e.corrects)) correctedBy.set(e.corrects, e);
  }

  const out: EventRow[] = [];
  for (const e of mine) {
    // A correction is placed at the event it corrects, not at its own id.
    if (e.corrects !== null && byId.has(e.corrects)) continue;
    // Follow the chain: the newest correction of this event wins its slot.
    let resolved = e;
    const seen = new Set<number>([e.id]);
    while (correctedBy.has(resolved.id)) {
      const next = correctedBy.get(resolved.id)!;
      if (seen.has(next.id)) break;   // a cycle cannot happen through the API, but must not hang if it does
      seen.add(next.id);
      resolved = next;
    }
    // …at the ORIGINAL event's position.
    out.push({ ...resolved, id: e.id });
  }
  return out;
}

export function currentStatus(events: EventRow[], nodeId: number): SkillStatus {
  let best: EventRow | null = null;
  for (const e of effectiveStatusEvents(events, nodeId)) {
    if (!best || e.id > best.id) best = e;
  }
  return best?.status ?? 'not_checked';
}

/**
 * When a skill was last taught, from `covered` events — never from status.
 *
 * "Taught" and "understood" are different facts (see the design note). A
 * skill can be covered and still `not_checked`, which is the honest state
 * after a first lesson on it, and the one the plan page should show as
 * «נלמד, טרם נבדק» rather than a bare «לא נבדק».
 */
export function lastCoveredAt(events: EventRow[], nodeId: number): string | null {
  const retracted = new Set(events
    .filter(e => e.type === 'covered' && e.node_id === nodeId && e.corrects != null)
    .map(e => e.corrects));
  let best: EventRow | null = null;
  for (const e of events) {
    if (e.type !== 'covered' || e.node_id !== nodeId || e.corrects != null || retracted.has(e.id)) continue;
    if (!best || e.id > best.id) best = e;
  }
  return best?.at ?? null;
}

export function buildTree(
  nodes: NodeRow[],
  prereqs: PrereqRow[],
  events: EventRow[],
  lastLessonAt: string | null,
  foundations?: FoundationContext,
): TopicView[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const childrenOf = new Map<number | null, NodeRow[]>();
  for (const node of nodes) {
    const list = childrenOf.get(node.parent_id) ?? [];
    list.push(node);
    childrenOf.set(node.parent_id, list);
  }
  for (const list of childrenOf.values()) list.sort((a, b) => a.position - b.position);

  const status = new Map<number, SkillStatus>();
  const changedAt = new Map<number, string>();
  for (const node of nodes) {
    if (node.kind === 'skill') status.set(node.id, currentStatus(events, node.id));
  }
  for (const e of events) {
    if ((e.type !== 'status' && e.type !== 'covered') || e.node_id === null) continue;
    const seen = changedAt.get(e.node_id);
    if (!seen || e.at > seen) changedAt.set(e.node_id, e.at);
  }

  const requiredBy = new Map<number, number[]>();
  for (const { skill_id, requires_id } of prereqs) {
    requiredBy.set(skill_id, [...(requiredBy.get(skill_id) ?? []), requires_id]);
  }

  const nodeByKey = new Map(nodes.map(n => [n.key, n]));
  const hiddenFoundationContainer = nodes.some(n => isFoundationContainerKey(n.key) && n.visibility === 'hidden');
  const templateSkills = new Map<string, { skill: PlanTemplate['topics'][number]['branches'][number]['skills'][number]; template: PlanTemplate }>();
  for (const template of foundations?.templates ?? []) {
    for (const topic of template.topics) for (const branch of topic.branches) for (const skill of branch.skills) {
      templateSkills.set(`${template.id}:${skill.key}`, { skill, template });
    }
  }
  /** Foundation nodes are keyed "<template>:<key>"; the plan's own are bare. */
  const foundationsFor = (node: NodeRow, own: SkillStatus): FoundationSuggestion[] => {
    if (!foundations || hiddenFoundationContainer || !STRUGGLING.includes(own)) return [];
    const ref = node.key.includes(':') ? node.key : `${foundations.planTemplateId}:${node.key}`;
    const target = templateSkills.get(ref);
    if (!target) return [];
    const out: FoundationSuggestion[] = [];
    for (const wanted of new Set(target.skill.foundationRequires)) {
      if (isFoundationContainerKey(wanted)) continue;
      const found = templateSkills.get(wanted);
      if (!found || !isEarlierFoundation(found.template, target.template)) continue;
      // Already in the plan is not enough: offer it again unless THIS skill
      // already requires it, so one foundation can serve a second target.
      const existing = nodeByKey.get(wanted);
      if (existing && (existing.visibility === 'hidden' || (requiredBy.get(node.id) ?? []).includes(existing.id))) continue;
      out.push({
        ref: wanted, title: found.skill.title, templateId: found.template.id,
        grade: found.template.grades?.join(' / ') ?? null,
      });
    }
    return out;
  };

  const skillView = (node: NodeRow): SkillView => {
    const blockedBy: string[] = [];
    for (const requiredId of requiredBy.get(node.id) ?? []) {
      const required = byId.get(requiredId);
      // A hidden prerequisite is one the tutor has taken out of this student's
      // plan; it cannot go on blocking what is still in it.
      if (!required || required.visibility === 'hidden') continue;
      const branch = required.parent_id === null ? undefined : byId.get(required.parent_id);
      const topic = branch?.parent_id == null ? undefined : byId.get(branch.parent_id);
      if (branch?.visibility === 'hidden' || topic?.visibility === 'hidden') continue;
      if (!SATISFIED.includes(status.get(requiredId) ?? 'not_checked')) blockedBy.push(required.title);
    }
    const own = status.get(node.id) ?? 'not_checked';
    const at = changedAt.get(node.id);
    const suggestions = foundationsFor(node, own);
    return {
      id: node.id,
      key: node.key,
      title: node.title,
      visibility: node.visibility,
      status: own,
      changed: !!(lastLessonAt && at && at > lastLessonAt),
      blocked: blockedBy.length > 0,
      blockedBy,
      recommended: blockedBy.length === 0 && ['needs_review', 'guided', 'started'].includes(own),
      coveredAt: lastCoveredAt(events, node.id),
      ...(suggestions.length ? { foundationSuggestions: suggestions } : {}),
    };
  };

  const countInto = (counts: Counts, skills: SkillView[]): void => {
    for (const s of skills) {
      if (s.visibility === 'hidden') continue;
      counts[s.status] += 1;
    }
  };

  return (childrenOf.get(null) ?? [])
    .filter(n => n.kind === 'topic')
    .map(topic => {
      const counts = zeroCounts();
      const branches = (childrenOf.get(topic.id) ?? []).map(branch => {
        const skills = (childrenOf.get(branch.id) ?? [])
          .filter(n => n.kind === 'skill')
          .map(skillView);
        const branchCounts = zeroCounts();
        countInto(branchCounts, skills);
        // A hidden branch's own row never renders (PlanTree filters it out),
        // so its skills must not silently keep summarising the topic above
        // it — the same exemption countInto already gives a hidden SKILL.
        if (branch.visibility !== 'hidden') countInto(counts, skills);
        return {
          id: branch.id, key: branch.key, title: branch.title,
          visibility: branch.visibility, counts: branchCounts, skills,
          progress: progressFor(skills),
        };
      });
      return {
        id: topic.id, key: topic.key, title: topic.title,
        visibility: topic.visibility, counts, branches,
        progress: progressFor(branches.flatMap(b => b.skills)),
      };
    });
}
