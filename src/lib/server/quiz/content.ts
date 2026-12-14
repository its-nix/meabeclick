import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import type {QuizContent} from './types.ts';
import {QUIZ_FILE, validateQuizContent} from './validate.ts';

const QUIZ_DIRECTORY = 'src/lib/server/quiz-trees';
const MAX_CACHED_QUIZZES = 32;
type LoadedQuiz = Readonly<{content: QuizContent; hash: string}>;
const fileCache = new Map<string, {mtimeNs: bigint; size: bigint; quiz: LoadedQuiz}>();

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export function quizContentFiles(): string[] {
  try {
    return readdirSync(QUIZ_DIRECTORY).filter(name => name.endsWith('.json')).sort().map(name => join(QUIZ_DIRECTORY, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function freezeContent(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const child of Object.values(value)) freezeContent(child);
  Object.freeze(value);
}

export function loadQuizFile(path: string): LoadedQuiz {
  const key = resolve(path);
  try {
    const {mtimeNs, size} = statSync(key, {bigint:true});
    const cached = fileCache.get(key);
    if (cached?.mtimeNs === mtimeNs && cached.size === size) return cached.quiz;
    fileCache.delete(key);
    const content = validateQuizContent(JSON.parse(readFileSync(key, 'utf8')), basename(key));
    freezeContent(content);
    const quiz = Object.freeze({content, hash: sha256(canonicalJson(content))});
    if (fileCache.size >= MAX_CACHED_QUIZZES) fileCache.delete(fileCache.keys().next().value!);
    fileCache.set(key, {mtimeNs, size, quiz});
    return quiz;
  } catch (error) {
    fileCache.delete(key);
    throw error;
  }
}

export function loadQuizVersion(id: string, version: number) {
  return inspectQuizVersion(id, version).file;
}

export function inspectQuizVersion(id: string, version: number) {
  const filename = `${id}.v${version}.json`;
  if (!QUIZ_FILE.test(filename) || !Number.isSafeInteger(version)) {
    return {file: null, validationError: 'שם קובץ הגרסה לא תקין.'};
  }
  try {
    return {file: loadQuizFile(join(QUIZ_DIRECTORY, filename)), validationError: null};
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {file: null, validationError: code === 'ENOENT' ? 'קובץ הגרסה חסר.'
      : code ? 'לא הצלחנו לקרוא את קובץ הגרסה.'
      : error instanceof SyntaxError ? 'הקובץ אינו בפורמט JSON תקין.'
      : error instanceof Error ? error.message : 'קובץ הגרסה לא עבר בדיקה.'};
  }
}
