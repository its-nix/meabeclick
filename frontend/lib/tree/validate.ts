/**
 * Validation for the master tree. Collects every error rather than stopping
 * at the first, so one CI run lists everything a reviewer has to fix.
 */
import { PLACEHOLDER_EMOJI, STRANDS, type MasterTopic } from './master.ts';

const KEY = /^[a-z0-9][a-z0-9.-]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEVELS = [3, 4, 5];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** The first needs cycle found, as a path that ends where it starts; null for a DAG. */
export function findNeedsCycle(topics: MasterTopic[]): string[] | null {
  const byKey = new Map(topics.map(t => [t.key, t]));
  const state = new Map<string, 'grey' | 'black'>();
  const path: string[] = [];
  const visit = (key: string): string[] | null => {
    const mark = state.get(key);
    if (mark === 'black') return null;
    if (mark === 'grey') return [...path.slice(path.indexOf(key)), key];
    state.set(key, 'grey');
    path.push(key);
    for (const next of [...(byKey.get(key)?.needs ?? [])].sort()) {
      if (!byKey.has(next) || next === key) continue;
      const found = visit(next);
      if (found) return found;
    }
    path.pop();
    state.set(key, 'black');
    return null;
  };
  for (const key of [...byKey.keys()].sort()) {
    const found = visit(key);
    if (found) return found;
  }
  return null;
}

export function validateMasterTree(raw: unknown, opts: { complete?: boolean } = {}): string[] {
  const errors: string[] = [];
  if (!isObject(raw)) return ['tree: not an object'];
  if (raw.format !== 'meabeclick.master-tree') errors.push('format: must be "meabeclick.master-tree"');
  if (raw.formatVersion !== 1) errors.push('formatVersion: must be 1');
  if (!Number.isInteger(raw.version) || (raw.version as number) < 1) errors.push('version: must be a positive integer');

  const reviewed = raw.reviewed;
  if (reviewed !== null && !(isObject(reviewed) && nonEmpty(reviewed.by) && typeof reviewed.date === 'string' && DATE.test(reviewed.date)))
    errors.push('reviewed: must be null or { by, date: YYYY-MM-DD }');

  const strands = Array.isArray(raw.strands) ? raw.strands : [];
  const strandsOk = strands.length === STRANDS.length
    && STRANDS.every((s, i) => isObject(strands[i]) && strands[i].key === s.key && strands[i].title === s.title);
  if (!strandsOk) errors.push(`strands: must be exactly ${STRANDS.map(s => s.key).join(', ')}, in that order`);
  const strandKeys = new Set<string>(STRANDS.map(s => s.key));

  if (!Array.isArray(raw.topics)) return [...errors, 'topics: must be an array'];
  const topics = raw.topics as unknown[];
  const seen = new Set<string>();
  const topicKeys = new Set<string>();
  const claim = (key: unknown, where: string) => {
    if (typeof key !== 'string' || !KEY.test(key)) { errors.push(`${where}: key ${JSON.stringify(key)} must be lowercase ascii`); return; }
    if (seen.has(key)) errors.push(`${where}: duplicate key ${key}`);
    seen.add(key);
  };
  for (const [i, t] of topics.entries()) {
    if (isObject(t) && typeof t.key === 'string') topicKeys.add(t.key);
    else if (!isObject(t)) errors.push(`topics[${i}]: not an object`);
  }

  const usedStrands = new Set<string>();
  for (const [i, t] of topics.entries()) {
    if (!isObject(t)) continue;
    const where = `topic ${typeof t.key === 'string' ? t.key : `#${i}`}`;
    claim(t.key, where);
    if (!nonEmpty(t.title)) errors.push(`${where}: title is required`);
    if (typeof t.strand !== 'string' || !strandKeys.has(t.strand)) errors.push(`${where}: unknown strand ${JSON.stringify(t.strand)}`);
    else usedStrands.add(t.strand);
    if (!nonEmpty(t.emoji)) errors.push(`${where}: emoji is required`);
    else if (opts.complete && t.emoji === PLACEHOLDER_EMOJI) errors.push(`${where}: emoji is still the placeholder`);

    if (!Array.isArray(t.needs)) errors.push(`${where}: needs must be an array`);
    else {
      const needs = new Set<string>();
      for (const n of t.needs) {
        if (n === t.key) errors.push(`${where}: needs itself`);
        else if (typeof n !== 'string' || !topicKeys.has(n)) errors.push(`${where}: needs unknown topic ${n}`);
        if (needs.has(n)) errors.push(`${where}: needs ${n} twice`);
        needs.add(n);
      }
    }
    if (t.notes !== undefined) {
      if (!Array.isArray(t.notes) || t.notes.some(n => typeof n !== 'string')) errors.push(`${where}: notes must be strings`);
      else if (opts.complete) errors.push(`${where}: unresolved notes (${t.notes.length})`);
    }

    if (!Array.isArray(t.skills) || t.skills.length === 0) { errors.push(`${where}: needs at least one skill`); continue; }
    for (const [j, s] of t.skills.entries()) {
      if (!isObject(s)) { errors.push(`${where}: skills[${j}] is not an object`); continue; }
      const sw = `skill ${typeof s.key === 'string' ? s.key : `${where}#${j}`}`;
      claim(s.key, sw);
      if (!nonEmpty(s.title)) errors.push(`${sw}: title is required`);
      if (s.gloss !== undefined && typeof s.gloss !== 'string') errors.push(`${sw}: gloss must be a string`);
      if (s.examNote !== undefined && typeof s.examNote !== 'string') errors.push(`${sw}: examNote must be a string`);
      if (typeof s.basic !== 'boolean') errors.push(`${sw}: basic must be true or false`);
      if (!Array.isArray(s.placements) || s.placements.length === 0) { errors.push(`${sw}: needs at least one placement`); continue; }
      const places = new Set<string>();
      for (const p of s.placements) {
        if (!isObject(p) || !Number.isInteger(p.grade) || (p.grade as number) < 1 || (p.grade as number) > 12) {
          errors.push(`${sw}: placement grade must be 1–12`); continue;
        }
        const grade = p.grade as number;
        if (grade >= 10 && !LEVELS.includes(p.level as number)) errors.push(`${sw}: grade ${grade} needs a level of 3, 4 or 5`);
        if (grade < 10 && p.level !== undefined) errors.push(`${sw}: grade ${grade} must not have a level`);
        const id = `${grade}/${p.level ?? ''}`;
        if (places.has(id)) errors.push(`${sw}: duplicate placement ${id}`);
        places.add(id);
      }
    }
  }

  if (opts.complete) for (const s of STRANDS) if (!usedStrands.has(s.key)) errors.push(`strand ${s.key}: has no topics`);

  const wellFormed = topics.filter((t): t is MasterTopic => isObject(t) && typeof t.key === 'string' && Array.isArray(t.needs));
  const cycle = findNeedsCycle(wellFormed);
  if (cycle) errors.push(`needs cycle: ${cycle.join(' → ')}`);
  return errors;
}
