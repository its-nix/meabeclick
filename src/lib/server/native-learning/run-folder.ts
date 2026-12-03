import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// Legacy accepted rules are plain strings. Scoped rules are already selected
// for the run, and scope is the track's skill name for both levels.
export type RunFolderRule = string | { level: 2 | 3; scope: string; text: string };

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

function skillHeader(name: string, description: string) {
  return `---\nname: ${name}\ndescription: ${description}\n---`;
}

/** Compile into a fresh, private Codex working directory. */
export async function compileRunFolder(dir: string, { rules = [], student }: {
  rules?: readonly RunFolderRule[];
  student?: string;
}): Promise<{ files: string[]; hash: string }> {
  const math: string[] = [];
  const scoped = new Map<string, Array<Exclude<RunFolderRule, string>>>();
  for (const rule of rules) {
    if (typeof rule === 'string') {
      math.push(rule);
      continue;
    }
    const { scope } = rule;
    if (scope === 'student' || scope.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scope)) {
      throw Error('native_run_folder_scope');
    }
    if (!scoped.has(scope)) scoped.set(scope, []);
    scoped.get(scope)!.push(rule);
  }

  const files = new Map<string, string>();
  function add(path: string, sections: string[], count: number) {
    const contents = sections.join('\n\n') + '\n';
    if (count > MAX_RULES || Buffer.byteLength(contents) > MAX_BYTES) {
      throw Error('native_feedback_policy_limit');
    }
    files.set(path, contents);
  }

  const agents = [GENERAL_GUIDANCE];
  if (math.length) agents.push('## Level 4 — Math', ...math.sort().map(rule => '- ' + rule));
  add('AGENTS.md', agents, math.length);
  for (const [scope, entries] of scoped) {
    const sections = [skillHeader(scope, `Use when teaching or reviewing material for the ${scope} track and its selected topics.`)];
    for (const level of [3, 2]) {
      const guidance = entries.filter(rule => rule.level === level).map(rule => rule.text).sort();
      if (guidance.length) sections.push(`# Level ${level}`, ...guidance.map(rule => '- ' + rule));
    }
    add(`.agents/skills/${scope}/SKILL.md`, sections, entries.length);
  }
  if (student?.trim()) {
    add('.agents/skills/student/SKILL.md', [
      skillHeader('student', 'Use when tailoring teaching or reviewing material for this learner.'),
      '# Level 1 — Student guidance',
      student,
    ], 1);
  }

  const paths = [...files.keys()].sort();
  const listing = paths.map(path => [path, files.get(path)!] as const);
  for (const [path, contents] of listing) {
    const target = join(dir, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, contents, { mode: 0o600 });
  }
  return { files: paths, hash: createHash('sha256').update(JSON.stringify(listing)).digest('hex') };
}
