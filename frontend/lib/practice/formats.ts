/**
 * The library's version files (spec "Drive → File formats"): homework.vN.json and game.vN.json, field for field.
 * Pure. Every check returns a list of problems in English, because the list goes back to the model on a retry.
 */
import type { Level, MasterTree } from '../tree/master.ts';
import { mathText } from '../math-text.ts';
import { visualGamesProblems, type DeckTask } from './deck.ts';

export type Difficulty = 1 | 2 | 3;
export type GameKind = 'quiz' | 'region' | 'axis';
export interface LibraryTags { topics: string[]; skills: string[]; grade: number; levels: Level[]; difficulty: Difficulty }
export interface HomeworkQuestion { id: string; prompt: string; figure?: string; skills: string[] }
export interface HomeworkFile {
  format: 'meabeclick.homework'; formatVersion: 1; id: string; version: number; language: 'he';
  masterTreeVersion: number; tags: LibraryTags; title: string; questions: HomeworkQuestion[];
}
export interface GameContent { title: string; intro: string; rounds: DeckTask[] }
export interface GameFile {
  format: 'meabeclick.game'; formatVersion: 1; id: string; version: number; language: 'he';
  masterTreeVersion: number; tags: LibraryTags & { kind: GameKind }; kind: GameKind; content: GameContent;
}
/** Flashcards are a game to the library (same ids, folders and copies) with cards instead of rounds, about a whole lesson. */
export interface Flashcard { id: string; front: string; back: string }
export interface CardsFile extends Omit<GameFile, 'tags' | 'kind' | 'content'> {
  tags: LibraryTags & { kind: 'cards' }; kind: 'cards'; content: { title: string; cards: Flashcard[] };
}
export type LibraryFile = HomeworkFile | GameFile | CardsFile;

export const HOMEWORK_LIMITS = Object.freeze({ minQuestions: 1, maxQuestions: 8, promptMax: 1500, titleMax: 120 } as const);
export const CARDS_LIMITS = Object.freeze({ min: 8, max: 12, frontMax: 200, backMax: 300, titleMax: 120 } as const);
/** Every game round's objectiveId. */
export const GAME_OBJECTIVE = 'skill';

const SINGLE_DOLLAR = /(?<!\$)\$(?!\$)/;
/** An empty formula, or a control character the model wrote where a formula should be: on the page both are a hole. */
const LOST_FORMULA = /\\\(\s*\\\)|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** 'empty' after trimming, 'long' over max characters, 'math' for a single $, a lost formula or one the renderer refuses. */
export function mathTextProblem(text: string, max: number): 'empty' | 'long' | 'math' | null {
  if (typeof text !== 'string' || !text.trim()) return 'empty';
  if (text.length > max) return 'long';
  if (SINGLE_DOLLAR.test(text) || LOST_FORMULA.test(text)) return 'math';
  let failed = false;
  const html = mathText(text, () => { failed = true; });
  return failed || html.includes('data-math-error') ? 'math' : null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const posInt = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

function extraKeys(v: Record<string, unknown>, allowed: readonly string[], path: string, out: string[]): void {
  for (const k of Object.keys(v)) if (!allowed.includes(k)) out.push(`${path}: unexpected key "${k}"`);
}

function masterIndex(master: MasterTree) {
  const skillTopic = new Map<string, string>();
  const topics = new Set<string>();
  for (const t of master.topics) {
    topics.add(t.key);
    for (const s of t.skills) skillTopic.set(s.key, t.key);
  }
  return { skillTopic, topics };
}

const TAG_KEYS = ['topics', 'skills', 'grade', 'levels', 'difficulty'] as const;

function tagProblems(tags: unknown, master: MasterTree, extra: readonly string[], out: string[]): string[] {
  if (!isObject(tags)) { out.push('tags: expected an object'); return []; }
  extraKeys(tags, [...TAG_KEYS, ...extra], 'tags', out);
  const { skillTopic, topics } = masterIndex(master);
  const skills = strings(tags.skills) ? tags.skills : [];
  if (!strings(tags.skills) || skills.length === 0) out.push('tags.skills: expected a non-empty list of skill keys');
  for (const s of skills) if (!skillTopic.has(s)) out.push(`tags.skills: "${s}" is not a skill of the tree`);
  if (!strings(tags.topics)) out.push('tags.topics: expected a list of topic keys');
  else {
    for (const t of tags.topics) {
      if (!topics.has(t)) out.push(`tags.topics: "${t}" is not a topic of the tree`);
      else if (!skills.some(s => skillTopic.get(s) === t)) out.push(`tags.topics: "${t}" has no skill in tags.skills`);
    }
  }
  const grade = tags.grade;
  if (!Number.isInteger(grade) || (grade as number) < 1 || (grade as number) > 12) out.push('tags.grade: expected 1 to 12');
  if (!Array.isArray(tags.levels) || tags.levels.some(l => l !== 3 && l !== 4 && l !== 5) || new Set(tags.levels).size !== tags.levels.length) {
    out.push('tags.levels: expected a subset of 3, 4 and 5');
  } else if (Number.isInteger(grade) && (grade as number) < 10 && tags.levels.length > 0) out.push('tags.levels: must be empty below grade 10');
  if (tags.difficulty !== 1 && tags.difficulty !== 2 && tags.difficulty !== 3) out.push('tags.difficulty: expected 1, 2 or 3');
  return skills;
}

function envelopeProblems(raw: Record<string, unknown>, format: string, idPattern: RegExp, out: string[]): void {
  if (raw.format !== format) out.push(`format: expected "${format}"`);
  if (raw.formatVersion !== 1) out.push('formatVersion: expected 1');
  if (typeof raw.id !== 'string' || !idPattern.test(raw.id)) out.push('id: not a library id');
  if (!posInt(raw.version)) out.push('version: expected a positive integer');
  if (raw.language !== 'he') out.push('language: expected "he"');
  if (!posInt(raw.masterTreeVersion)) out.push('masterTreeVersion: expected a positive integer');
}

const TEXT_PROBLEM = { empty: 'is empty', long: 'is too long', math: 'has a formula that does not render (a control character, or Hebrew inside it); use \\( … \\) and never a single $' };

const HOMEWORK_KEYS = ['format', 'formatVersion', 'id', 'version', 'language', 'masterTreeVersion', 'tags', 'title', 'questions'] as const;
const QUESTION_ID = /^q[1-9]\d?$/;
const FIGURE = /^figures\/q[1-9]\d?\.png$/;

export function homeworkProblems(raw: unknown, master: MasterTree): string[] {
  const out: string[] = [];
  if (!isObject(raw)) return ['the file is not an object'];
  extraKeys(raw, HOMEWORK_KEYS, 'file', out);
  envelopeProblems(raw, 'meabeclick.homework', /^hw-\d{6}$/, out);
  const tagSkills = new Set(tagProblems(raw.tags, master, [], out));
  const title = mathTextProblem(raw.title as string, HOMEWORK_LIMITS.titleMax);
  if (title) out.push(`title ${TEXT_PROBLEM[title]}`);
  const { skillTopic } = masterIndex(master);
  const questions = raw.questions;
  if (!Array.isArray(questions) || questions.length < HOMEWORK_LIMITS.minQuestions || questions.length > HOMEWORK_LIMITS.maxQuestions) {
    out.push(`questions: expected ${HOMEWORK_LIMITS.minQuestions} to ${HOMEWORK_LIMITS.maxQuestions} questions`);
  }
  const seen = new Set<string>();
  for (const [i, q] of (Array.isArray(questions) ? questions : []).entries()) {
    const at = `question ${i + 1}`;
    if (!isObject(q)) { out.push(`${at}: expected an object`); continue; }
    extraKeys(q, ['id', 'prompt', 'figure', 'skills'], at, out);
    if (typeof q.id !== 'string' || !QUESTION_ID.test(q.id)) out.push(`${at}: id must be q1, q2, …`);
    else if (seen.has(q.id)) out.push(`${at}: id ${q.id} is used twice`);
    else seen.add(q.id);
    const p = mathTextProblem(q.prompt as string, HOMEWORK_LIMITS.promptMax);
    if (p) out.push(`${at}: prompt ${TEXT_PROBLEM[p]}`);
    if (!strings(q.skills) || q.skills.length === 0) out.push(`${at}: expected at least one skill`);
    else {
      for (const s of q.skills) {
        if (!skillTopic.has(s)) out.push(`${at}: "${s}" is not a skill of the tree`);
        else if (!tagSkills.has(s)) out.push(`${at}: skill "${s}" is missing from tags.skills`);
      }
    }
    if ('figure' in q && (typeof q.figure !== 'string' || !FIGURE.test(q.figure))) out.push(`${at}: figure must be figures/q<n>.png`);
  }
  return out;
}

const GAME_KEYS = ['format', 'formatVersion', 'id', 'version', 'language', 'masterTreeVersion', 'tags', 'kind', 'content'] as const;
const ROUND_KEYS = ['id', 'title', 'prompt', 'givens', 'objectiveId', 'support', 'grading', 'model', 'check', 'hints', 'solution', 'success', 'retry', 'difficulty'];

function cardsContentProblems(content: unknown): string[] {
  const out: string[] = [];
  if (!isObject(content) || !Array.isArray(content.cards)) return ['content: expected a title and cards'];
  extraKeys(content, ['title', 'cards'], 'content', out);
  const title = mathTextProblem(content.title as string, CARDS_LIMITS.titleMax);
  if (title) out.push(`title ${TEXT_PROBLEM[title]}`);
  const { min, max } = CARDS_LIMITS, cards = content.cards as unknown[];
  if (cards.length < min || cards.length > max) out.push(`cards: expected ${min} to ${max} cards`);
  const fronts = new Set<string>();
  for (const [i, c] of cards.entries()) {
    const at = `card ${i + 1}`;
    if (!isObject(c)) { out.push(`${at}: expected an object`); continue; }
    extraKeys(c, ['id', 'front', 'back'], at, out);
    if (c.id !== `c${i + 1}`) out.push(`${at}: id must be c${i + 1}`);
    const front = mathTextProblem(c.front as string, CARDS_LIMITS.frontMax), back = mathTextProblem(c.back as string, CARDS_LIMITS.backMax);
    if (front) out.push(`${at}: front ${TEXT_PROBLEM[front]}`);
    if (back) out.push(`${at}: back ${TEXT_PROBLEM[back]}`);
    const key = String(c.front).replace(/\s+/g, ' ').trim();
    if (fronts.has(key)) out.push(`${at}: the same front is used twice`);
    fronts.add(key);
  }
  return out;
}

export function gameProblems(raw: unknown, master: MasterTree): string[] {
  const out: string[] = [];
  if (!isObject(raw)) return ['the file is not an object'];
  extraKeys(raw, GAME_KEYS, 'file', out);
  envelopeProblems(raw, 'meabeclick.game', /^game-\d{6}$/, out);
  const skills = tagProblems(raw.tags, master, ['kind'], out);
  if (raw.kind === 'cards') {
    if ((raw.tags as { kind?: unknown } | undefined)?.kind !== 'cards') out.push('tags.kind: must equal kind');
    return [...out, ...cardsContentProblems(raw.content)];
  }
  if (skills.length !== 1) out.push('tags.skills: a game practises exactly one skill');
  const kind = raw.kind;
  if (kind !== 'quiz' && kind !== 'region' && kind !== 'axis') out.push('kind: expected quiz, region or axis');
  if (isObject(raw.tags) && raw.tags.kind !== kind) out.push('tags.kind: must equal kind');
  const content = raw.content;
  if (!isObject(content)) { out.push('content: expected an object'); return out; }
  extraKeys(content, ['title', 'intro', 'rounds'], 'content', out);
  const game = visualGamesProblems([{ id: 'game', kind, ...content }], [{ id: GAME_OBJECTIVE }]);
  out.push(...game);
  for (const [i, r] of (Array.isArray(content.rounds) ? content.rounds : []).entries()) {
    if (!isObject(r)) continue;
    extraKeys(r, ROUND_KEYS, `round ${i + 1}`, out);
    if (isObject(r.check)) extraKeys(r.check, ['kind', 'answer', 'options'], `round ${i + 1} check`, out);
    if (r.objectiveId !== GAME_OBJECTIVE) out.push(`round ${i + 1}: objectiveId must be "${GAME_OBJECTIVE}"`);
  }
  return out;
}

/** What this plan's player can show: a quiz whose rounds are all checked choices or numbers, with no model. */
const exactNumber = (x: number) => Number.isFinite(x) && Math.abs(x * 1e4 - Math.round(x * 1e4)) < 1e-6;

export function playableProblems(file: GameFile): string[] {
  const out: string[] = [];
  if (file.kind !== 'quiz') out.push(`kind ${file.kind} cannot be played here`);
  for (const [i, r] of (file.content?.rounds ?? []).entries()) {
    if (r.grading !== 'checked') out.push(`round ${i + 1}: must be graded by the computer`);
    if (r.model !== null) out.push(`round ${i + 1}: must have no model`);
    if (!r.check || (r.check.kind !== 'choice' && r.check.kind !== 'number')) out.push(`round ${i + 1}: check must be a choice or a number`);
    // A stored float cannot hold 2/3; a student typing "2/3" would be marked wrong. Such answers must be choices.
    else if (r.check.kind === 'number' && ![r.check.answer].flat().every(exactNumber)) out.push(`round ${i + 1}: a number answer must be a whole number or have at most 4 decimal places; make it a choice round`);
  }
  return out;
}

/** JSON.stringify(file, null, 2) + '\n', as UTF-8. The bytes are what the fingerprint covers. */
export function serializeLibraryFile(file: LibraryFile): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(file, null, 2) + '\n');
}
