/**
 * One-time merge of today's nine plan templates (templates/plans/*.json) into
 * a draft master tree. After the content pass (plan 1, task 3) the master
 * file is edited by hand and this merge is not re-run.
 */
import { PLACEHOLDER_EMOJI, STRANDS, topicMinGrade, type Level, type MasterSkill, type MasterTopic, type MasterTree, type Placement, type StrandKey } from '../../frontend/lib/tree/master.ts';

export interface MergeReport {
  topicCount: number; skillCount: number; notes: string[];
  /** Every distinct template title for each topic and skill key, in precedence order. */
  titles: Record<string, string[]>;
}

interface TemplateSkill { key: string; title: string; gloss?: string; requires?: string[]; foundationRequires?: string[] }
interface TemplateBranch { key: string; title: string; skills: TemplateSkill[] }
interface TemplateTopic { key: string; title: string; branches: TemplateBranch[] }
interface Template { id: string; topics: TemplateTopic[]; curriculum?: { placements?: { grade: string; skillKeys: string[] }[] } }

const PREFIX: Record<string, string> = {
  'math-1-2': 'g1-2', 'math-3-4': 'g3-4', 'math-5-6': 'g5-6', 'math-7': 'g7', 'math-8': 'g8', 'math-9': 'g9',
  'math-3u': 'hs', 'math-4u': 'hs', 'math-5u': 'hs',
};
const LEVEL: Record<string, Level> = { 'math-3u': 3, 'math-4u': 4, 'math-5u': 5 };
/** High-school title precedence: the first template in this list names a shared topic or skill. */
const PRECEDENCE = ['math-4u', 'math-5u', 'math-3u'];
const GRADES: Record<string, number[]> = {
  'כיתה א–ב': [1, 2], 'כיתה ג–ד': [3, 4], 'כיתה ה–ו': [5, 6], 'כיתה ז': [7], 'כיתה ח': [8], 'כיתה ט': [9],
  'כיתה י': [10], 'כיתה יא': [11], 'כיתה יב': [12],
};
const STRAND: Record<string, StrandKey> = {
  num: 'numbers', frac: 'numbers',
  alg: 'algebra', seq: 'algebra', complex: 'algebra',
  models: 'functions', func: 'functions', calc: 'functions', integral: 'functions',
  geo: 'geometry', trig: 'geometry', analytic: 'geometry', space: 'geometry',
  data: 'data', stats: 'data', prob: 'data',
};

const rank = (id: string) => { const i = PRECEDENCE.indexOf(id); return i < 0 ? -1 : i; };

export function mergeTemplates(input: unknown[]): { tree: MasterTree; report: MergeReport } {
  const templates = (input as Template[]).slice().sort((a, b) => rank(a.id) - rank(b.id));
  const topics = new Map<string, MasterTopic & { needSet: Set<string>; noteList: string[] }>();
  const skills = new Map<string, MasterSkill>();
  const topicOfSkill = new Map<string, string>();
  const titles: Record<string, string[]> = {};
  const seeTitle = (key: string, title: string) => { if (!(titles[key] ??= []).includes(title)) titles[key].push(title); };

  for (const t of templates) {
    const prefix = PREFIX[t.id];
    if (!prefix) throw new Error(`unknown template ${t.id}`);
    const gradesOf = new Map<string, number[]>();
    for (const p of t.curriculum?.placements ?? []) {
      const grades = GRADES[p.grade];
      if (!grades) throw new Error(`unmapped grade ${p.grade} in ${t.id}`);
      for (const key of p.skillKeys) gradesOf.set(key, [...(gradesOf.get(key) ?? []), ...grades]);
    }
    for (const top of t.topics) {
      const strand = STRAND[top.key];
      if (!strand) throw new Error(`unmapped strand for ${t.id}:${top.key}`);
      for (const b of top.branches) {
        const topicKey = `${prefix}.${b.key}`;
        seeTitle(topicKey, b.title);
        let topic = topics.get(topicKey);
        if (!topic) {
          topic = { key: topicKey, title: b.title, strand, emoji: PLACEHOLDER_EMOJI, needs: [], skills: [], needSet: new Set(), noteList: [] };
          topics.set(topicKey, topic);
        } else if (topic.title !== b.title) topic.noteList.push(`title in ${t.id}: "${b.title}"`);
        for (const s of b.skills) {
          const skillKey = `${prefix}.${s.key}`;
          seeTitle(skillKey, s.title);
          let skill = skills.get(skillKey);
          if (!skill) {
            skill = { key: skillKey, title: s.title, ...(s.gloss ? { gloss: s.gloss } : {}), basic: false, placements: [] };
            skills.set(skillKey, skill);
            topic.skills.push(skill);
            topicOfSkill.set(skillKey, topicKey);
          } else if (skill.title !== s.title) topic.noteList.push(`skill ${skillKey} title in ${t.id}: "${s.title}"`);
          for (const grade of gradesOf.get(s.key) ?? []) {
            const place: Placement = LEVEL[t.id] ? { grade, level: LEVEL[t.id] } : { grade };
            if (!skill.placements.some(p => p.grade === place.grade && p.level === place.level)) skill.placements.push(place);
          }
        }
      }
    }
  }

  for (const t of templates) {
    const prefix = PREFIX[t.id];
    for (const top of t.topics) for (const b of top.branches) for (const s of b.skills) {
      const topic = topics.get(`${prefix}.${b.key}`)!;
      for (const r of s.requires ?? []) {
        const other = topicOfSkill.get(`${prefix}.${r}`);
        if (!other) topic.noteList.push(`requires not found: ${t.id}:${r}`);
        else if (other !== topic.key) topic.needSet.add(other);
      }
      for (const ref of s.foundationRequires ?? []) {
        const at = ref.indexOf(':');
        const other = at > 0 && PREFIX[ref.slice(0, at)] ? topicOfSkill.get(`${PREFIX[ref.slice(0, at)]}.${ref.slice(at + 1)}`) : undefined;
        if (!other) topic.noteList.push(`foundation ref not found: ${ref}`);
        else if (other !== topic.key) topic.needSet.add(other);
      }
    }
  }

  // Skill-level links never cycle, but collapsing them to topics can. Add the
  // topic edges in (needing key, needed key) order and drop, with a note for
  // the reviewer, any edge that would close a cycle.
  const kept = new Map<string, Set<string>>([...topics.keys()].map(k => [k, new Set<string>()]));
  const reaches = (from: string, to: string): boolean => {
    const stack = [from], seen = new Set<string>();
    while (stack.length) {
      const k = stack.pop()!;
      if (k === to) return true;
      if (seen.has(k)) continue;
      seen.add(k);
      stack.push(...kept.get(k)!);
    }
    return false;
  };
  for (const key of [...topics.keys()].sort()) {
    const topic = topics.get(key)!;
    for (const need of [...topic.needSet].sort()) {
      if (reaches(need, key)) topic.noteList.push(`needs ${need} dropped: it would close a cycle`);
      else kept.get(key)!.add(need);
    }
  }

  const strandOrder = STRANDS.map(s => s.key);
  const out: MasterTopic[] = [...topics.values()].map(({ needSet, noteList, ...topic }) => {
    for (const s of topic.skills) s.placements.sort((a, b) => a.grade - b.grade || (a.level ?? 0) - (b.level ?? 0));
    const notes = [...new Set(noteList)];
    return { ...topic, needs: [...kept.get(topic.key)!].sort(), ...(notes.length ? { notes } : {}) };
  }).sort((a, b) => strandOrder.indexOf(a.strand) - strandOrder.indexOf(b.strand)
    || topicMinGrade(a) - topicMinGrade(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const tree: MasterTree = {
    format: 'meabeclick.master-tree', formatVersion: 1, version: 1, reviewed: null,
    strands: STRANDS.map(s => ({ ...s })), topics: out,
  };
  return { tree, report: { topicCount: out.length, skillCount: skills.size, notes: out.flatMap(t => (t.notes ?? []).map(n => `${t.key}: ${n}`)), titles } };
}
