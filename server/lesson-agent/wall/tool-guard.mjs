// Which tools a lesson run may use. Codex asks before every tool call (requirements.toml).
//
// The sandbox walls off commands. This covers the tools that do not run in it: looking at a picture, and T3
// Code's own tools, which could read other students' threads. Whatever is not named here is refused.
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = '/home/lessons';
const T3 = /^mcp__t3[-_]code(?:[-_]direct)?__(\w+)$/;
const ANYWHERE = new Set(['Bash', 'write_stdin', 'apply_patch', 'update_plan', 'wait', 'curr_time', 'clock__curr_time']);

/** Why the call is refused, or null to let it run. folderOf: a thread's project folder, or null. */
export function refusal({ tool_name: name = '', tool_input: input, cwd }, { home, folderOf }) {
  const args = input ?? {};
  const student = typeof cwd === 'string' && cwd.startsWith(`${home}/students/`) && /^s[1-9]\d*$/.test(cwd.slice(home.length + 10));
  if (!student) return 'not a student folder';
  if (ANYWHERE.has(name)) return null;
  if (name === 'view_image') {
    // The one folder a run cannot write to, so the path cannot turn into a link after this check.
    try {
      if (args.path && realpathSync(resolve(cwd, String(args.path))).startsWith(join(cwd, 'files') + sep)) return null;
    } catch { /* missing: refused below */ }
    return 'only pictures in your files folder';
  }
  const t3 = T3.exec(name)?.[1];
  if (t3 === 'html_preview' || t3 === 'html_render') return args.path ? 'pass the page as html, not as a path' : null;
  if (t3 === 't3_thread_read') {
    return !args.environmentId && typeof args.threadId === 'string' && folderOf(args.threadId) === cwd ? null : 'only your own thread';
  }
  return `${name} is not available here`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DatabaseSync } = await import('node:sqlite');
  const folderOf = id => {
    const db = new DatabaseSync(`${HOME}/.t3/userdata/statev2.sqlite`, { readOnly: true });
    try {
      return db.prepare(`SELECT p.workspace_root AS folder FROM orchestration_v2_projection_threads t
        JOIN projection_projects p ON p.project_id = t.project_id WHERE t.thread_id = ?`).get(id)?.folder ?? null;
    } finally { db.close(); }
  };
  const why = refusal(JSON.parse(readFileSync(0, 'utf8')), { home: HOME, folderOf });
  if (why) { console.error(why); process.exitCode = 1; }
}
