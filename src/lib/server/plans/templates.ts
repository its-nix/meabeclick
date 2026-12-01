/**
 * Reviewed skill-tree templates: one per subject and track.
 *
 * These are CONFIG, not content — they live in the repo, are
 * read off process.cwd() at runtime, and are copied into the image by their own COPY line in the Dockerfile. They never live
 * under DATA_DIR.
 *
 * validateTemplate() is exported separately from the loader so CI can run it
 * against the shipped files (tests/unit/plan-template-content.test.mjs). A
 * broken template must fail there, in a pull request, rather than at a tutor's
 * first click.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SATISFIED, STATUSES, type SkillStatus } from '../../plan-status.ts';

export interface TemplateSkill {
  key: string;
  title: string;
  gloss?: string;
  /** Keys of skills that should come first. May cross topics. */
  requires?: string[];
  /**
   * Earlier-grade skills that may be worth re-checking when THIS skill is a
   * struggle, each "<templateId>:<skillKey>". Advisory, never copied into a
   * plan on its own: a tutor attaches one deliberately (see
   * plans/store.ts attachFoundationSkills), and only then does it block.
   * Kept apart from `requires`, which stays strictly intra-template.
   */
  foundationRequires?: string[];
}

export const FOUNDATION_TOPIC_KEY = 'foundations:topic';
export const FOUNDATION_BRANCH_KEY = 'foundations:branch';

export function isFoundationContainerKey(key: string): boolean {
  return key === FOUNDATION_TOPIC_KEY || key === FOUNDATION_BRANCH_KEY;
}

/** Splits "<templateId>:<skillKey>" at the first colon; null when malformed. */
export function parseFoundationRef(ref: unknown): { templateId: string; skillKey: string } | null {
  if (typeof ref !== 'string') return null;
  const at = ref.indexOf(':');
  if (at <= 0 || at === ref.length - 1) return null;
  return { templateId: ref.slice(0, at), skillKey: ref.slice(at + 1) };
}

export interface TemplateBranch { key: string; title: string; skills: TemplateSkill[] }
export interface TemplateTopic { key: string; title: string; branches: TemplateBranch[] }

export interface CurriculumSource {
  /** Existing research source ID, qualified by grade when one citation has multiple PDFs. */
  id: string; url: string; documentSha256: string; pageCount: number;
}
export interface CurriculumPlacement {
  grade: string; skillKeys: string[]; sourceId: string; pages: number[]; evidence: string; questionnaires: string[];
}
export interface CurriculumRestriction {
  questionnaire: string; skillKey: string; scope: 'excluded' | 'restricted';
  note: string; sourceId: string; pages: number[];
}
export interface CurriculumMapping {
  schoolYear: string; checkedAt: string; sources: CurriculumSource[];
  placements: CurriculumPlacement[]; examRestrictions: CurriculumRestriction[];
}

export interface PlanTemplate {
  id: string;
  version: number;
  subject: string;
  track: string;
  questionnaires?: string[];
  source?: string;
  /** Content-checked topic/grade mapping, separate from human teaching approval below. */
  curriculum?: CurriculumMapping;
  /** null until the tutor has read the tree end to end. */
  reviewed: { by: string; date: string } | null;
  /**
   * Grades this template applies to (booking's grade options, e.g. "כיתה י").
   * Absent means unconstrained — fits any grade. This is deliberately never
   * inferred from a bagrut track: the booking form only ever collects a
   * grade, never a track, so 4 vs 5 units is a separate decision a template
   * cannot make for the tutor.
   */
  grades?: string[];
  topics: TemplateTopic[];
}

const gradeNames = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב'];

function gradeBounds(template: PlanTemplate): [number, number] | null {
  if (!template.grades?.length) return null;
  let low = Infinity, high = -Infinity;
  for (const label of template.grades) {
    const parts = /^כיתה\s+([א-ת]+)(?:\s*[-–]\s*([א-ת]+))?$/.exec(label.trim());
    if (!parts) return null;
    const start = gradeNames.indexOf(parts[1]), end = gradeNames.indexOf(parts[2] ?? parts[1]);
    if (start < 0 || end < start) return null;
    low = Math.min(low, start);
    high = Math.max(high, end);
  }
  return [low, high];
}

export function isEarlierFoundation(source: PlanTemplate, target: PlanTemplate): boolean {
  if (source.subject !== target.subject) return false;
  const from = gradeBounds(source), to = gradeBounds(target);
  return !!from && !!to && from[1] < to[0];
}

const TEMPLATE_DIR = join(process.cwd(), 'templates', 'plans');

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every problem with `value`, in reading order. Empty means valid. */
export function validateTemplate(value: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(value)) return ['template is not an object'];

  for (const field of ['id', 'subject', 'track'] as const) {
    if (typeof value[field] !== 'string' || !(value[field] as string).trim()) {
      errors.push(`${field} must be a non-empty string`);
    }
  }
  if (typeof value.version !== 'number' || !Number.isInteger(value.version)) {
    errors.push('version must be an integer');
  }
  const reviewed = value.reviewed;
  if (reviewed !== null) {
    if (!isObject(reviewed) || typeof reviewed.by !== 'string' || typeof reviewed.date !== 'string') {
      errors.push('reviewed must be null or { by, date }');
    }
  }

  // grades is optional — absent means "fits any grade", which keeps every
  // template written before this field existed valid. When present it must
  // be a non-empty array of non-empty strings; anything else is a mistake
  // rather than a template that means "no grades apply".
  if ('grades' in value && value.grades !== undefined) {
    const grades = value.grades;
    if (!Array.isArray(grades) || grades.length === 0 ||
        !grades.every(g => typeof g === 'string' && g.trim())) {
      errors.push('grades must be absent or a non-empty array of non-empty strings');
    }
  }

  const topics = value.topics;
  if (!Array.isArray(topics) || topics.length === 0) {
    errors.push('topics must be a non-empty array');
    return errors;
  }

  const keys = new Set<string>();
  const skillKeys = new Set<string>();
  const requires = new Map<string, string[]>();

  const noteKey = (key: unknown, where: string): string | null => {
    if (typeof key !== 'string' || !key.trim()) {
      errors.push(`${where}: key must be a non-empty string`);
      return null;
    }
    if (keys.has(key)) errors.push(`duplicate key ${key}`);
    keys.add(key);
    return key;
  };

  topics.forEach((topic, ti) => {
    if (!isObject(topic)) { errors.push(`topic ${ti} is not an object`); return; }
    noteKey(topic.key, `topic ${ti}`);
    if (typeof topic.title !== 'string' || !topic.title.trim()) errors.push(`topic ${ti}: title is required`);
    const branches = topic.branches;
    if (!Array.isArray(branches) || branches.length === 0) {
      errors.push(`topic ${String(topic.key)}: branches must be a non-empty array`);
      return;
    }
    branches.forEach((branch, bi) => {
      if (!isObject(branch)) { errors.push(`branch ${bi} is not an object`); return; }
      noteKey(branch.key, `branch ${bi}`);
      if (typeof branch.title !== 'string' || !branch.title.trim()) errors.push(`branch ${bi}: title is required`);
      const skills = branch.skills;
      if (!Array.isArray(skills) || skills.length === 0) {
        errors.push(`branch ${String(branch.key)}: skills must be a non-empty array`);
        return;
      }
      skills.forEach((skill, si) => {
        if (!isObject(skill)) { errors.push(`skill ${si} is not an object`); return; }
        const key = noteKey(skill.key, `skill ${si}`);
        if (typeof skill.title !== 'string' || !skill.title.trim()) errors.push(`skill ${si}: title is required`);
        if (key) {
          skillKeys.add(key);
          const req = skill.requires ?? [];
          if (!Array.isArray(req)) errors.push(`skill ${key}: requires must be an array`);
          else requires.set(key, req.map(String));
          if (skill.foundationRequires !== undefined) {
            const fr = skill.foundationRequires;
            if (!Array.isArray(fr)) errors.push(`skill ${key}: foundationRequires must be an array`);
            else for (const ref of fr) {
              const parsed = parseFoundationRef(ref);
              if (!parsed) errors.push(`skill ${key}: foundationRequires ${String(ref)} must look like "<templateId>:<skillKey>"`);
              else if (parsed.templateId === value.id) {
                errors.push(`skill ${key}: foundationRequires ${ref} points into the same template — use requires`);
              }
            }
          }
        }
      });
    });
  });

  for (const [key, req] of requires) {
    for (const target of req) {
      if (!skillKeys.has(target)) {
        errors.push(`skill ${key}: requires ${target}, which is not a skill in this template`);
      }
    }
  }

  // Depth-first cycle detection over the prerequisite edges.
  const state = new Map<string, 'open' | 'done'>();
  const walk = (key: string, trail: string[]): void => {
    if (state.get(key) === 'done') return;
    if (state.get(key) === 'open') {
      errors.push(`prerequisite cycle: ${[...trail, key].join(' → ')}`);
      return;
    }
    state.set(key, 'open');
    for (const next of requires.get(key) ?? []) {
      if (skillKeys.has(next)) walk(next, [...trail, key]);
    }
    state.set(key, 'done');
  };
  for (const key of skillKeys) walk(key, []);

  if (value.curriculum !== undefined) errors.push(...validateCurriculum(value.curriculum, skillKeys, value.grades, value.questionnaires));

  return errors;
}

function validateCurriculum(value: unknown, skills: Set<string>, grades: unknown, questionnaires: unknown): string[] {
  if (!isObject(value)) return ['curriculum must be an object'];
  const errors: string[] = [];
  if (typeof value.schoolYear !== 'string' || !value.schoolYear.trim() ||
      typeof value.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.checkedAt)) errors.push('curriculum year and checkedAt are required');
  if (!Array.isArray(value.sources) || !value.sources.length || !Array.isArray(value.placements) || !value.placements.length || !Array.isArray(value.examRestrictions)) {
    return [...errors, 'curriculum sources/placements must be non-empty arrays and examRestrictions an array'];
  }
  const sources = new Map<string, number>();
  for (const source of value.sources) {
    if (!isObject(source) || typeof source.id !== 'string' || !source.id || sources.has(source.id) ||
        typeof source.url !== 'string' || !/^https:\/\/meyda\.education\.gov\.il\/.+\.pdf$/i.test(source.url) ||
        typeof source.documentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.documentSha256) ||
        !Number.isInteger(source.pageCount) || Number(source.pageCount) < 1) errors.push('curriculum source is invalid or duplicated');
    else sources.set(source.id, Number(source.pageCount));
  }
  const checkCitation = (row: Record<string, unknown>) => {
    const count = sources.get(String(row.sourceId));
    if (!count) errors.push(`curriculum unknown source ${String(row.sourceId)}`);
    if (!Array.isArray(row.pages) || !row.pages.length || !row.pages.every(p => Number.isInteger(p) && p >= 1 && p <= (count ?? 0))) errors.push('curriculum pages outside source');
  };
  const mapped = new Set<string>();
  const mappedGrades = new Set<string>();
  for (const row of value.placements) {
    if (!isObject(row)) { errors.push('curriculum placement is not an object'); continue; }
    checkCitation(row);
    if (typeof row.grade !== 'string' || !Array.isArray(grades) || !grades.includes(row.grade)) errors.push('curriculum placement grade is not declared');
    else mappedGrades.add(row.grade);
    if (typeof row.evidence !== 'string' || !row.evidence.trim()) errors.push('curriculum placement evidence is required');
    if (!Array.isArray(row.questionnaires) || row.questionnaires.some(q => !Array.isArray(questionnaires) || !questionnaires.includes(q))) errors.push('curriculum placement questionnaire is not declared');
    if (!Array.isArray(row.skillKeys) || !row.skillKeys.length) errors.push('curriculum placement skillKeys must be non-empty');
    else for (const key of row.skillKeys) {
      if (!skills.has(key)) errors.push(`curriculum unknown skill ${String(key)}`);
      else mapped.add(key);
    }
  }
  for (const key of skills) if (!mapped.has(key)) errors.push(`curriculum unmapped skill ${key}`);
  if (Array.isArray(grades)) for (const grade of grades) if (!mappedGrades.has(grade)) errors.push(`curriculum unmapped grade ${grade}`);
  for (const row of value.examRestrictions) {
    if (!isObject(row)) { errors.push('curriculum restriction is not an object'); continue; }
    checkCitation(row);
    if (!skills.has(String(row.skillKey))) errors.push(`curriculum unknown restriction skill ${String(row.skillKey)}`);
    if (!Array.isArray(questionnaires) || !questionnaires.includes(row.questionnaire)) errors.push('curriculum restriction questionnaire is not declared');
    if (!['excluded', 'restricted'].includes(String(row.scope)) || typeof row.note !== 'string' || !row.note.trim()) errors.push('curriculum restriction scope/note is required');
  }
  return errors;
}

export interface CatalogIssue { message: string; templateIds: string[] }

/** Every cross-template problem, with the templates each one involves. */
function catalogIssues(templates: PlanTemplate[]): CatalogIssue[] {
  const issues: CatalogIssue[] = [];
  const ids = new Set<string>();
  /** "<template>:<skill>" → its outgoing edges (intra requires + foundation). */
  const graph = new Map<string, string[]>();

  for (const t of templates) {
    if (ids.has(t.id)) issues.push({ message: `duplicate template id ${t.id}`, templateIds: [t.id] });
    ids.add(t.id);
    for (const topic of t.topics) for (const branch of topic.branches) for (const skill of branch.skills) {
      graph.set(`${t.id}:${skill.key}`, []);
    }
  }

  for (const t of templates) {
    for (const topic of t.topics) for (const branch of topic.branches) for (const skill of branch.skills) {
      const from = `${t.id}:${skill.key}`;
      const edges = graph.get(from)!;
      for (const req of skill.requires ?? []) {
        if (graph.has(`${t.id}:${req}`)) edges.push(`${t.id}:${req}`);
      }
      for (const ref of skill.foundationRequires ?? []) {
        const parsed = parseFoundationRef(ref);
        if (!parsed) {
          issues.push({ message: `${from}: foundationRequires ${String(ref)} is malformed`, templateIds: [t.id] });
        } else if (isFoundationContainerKey(ref)) {
          issues.push({ message: `${from}: foundationRequires ${ref} is a reserved container key`, templateIds: [t.id] });
        } else if (!ids.has(parsed.templateId)) {
          issues.push({ message: `${from}: foundationRequires ${ref}, but there is no template ${parsed.templateId}`, templateIds: [t.id] });
        } else if (!graph.has(ref)) {
          issues.push({ message: `${from}: foundationRequires ${ref}, which is not a skill in ${parsed.templateId}`, templateIds: [t.id] });
        } else {
          edges.push(ref);
        }
      }
    }
  }

  const state = new Map<string, 'open' | 'done'>();
  const walk = (node: string, trail: string[]): void => {
    if (state.get(node) === 'done') return;
    if (state.get(node) === 'open') {
      const cycle = [...trail.slice(trail.indexOf(node)), node];
      issues.push({
        message: `prerequisite cycle across templates: ${cycle.join(' → ')}`,
        templateIds: [...new Set(cycle.map(n => n.slice(0, n.indexOf(':'))))],
      });
      return;
    }
    state.set(node, 'open');
    for (const next of graph.get(node) ?? []) walk(next, [...trail, node]);
    state.set(node, 'done');
  };
  for (const node of graph.keys()) walk(node, []);
  return issues;
}

/**
 * Checks the references BETWEEN templates, which validateTemplate cannot see:
 * every foundationRequires must resolve to a skill in another template, and
 * the graph of requires + foundationRequires over the whole catalog must be
 * acyclic. Takes templates that already pass validateTemplate. Empty = valid.
 */
export function validateTemplateCatalog(templates: PlanTemplate[]): string[] {
  return catalogIssues(templates).map(i => i.message);
}

/** A copy of `t` with every foundationRequires removed. */
function withoutFoundations(t: PlanTemplate): PlanTemplate {
  const copy = structuredClone(t);
  for (const topic of copy.topics) for (const branch of topic.branches) for (const skill of branch.skills) {
    delete skill.foundationRequires;
  }
  return copy;
}

let cache: PlanTemplate[] | null = null;

/** Every valid template on disk. Invalid ones are warned about and skipped, so
 *  one broken file cannot take the page down for every other track. */
export function loadTemplates(): PlanTemplate[] {
  if (cache) return cache;
  let files: string[] = [];
  try {
    files = readdirSync(TEMPLATE_DIR).filter(f => f.endsWith('.json')).sort();
  } catch {
    console.warn(`WARNING: ${TEMPLATE_DIR} is missing — no learning-plan templates are available`);
    cache = [];
    return cache;
  }

  const out: PlanTemplate[] = [];
  for (const file of files) {
    const path = join(TEMPLATE_DIR, file);
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      const errors = validateTemplate(parsed);
      if (errors.length) {
        console.warn(`WARNING: ${path} is not a valid plan template: ${errors.join('; ')}`);
        continue;
      }
      // Match templateById's first-file precedence before resolving cross-template hints.
      if (out.some(template => template.id === parsed.id)) {
        console.warn(`WARNING: ${path} skipped: duplicate template id ${parsed.id}`);
        continue;
      }
      out.push(parsed as PlanTemplate);
    } catch (e) {
      console.warn(`WARNING: ${path} could not be read: ${(e as Error).message}`);
    }
  }
  // Cross-template references can only be judged once every file is read.
  // A template caught in a bad reference keeps serving its own skills; only
  // its foundation hints are dropped, so one bad pointer cannot disable a track.
  const issues = catalogIssues(out);
  if (issues.length) {
    console.warn(`WARNING: plan template catalog: ${issues.map(i => i.message).join('; ')}`);
    const bad = new Set(issues.flatMap(i => i.templateIds));
    cache = out.map(t => (bad.has(t.id) ? withoutFoundations(t) : t));
    return cache;
  }
  cache = out;
  return cache;
}

export function templateById(id: string): PlanTemplate | null {
  return loadTemplates().find(t => t.id === id) ?? null;
}

export function templatesForSubject(subject: string): PlanTemplate[] {
  const wanted = subject.trim();
  return loadTemplates().filter(t => t.subject === wanted);
}

/**
 * True when `template` could reasonably be offered for a student at `level`.
 *
 * A template with no `grades` is unconstrained and fits any level, including
 * a missing one. A template that does declare `grades` only fits a level
 * that, trimmed, appears in that list — a missing or blank level never
 * fits it, since there is nothing to match against.
 */
export function templateFitsLevel(template: PlanTemplate, level: string | null): boolean {
  if (!template.grades) return true;
  const trimmed = level?.trim();
  if (!trimmed) return false;
  return template.grades.map(g => g.trim()).includes(trimmed);
}

/** All compatible tracks when units are unknown; never infer a learner's track from grade. */
export function curriculumForLevel(input: { level: string | null; units?: string | null; questionnaire?: string | null }) {
  return loadTemplates().filter(t => templateFitsLevel(t, input.level) && t.curriculum &&
    (!/^math-[345]u$/.test(t.id) || !input.units || t.id === `math-${input.units}u`) &&
    (!input.questionnaire || t.questionnaires?.includes(input.questionnaire))).map(t => {
    const curriculum = t.curriculum!;
    const placements = curriculum.placements.filter(p => input.questionnaire
      ? (!p.questionnaires.length || p.questionnaires.includes(input.questionnaire)) : p.grade === input.level?.trim());
    const restrictions = curriculum.examRestrictions.filter(r => r.questionnaire === input.questionnaire).map(r => ({
      ...r, citation: { ...curriculum.sources.find(s => s.id === r.sourceId)!, pages: r.pages, evidence: r.note },
    }));
    const keys = new Set(placements.flatMap(p => p.skillKeys));
    return {
      templateId: t.id, templateVersion: t.version, schoolYear: curriculum.schoolYear,
      checkedAt: curriculum.checkedAt, source: 'curriculum' as const,
      restrictionCoverage: 'partial' as const, restrictions,
      questionnaires: input.questionnaire ? [input.questionnaire] : [...new Set(placements.flatMap(p => p.questionnaires))],
      skills: t.topics.flatMap(topic => topic.branches.flatMap(branch => branch.skills)).filter(s => keys.has(s.key)).map(skill => {
        const restriction = curriculum.examRestrictions.find(r => r.skillKey === skill.key && r.questionnaire === input.questionnaire) ?? null;
        return { key: skill.key, ref: `${t.id}:${skill.key}`, title: skill.title,
          examScope: restriction?.scope ?? (input.questionnaire && placements.some(p => p.questionnaires.includes(input.questionnaire!) && p.skillKeys.includes(skill.key)) ? 'not-flagged' : 'curriculum'), restriction,
          citations: [...placements.filter(p => p.skillKeys.includes(skill.key)).map(p => ({
            ...curriculum.sources.find(s => s.id === p.sourceId)!, pages: p.pages, evidence: p.evidence,
          })), ...restrictions.filter(r => r.skillKey === skill.key).map(r => r.citation)],
        };
      }),
    };
  });
}

export interface PrerequisiteDiagnostic {
  ref: string; templateId: string; skillKey: string; title: string; status: SkillStatus;
  kind: 'confirmed-gap' | 'unassessed' | 'in-progress';
  source: 'curriculum-prerequisite'; targetRefs: string[]; depth: number;
}

/** Read-only candidates for Q1/P1/P2. Edges are pedagogical hints, never learner evidence or automatic plan attachments. */
export function selectPrerequisiteDiagnostics(input: {
  templateId: string; skillKeys: string[]; statuses?: Partial<Record<string, SkillStatus>>;
}): PrerequisiteDiagnostic[] {
  const templates = loadTemplates();
  const target = templates.find(t => t.id === input.templateId);
  if (!target) return [];
  const catalog = new Map<string, { template: PlanTemplate; skill: TemplateSkill }>(templates.flatMap(t => t.topics.flatMap(tp => tp.branches.flatMap(b => b.skills.map(s =>
    [`${t.id}:${s.key}`, { template: t, skill: s }] as const)))));
  const candidates = new Map<string, PrerequisiteDiagnostic>();
  const statusOf = (ref: string): SkillStatus => {
    const status = input.statuses?.[ref];
    return status && STATUSES.includes(status) ? status : 'not_checked';
  };
  for (const key of new Set(input.skillKeys)) {
    const targetRef = `${target.id}:${key}`;
    const seen = new Map<string, number>();
    const walk = (ref: string, depth: number): void => {
      if ((seen.get(ref) ?? Infinity) <= depth) return;
      seen.set(ref, depth);
      const entry = catalog.get(ref);
      if (!entry || SATISFIED.includes(statusOf(ref))) return;
      const { template, skill } = entry;
      if (depth) {
        const status = statusOf(ref);
        const prior = candidates.get(ref);
        candidates.set(ref, { ref, templateId: template.id, skillKey: skill.key, title: skill.title, status,
          kind: status === 'needs_review' ? 'confirmed-gap' : status === 'not_checked' ? 'unassessed' : 'in-progress',
          source: 'curriculum-prerequisite', depth: Math.min(depth, prior?.depth ?? Infinity),
          targetRefs: [...new Set([...(prior?.targetRefs ?? []), targetRef])],
        });
      }
      for (const next of skill.requires ?? []) walk(`${template.id}:${next}`, depth + 1);
      for (const next of skill.foundationRequires ?? []) {
        const foundation = catalog.get(next);
        if (foundation && isEarlierFoundation(foundation.template, template)) walk(next, depth + 1);
      }
    };
    walk(targetRef, 0);
  }
  const rank = { 'confirmed-gap': 0, unassessed: 1, 'in-progress': 2 };
  return [...candidates.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.depth - b.depth || a.ref.localeCompare(b.ref));
}
