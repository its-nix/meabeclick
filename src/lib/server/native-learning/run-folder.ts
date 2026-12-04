import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { selectRunRules, type FeedbackRule, type RunRuleContext } from '../learning-feedback/rules.ts';

const AGENTS_FILE = 'AGENTS.md';
const MAX_RULES_PER_LEVEL = 100;
const MAX_BYTES = 32_000;
const GENERAL_GUIDANCE = [
  '# Level 5 — General teaching guidance',
  '',
  'כתבו תמיד בעברית פשוטה, בגובה העיניים, ובהתאם לרמת הלומד/ת. שמרו על כיוון קריאה מימין לשמאל בעברית ומשמאל לימין בנוסחאות.',
  'הסתמכו על הידע הקודם שנמסר והימנעו מהסקת שליטה בחומר ללא ראיות.',
  '',
  'Apply teaching guidance within the task’s privacy, validation and release constraints.',
].join('\n');

export interface CompiledRunFolder {
  files: string[];
  hash: string;
  policyIds: number[];
}

export function compileTeachingGuidance(selected: readonly FeedbackRule[]): string {
  const sections = [GENERAL_GUIDANCE];
  if (selected.some(rule => rule.artifactType !== 'any')) {
    sections.push('Apply each bracketed rule only to its named artifact type.');
  }
  for (const level of [5, 4, 3, 2]) {
    const entries = selected.filter(rule => rule.level === level);
    if (!entries.length) continue;
    if (entries.length > MAX_RULES_PER_LEVEL) throw Error('native_feedback_policy_limit');
    sections.push(`## Level ${level} — Approved guidance`, ...entries.map(rule => {
      const artifact = rule.artifactType === 'any' ? '' : `[${rule.artifactType}] `;
      return '- ' + artifact + rule.guidance;
    }));
  }
  const contents = sections.join('\n\n') + '\n';
  if (Buffer.byteLength(contents) > MAX_BYTES) {
    throw Error('native_feedback_policy_limit');
  }
  return contents;
}

function folderHash(contents: string): string {
  return createHash('sha256').update(JSON.stringify([[AGENTS_FILE, contents]])).digest('hex');
}

export function teachingGuidanceHash(context: RunRuleContext, rules: readonly FeedbackRule[]): string {
  return folderHash(compileTeachingGuidance(selectRunRules(context, rules)));
}

/** Compile into the private Codex working directory. */
export async function compileRunFolder(dir: string, { context, rules }: {
  context?: RunRuleContext;
  rules?: readonly FeedbackRule[];
}): Promise<CompiledRunFolder> {
  const selected = context ? selectRunRules(context, rules) : [];
  const contents = compileTeachingGuidance(selected);
  await writeFile(join(dir, AGENTS_FILE), contents, { mode: 0o600, flag: 'wx' });
  return {
    files: [AGENTS_FILE],
    hash: folderHash(contents),
    policyIds: selected.filter(rule => rule.id > 0).map(rule => rule.id),
  };
}
