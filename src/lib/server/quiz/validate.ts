import {BOOKING_GRADE_LEVELS, INTAKE_FIELDS} from '../booking-intake.ts';
import {templateById} from '../plans/templates.ts';
import {SATISFIED, STATUSES, type SkillStatus} from '../../plan-status.ts';
import {branches, matchingOutcomes} from './rules.ts';
import {UNSURE, type Signal, type QuizContent, type Tree} from './types.ts';

export const QUIZ_FILE = /^([a-z][a-z0-9-]*)\.v([1-9][0-9]*)\.json$/;
const MISCONCEPTION = /^misconception:[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;
const NOTE_DIRECTION_MARKS = /[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu;
const LINK = /\b[a-z][a-z\d+.-]*:\/\/|https?:|www\.|\.(?:com|org|net|il|io)\b|@/i;
const BARE_DOMAIN = /\b(?:[a-z\d-]+\.)+[a-z]{2,63}\b/gi;
const NAME_WITH_TITLE = /^(?:Mr|Mrs|Ms|Dr|Prof)\.[A-Z][a-z]+$/;
const HTML = /<\/?[a-z][^>]*>|<!--|<!doctype\b|&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i;
const HEBREW = /[א-ת]/u;

function requireRule(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}

function object(value: unknown, where: string): asserts value is Record<string, unknown> {
  requireRule(value && typeof value === 'object' && !Array.isArray(value), `${where} must be an object`);
}

function shape(value: unknown, where: string, required: string[], optional: string[] = []) {
  object(value, where);
  for (const key of required) requireRule(Object.hasOwn(value, key), `${where} missing key "${key}"`);
  for (const key of Object.keys(value)) requireRule(required.includes(key) || optional.includes(key), `${where} unknown key "${key}"`);
  return value;
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !/[\x00-\x1f\x7f]/.test(value);
}

function array(value: unknown, where: string): unknown[] {
  requireRule(Array.isArray(value), `${where} must be an array`);
  return value;
}

function unique(values: readonly unknown[], where: string) {
  requireRule(new Set(values).size === values.length, `${where} has a duplicate`);
}

export function quizNote(raw: unknown): string {
  requireRule(typeof raw === 'string', 'invalid-note');
  const note = raw.replace(NOTE_DIRECTION_MARKS, '');
  requireRule(note.length <= 500 && !LINK.test(note) && !HTML.test(note)
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(note), 'invalid-note');
  requireRule([...note.matchAll(BARE_DOMAIN)].every(([candidate]) => NAME_WITH_TITLE.test(candidate)), 'invalid-note');
  requireRule((note.match(/\p{L}/gu) ?? []).every(letter => /[\p{Script=Hebrew}\p{Script=Latin}]/u.test(letter)), 'invalid-note');
  return note.trim();
}

function text(value: unknown, kind: 'prompt' | 'option' | 'label', where: string) {
  const max = {prompt: 110, option: 50, label: 140}[kind];
  requireRule(typeof value === 'string' && value.length > 0 && value === value.trim() && value.length <= max
    && !/[\x00-\x1f\x7f]/.test(value), `${where} invalid ${kind} text`);
  requireRule(!LINK.test(value), `${where} contains a link or address`);
  requireRule(!HTML.test(value), `${where} contains HTML`);
  requireRule(!/[⇒⇐⇔→∴]|=>|לכן|נציב|נגזור|=[^=\u0590-\u05FF,.;?]*=/u.test(value)
    && (value.match(/=/g)?.length ?? 0) <= 3, `${where} looks like a worked solution`);
  requireRule(!/[A-Za-z]'\s+[א-ת]/u.test(value), `${where} has a Latin letter + ' + space + Hebrew`);
  requireRule(!/[א-ת][\s\u05BE]*[−\-–]\s*\d/u.test(value), `${where} has a negative number directly after Hebrew`);
  requireRule(kind === 'option' || HEBREW.test(value), `${where} needs Hebrew prose`);
  return value;
}

const normalizedChoice = (value: string) => value.replace(new RegExp(INVISIBLE.source, 'gu'), '')
  .replace(/\s+/gu, '').replace(/[−–]/gu, '-').toLowerCase();

function choices(raw: unknown, where: string, tree: boolean) {
  const options = array(raw, `${where} choices`);
  requireRule(options.length === 4, `${where} requires four choices`);
  const ids = [], labels = [], signals = [];
  for (const rawOption of options) {
    const option = shape(rawOption, `${where} option`, tree ? ['id', 'text', 'signal', 'next'] : ['id', 'text']);
    requireRule(id(option.id) && (tree || /^[a-z][a-z0-9-]*$/.test(option.id)), `${where} invalid choice id`);
    requireRule(option.id !== UNSURE.id, `${where} reserved unsure choice id`);
    const label = normalizedChoice(text(option.text, 'option', where));
    requireRule(label !== normalizedChoice(UNSURE.text), `${where} duplicates the unsure option`);
    ids.push(option.id);
    labels.push(label);
    if (tree) {
      requireRule(typeof option.signal === 'string' && (option.signal === 'correct' || MISCONCEPTION.test(option.signal)),
        `${where} invalid option signal`);
      signals.push(option.signal);
      requireRule(option.next === null || id(option.next), `${where} invalid next node`);
    }
  }
  unique(ids, `${where} choice ids`);
  unique(labels, `${where} option text`);
  if (tree) {
    requireRule(signals.filter(s => s === 'correct').length === 1, `${where} needs one correct choice`);
    requireRule(new Set(signals).size === 4, `${where} needs distinct misconception signals`);
  }
  return signals;
}

function validatePool(pool: Record<string, unknown>) {
  requireRule(shape(pool.unsure, 'pool unsure', ['text']).text === UNSURE.text, 'invalid shared unsure option');
  const questions = array(pool.questions, 'pool questions');
  requireRule(questions.length > 5, 'pool needs more than five questions');
  let free = 0;
  const ids = questions.map(raw => {
    const q = shape(raw, 'pool question', ['id', 'prompt', 'choices', 'intakeDependencies']);
    requireRule(id(q.id), 'invalid pool question id');
    text(q.prompt, 'prompt', q.id);
    choices(q.choices, q.id, false);
    const fields = array(q.intakeDependencies, `${q.id} intakeDependencies`);
    requireRule(fields.every(field => (INTAKE_FIELDS as readonly unknown[]).includes(field)), `${q.id} unknown intake field`);
    unique(fields, `${q.id} intake dependencies`);
    if (!fields.length) free++;
    return q.id;
  });
  unique(ids, 'pool question ids');
  requireRule(free >= 5, 'pool needs at least five questions with no intake dependencies');
}

function validateTree(tree: Record<string, unknown>) {
  const grades = array(tree.grades, 'tree grades');
  requireRule(grades.length && grades.every(g => typeof g === 'string' && BOOKING_GRADE_LEVELS.includes(g)), 'invalid booking grade');
  unique(grades, 'tree grades');
  const refs = array(tree.topicRefs, 'topicRefs');
  requireRule(refs.length, 'topicRefs needs curriculum templates');
  unique(refs, 'topicRefs');
  const catalogs = refs.map(ref => {
    const template = typeof ref === 'string' ? templateById(ref) : null;
    requireRule(template, `unknown curriculum template ${String(ref)}`);
    return new Set(template.topics.flatMap(t => t.branches.flatMap(b => b.skills.map(s => s.key))));
  });
  const resolves = (skill: unknown): skill is string =>
    typeof skill === 'string' && !skill.includes(':') && catalogs.every(keys => keys.has(skill));

  object(tree.nodes, 'tree nodes');
  requireRule(id(tree.start) && Object.hasOwn(tree.nodes, tree.start), 'start must reference a node');
  const signalsBySkill = new Map<string, Set<string>>();
  for (const [nodeId, raw] of Object.entries(tree.nodes)) {
    requireRule(id(nodeId), 'invalid node id');
    const node = shape(raw, nodeId, ['prompt', 'skillRef', 'options', 'unsure']);
    requireRule(resolves(node.skillRef), `${nodeId} needs a bare skill in every template`);
    text(node.prompt, 'prompt', nodeId);
    const signals = signalsBySkill.get(node.skillRef) ?? new Set(['asked', 'unsure']);
    for (const signal of choices(node.options, nodeId, true)) signals.add(signal);
    signalsBySkill.set(node.skillRef, signals);
    const {next} = shape(node.unsure, `${nodeId} unsure`, ['next']);
    requireRule(next === null || id(next), `${nodeId} invalid unsure next node`);
  }

  object(tree.entryNodes, 'entry nodes');
  requireRule(Object.keys(tree.entryNodes).length, 'declare at least one short entry node');
  for (const [entryId, raw] of Object.entries(tree.entryNodes)) {
    requireRule(Object.hasOwn(tree.nodes, entryId), `entry ${entryId} is missing a node`);
    const tags = array(shape(raw, entryId, ['select']).select, `${entryId} select`);
    requireRule(tags.length, `${entryId} needs status tags`);
    const tagSkills = tags.map(rawTag => {
      const {skillRef, statusIn} = shape(rawTag, `${entryId} tag`, ['skillRef', 'statusIn']);
      requireRule(typeof skillRef === 'string' && signalsBySkill.has(skillRef), `${entryId} tag needs a tree skill`);
      const statuses = array(statusIn, `${entryId} statusIn`);
      requireRule(statuses.length && statuses.every(s => STATUSES.includes(s as SkillStatus)), `${entryId} has an unknown or empty status`);
      unique(statuses, `${entryId} status tag`);
      return skillRef;
    });
    unique(tagSkills, `${entryId} tag skills`);
  }

  const outcomes = array(tree.outcomes, 'tree outcomes');
  requireRule(outcomes.length >= 8 && outcomes.length <= 15, 'tree needs 8–15 outcomes');
  const outcomeIds = outcomes.map(raw => {
    const outcome = shape(raw, 'outcome', ['id', 'label', 'level', 'when', 'lessonFocus']);
    requireRule(id(outcome.id), 'invalid outcome id');
    text(outcome.label, 'label', outcome.id);
    requireRule(['foundation', 'core', 'advanced'].includes(String(outcome.level)), `${outcome.id} invalid level`);
    const focus = array(outcome.lessonFocus, `${outcome.id} lessonFocus`);
    requireRule(focus.length && focus.every(resolves), `${outcome.id} lessonFocus needs a bare skill in every template`);
    const predicates = array(outcome.when, `${outcome.id} when`);
    requireRule(predicates.length, `${outcome.id} needs a nonempty conjunction`);
    for (const rawPredicate of predicates) {
      const {skillRef, signal, min, max} = shape(rawPredicate, outcome.id, ['skillRef', 'signal'], ['min', 'max']);
      requireRule(typeof skillRef === 'string' && typeof signal === 'string' && signalsBySkill.get(skillRef)?.has(signal),
        `${outcome.id} invalid predicate skill or signal`);
      const bound = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
      requireRule((min !== undefined || max !== undefined) && (min === undefined || bound(min))
        && (max === undefined || bound(max)) && (min === undefined || max === undefined || min <= max),
        `${outcome.id} invalid predicate bound`);
    }
    return outcome.id;
  });
  unique(outcomeIds, 'outcome ids');
  validatePaths(tree as unknown as Tree);
}

function validatePaths(tree: Tree) {
  const reachedNodes = new Set<string>(), reachedOutcomes = new Set<string>();
  const entries = Object.entries(tree.entryNodes);
  const tags = [...new Set(entries.flatMap(([, entry]) => entry.select.map(t => t.skillRef)))];
  const rectangles = entries.map(([, entry]) => tags.map(skill => entry.select.find(t => t.skillRef === skill)?.statusIn ?? STATUSES));
  let covered = 0n;
  for (const [i, statuses] of rectangles.entries()) {
    const overlaps = rectangles.slice(0, i).some(other => statuses.every((group, j) => group.some(s => other[j].includes(s))));
    requireRule(!overlaps, 'entry selection overlaps');
    covered += statuses.reduce((n, group) => n * BigInt(group.length), 1n);
  }
  requireRule(covered === BigInt(STATUSES.length) ** BigInt(tags.length), 'entry selection does not cover every status');

  const walk = (root: string, length: 3 | 5, confirmed: Set<string>) => {
    const path: Array<{node: string; skillRef: string; signal: Signal}> = [];
    function visit(nodeId: string) {
      requireRule(Object.hasOwn(tree.nodes, nodeId), `${root} reaches missing node ${nodeId}`);
      requireRule(!path.some(s => s.node === nodeId), `cycle through ${nodeId}`);
      const node = tree.nodes[nodeId];
      requireRule(!confirmed.has(node.skillRef), `entry ${root} requires ${node.skillRef} confirmed but asks it`);
      if (length === 5) reachedNodes.add(nodeId);
      for (const branch of branches(node)) {
        path.push({node: nodeId, skillRef: node.skillRef, signal: branch.signal});
        requireRule((branch.next === null) === (path.length === length), `${root} must ask exactly ${length} questions at ${nodeId}/${branch.id}`);
        if (branch.next !== null) visit(branch.next);
        else {
          const hits = matchingOutcomes(tree, path);
          requireRule(hits.length === 1, `${root} path ${path.map(s => `${s.node}:${s.signal}`).join(' ')} matches ${hits.length} outcomes`);
          reachedOutcomes.add(hits[0].id);
        }
        path.pop();
      }
    }
    visit(root);
  };
  walk(tree.start, 5, new Set());
  for (const node of Object.keys(tree.nodes)) requireRule(reachedNodes.has(node), `unreachable node ${node}`);
  requireRule(reachedNodes.size >= 15 && reachedNodes.size <= 30, 'tree needs 15–30 nodes');
  for (const [entry, {select}] of entries) {
    const confirmed = new Set(select.filter(tag => tag.statusIn.every(s => SATISFIED.includes(s))).map(t => t.skillRef));
    walk(entry, 3, confirmed);
  }
  for (const outcome of tree.outcomes) requireRule(reachedOutcomes.has(outcome.id), `outcome ${outcome.id} is never reached`);
}

export function validateQuizContent(raw: unknown, filename: string): QuizContent {
  const file = QUIZ_FILE.exec(filename);
  requireRule(file, 'invalid quiz file name');
  const generic = file[1] === 'generic';
  const data = shape(raw, filename, generic ? ['id', 'version', 'unsure', 'questions'] :
    ['id', 'version', 'grades', 'topicRefs', 'start', 'nodes', 'entryNodes', 'outcomes']);
  function checkInvisible(value: unknown) {
    if (typeof value === 'string') requireRule(!INVISIBLE.test(value), 'invisible direction or format character');
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        checkInvisible(key);
        checkInvisible(child);
      }
    }
  }
  checkInvisible(data);
  requireRule(data.id === file[1], 'id must match the quiz file name');
  requireRule(Number.isSafeInteger(data.version) && data.version === Number(file[2]), 'version must match the quiz file name');
  if (generic) validatePool(data);
  else validateTree(data);
  return data as unknown as QuizContent;
}
