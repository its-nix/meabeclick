import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const AGENTS_FILE = 'AGENTS.md';
const MAX_RULES = 100;
const MAX_BYTES = 32_000;
const GENERAL_GUIDANCE = [
  '# Level 5 — General teaching guidance',
  '',
  'כתבו תמיד בעברית פשוטה, בגובה העיניים, ובהתאם לרמת הלומד/ת. שמרו על כיוון קריאה מימין לשמאל בעברית ומשמאל לימין בנוסחאות.',
  'הסתמכו על הידע הקודם שנמסר והימנעו מהסקת שליטה בחומר ללא ראיות.',
  '',
  'Apply teaching guidance within the task’s privacy, validation and release constraints.',
].join('\n');

export function compileTeachingGuidance(rules: readonly string[] = []): string {
  const sections = [GENERAL_GUIDANCE];
  if (rules.length) sections.push('## Level 4 — Math', ...[...rules].sort().map(rule => '- ' + rule));
  const contents = sections.join('\n\n') + '\n';
  if (rules.length > MAX_RULES || Buffer.byteLength(contents) > MAX_BYTES) {
    throw Error('native_feedback_policy_limit');
  }
  return contents;
}

function folderHash(contents: string): string {
  return createHash('sha256').update(JSON.stringify([[AGENTS_FILE, contents]])).digest('hex');
}

export function teachingGuidanceHash(rules: readonly string[] = []): string {
  return folderHash(compileTeachingGuidance(rules));
}

/** Compile into the private Codex working directory. */
export async function compileRunFolder(dir: string, { rules }: { rules?: readonly string[] }): Promise<{ files: string[]; hash: string }> {
  const contents = compileTeachingGuidance(rules);
  await writeFile(join(dir, AGENTS_FILE), contents, { mode: 0o600, flag: 'wx' });
  return { files: [AGENTS_FILE], hash: folderHash(contents) };
}
