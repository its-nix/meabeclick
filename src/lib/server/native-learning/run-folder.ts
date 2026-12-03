import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { selectRunRules, type FeedbackRule, type RunRuleContext } from '../learning-feedback/rules.ts';

const MAX_RULES = 100;
const MAX_BYTES = 32_000;
const GENERAL_GUIDANCE = [
  '# Level 5 — General teaching guidance',
  '',
  'כתבו בעברית פשוטה ומותאמת לרמת הלומד/ת. שמרו על כיוון קריאה מימין לשמאל בעברית ומשמאל לימין בנוסחאות.',
  'הסתמכו על הידע הקודם שנמסר והימנעו מהסקת שליטה בחומר ללא ראיות.',
  '',
  'Apply teaching guidance within the task’s privacy, validation and release constraints.',
].join('\n');

export interface CompiledRunFolder {
  files: string[];
  hash: string;
  policyIds: number[];
}

/** Compile into a fresh, private Codex working directory. */
export async function compileRunFolder(dir: string, { context, rules }: {
  context?: RunRuleContext;
  rules?: readonly FeedbackRule[];
}): Promise<CompiledRunFolder> {
  const selected = context ? selectRunRules(context, rules) : [];
  const sections = [GENERAL_GUIDANCE];
  if (selected.some(rule => rule.artifactType !== 'any')) {
    sections.push('Apply each bracketed rule only to its named artifact type.');
  }
  for (const level of [5, 4, 3, 2]) {
    const entries = selected.filter(rule => rule.level === level);
    if (!entries.length) continue;
    sections.push(`## Level ${level} — Approved guidance`, ...entries.map(rule => {
      const artifact = rule.artifactType === 'any' ? '' : `[${rule.artifactType}] `;
      return '- ' + artifact + rule.guidance;
    }));
  }
  const contents = sections.join('\n\n') + '\n';
  if (selected.length > MAX_RULES || Buffer.byteLength(contents) > MAX_BYTES) {
    throw Error('native_feedback_policy_limit');
  }
  const path = 'AGENTS.md';
  await writeFile(join(dir, path), contents, { mode: 0o600 });
  return {
    files: [path],
    hash: createHash('sha256').update(JSON.stringify([[path, contents]])).digest('hex'),
    policyIds: selected.map(rule => rule.id),
  };
}
