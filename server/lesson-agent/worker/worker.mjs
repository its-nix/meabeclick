// Connects the site to the lesson agent. Runs on the server as the user `lessons` (lesson-worker.service).
//
// Every 20 seconds it asks the site, over the server's own loopback, for the next event. For each one it makes
// sure the student has a folder and a T3 Code project, downloads the lesson's files, and sends the event to the
// student's thread. Each event starts a fresh session there. The run ends by writing `.event-done` in its folder;
// the worker then commits the folder and tells the site. At night it sends the site one backup of all the folders.
//
// The agent itself has no network, no logins and no other student's folder (see ../wall). Everything that needs
// one of those happens here. The agent decides what is in its folder, so nothing here opens or runs that content
// directly: `inside` does it in a sandbox that holds that one folder. The Git history is kept in private/git, out
// of the agent's reach. Logs carry ids only, never names or lesson text.
import { execFile } from 'node:child_process';
import { constants, chmodSync, existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
// A run that stopped shows in the thread list; six hours is for anything the list does not show.
const GIVE_UP_MS = 6 * 3_600_000, DONE_MAX = 4096;
export const DONE_FILE = '.event-done';
const STOPPED = new Set(['completed', 'interrupted', 'failed', 'cancelled', 'rolled_back']);
const LOCKED = ['files', '.git', '.codex', '.agents'];

/** Saves a folder: `commit <folder> <history> <message>`. A repository inside the folder could name programs for Git
 * to run, so those go first. The folder's own .git is only an empty placeholder that keeps the agent from making one. */
export const COMMIT = `set -eu
g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c user.name='Lesson agent' -c user.email=lessons@localhost --git-dir="$2" --work-tree="$1" "\${@:4}"; }
[ -e "$2/HEAD" ] || git init -q --bare "$2"
rm -f "$2/index.lock"
find "$1" -mindepth 2 -name .git -prune -exec rm -rf {} +
cd "$1"
g "$@" add -A --ignore-errors || true
g "$@" diff --cached --quiet || g "$@" commit -q -m "$3"`;

/** A file name that is safe in a folder and in a prompt: no slashes, dots first, or control characters. */
export function safeName(name) {
  const clean = String(name).normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^[. ]+/, '').slice(-80);
  return clean || 'file';
}

/** What the agent wrote when it finished this event; null while it has not. The file is the agent's: trust nothing in it. */
export function readDone(folder, eventId) {
  const path = join(folder, DONE_FILE);
  let fd;
  try {
    if (lstatSync(path).size > DONE_MAX) return null;
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const d = JSON.parse(readFileSync(fd, 'utf8'));
    if (d?.eventId !== eventId) return null;
    const line = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');
    return { status: d.status === 'done' ? 'done' : 'failed', summary: line(d.summary) || eventId, reason: line(d.reason) || null };
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

export function createWorker({ home, site, key, now, log, commands }) {
  const priv = join(home, 'private'), queue = join(priv, 'queue');
  for (const d of [priv, queue]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }

  const readJson = (path, fallback) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; } };
  const writeJson = (path, value) => { writeFileSync(`${path}.new`, JSON.stringify(value), { mode: 0o600 }); renameSync(`${path}.new`, path); };
  const threads = {
    path: join(priv, 'threads.json'),
    get(sid) { return readJson(this.path, {})[sid] ?? null; },
    set(sid, id) { writeJson(this.path, { ...readJson(this.path, {}), [sid]: id }); },
  };

  const call = (path, init = {}) => fetch(`${site}/agent/${path}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), ...init, headers: { 'x-agent-key': key, ...init.headers },
  });

  /** Tells the site; only then forgets the event, so a site that is down hears it later. */
  async function end(file, eventId, status, reason) {
    const r = await call('ended', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ eventId, status, reason }) });
    if (!r.ok && r.status !== 404) throw new Error(`ended: site answered ${r.status}`);
    rmSync(file, { force: true });
    log(`${eventId}: ${status}${reason ? ` (${reason})` : ''}`);
  }

  /** The student's folder and T3 Code project. Safe to repeat. The wall locks the LOCKED folders, if they exist. */
  async function prepare(student, sid, folder) {
    for (const d of LOCKED) mkdirSync(join(folder, d), { recursive: true, mode: 0o700 });
    if (!existsSync(join(folder, 't3.json'))) writeFileSync(join(folder, 't3.json'), '{}\n'); // T3 Code offers to run what this file names
    await commands.addProject(folder, `${student.name} (${sid})`);
  }

  /**
   * Sends one event to the student's thread; the first one makes the thread. Returns the run's id. What the thread
   * last did is kept before sending, so after a crash or a lost answer a run that did start is found, not repeated.
   */
  async function send(item, sid, folder, event) {
    const list = await commands.threads(folder);
    const known = list.find(x => x.threadId === threads.get(sid)); // none for a new student, or when it was deleted by hand
    const last = known ?? list[0], lastRun = last?.latestRunId ?? null;
    if (item.before !== undefined && lastRun !== item.before) {
      threads.set(sid, last.threadId);
      return lastRun;
    }
    writeJson(item.file, { ...item, before: lastRun, file: undefined });
    item.before = lastRun;
    // `<` is escaped, so no text from a family can close the tag.
    const message = `A site event for this student. Follow "Every event" in your instructions.\n\n<site-event>\n${JSON.stringify(event).replaceAll('<', '\\u003c')}\n</site-event>`;
    const sent = known ? await commands.sendFresh(known.threadId, message) : await commands.startThread(folder, event.student.name, message);
    if (!known) threads.set(sid, sent.threadId);
    return sent.runId;
  }

  /** The event as the agent gets it: files are on disk, under names that are safe, and PDFs also as pictures. */
  async function withFiles(event, folder) {
    const files = [];
    for (const f of event.files ?? []) {
      const name = `f${Number(f.id)}-${safeName(f.name)}`;
      const r = await call(`files/${Number(f.id)}?event=${encodeURIComponent(event.eventId)}`, { method: 'GET' });
      if (!r.ok) { files.push({ name: safeName(f.name), missing: true }); continue; }
      const pages = await commands.put(folder, name, Buffer.from(await r.arrayBuffer()));
      files.push({ kind: f.kind, path: `files/${name}`, ...(pages.length ? { pages: pages.map(p => `files/${p}`) } : {}) });
    }
    return { ...event, files };
  }

  async function step(item) {
    const { event, file } = item;
    const sid = `s${Number(event.student.id)}`;
    if (!/^s[1-9]\d*$/.test(sid)) return end(file, event.eventId, 'failed', 'bad student id');
    const folder = join(home, 'students', sid);
    if (item.postedAt) {
      // Asked before the file is read, so a run that ends in between still counts as done.
      const thread = item.done ? undefined : (await commands.threads(folder)).find(x => x.threadId === threads.get(sid)) ?? null;
      const done = item.done ?? readDone(folder, event.eventId);
      if (done) {
        // Kept first: the site may be down, and the file must not be in the commit.
        if (!item.done) writeJson(file, { ...item, done, file: undefined });
        rmSync(join(folder, DONE_FILE), { force: true });
        await commands.commit(sid, folder, done.summary).catch(e => log(`${sid}: not saved (${e.message})`)); // the next save takes it along
        return end(file, event.eventId, done.status, done.reason);
      }
      if (thread === null) return end(file, event.eventId, 'failed', 'the thread was deleted');
      // The tutor may chat in the same thread: only this event's own run counts.
      if (thread.latestRunId === item.run && STOPPED.has(thread.status)) return end(file, event.eventId, 'failed', `the run stopped (${thread.status})`);
      if (now() - new Date(item.postedAt) > GIVE_UP_MS) return end(file, event.eventId, 'failed', 'no answer from the agent');
      return undefined;
    }
    await prepare(event.student, sid, folder);
    if (!(await commands.wallHolds(folder))) return end(file, event.eventId, 'failed', 'the wall between students is open');
    if (item.before === undefined) rmSync(join(folder, DONE_FILE), { force: true, recursive: true });
    item.run = await send(item, sid, folder, await withFiles(event, folder));
    item.postedAt = now().toISOString();
    writeJson(file, { ...item, file: undefined });
    log(`${event.eventId}: started`);
    return undefined;
  }

  async function tick() {
    const attempt = async (what, fn) => { try { return await fn(); } catch (e) { log(`${what}: ${e.message}`); return undefined; } };
    await attempt('next', async () => {
      const r = await call('next');
      if (r.status === 204) return;
      if (!r.ok) throw new Error(`site answered ${r.status}`);
      const event = await r.json();
      writeJson(join(queue, `${String(event.eventId).replace(/[^\w-]/g, '_')}.json`), { event });
    });
    const items = readdirSync(queue).filter(n => n.endsWith('.json')).sort()
      .map(name => ({ ...readJson(join(queue, name), null), file: join(queue, name) })).filter(i => i.event);
    // One event at a time per student: two runs would write in the same folder.
    const busy = new Set(items.filter(i => i.postedAt).map(i => i.event.student.id));
    for (const item of items) {
      const { id } = item.event.student;
      if (!item.postedAt && busy.has(id)) continue;
      busy.add(id);
      await attempt(item.event.eventId, () => step(item));
    }
  }

  /** Once a day after 03:00: everything committed, one Git bundle per student, one tar to the site. */
  async function backup() {
    const today = now().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' });
    const hour = Number(now().toLocaleString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }));
    const stamp = join(priv, 'last-backup');
    if (hour < 3 || (existsSync(stamp) && readFileSync(stamp, 'utf8') === today)) return false;
    const students = join(home, 'students'), dir = join(priv, 'backup');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { mode: 0o700 });
    const sids = readdirSync(students).filter(n => /^s[1-9]\d*$/.test(n));
    for (const sid of sids) {
      try {
        await commands.commit(sid, join(students, sid), 'Nightly save');
        writeFileSync(join(dir, `${sid}.bundle`), await commands.bundle(sid));
      } catch (e) { log(`${sid}: not in the backup (${e.message})`); }
    }
    if (sids.length && !readdirSync(dir).length) throw new Error('no folder could be saved');
    // Sent even with no students yet: the site's health check expects a copy every night.
    const bytes = await commands.tar(dir);
    rmSync(dir, { recursive: true, force: true });
    const r = await call('backup', { headers: { 'content-type': 'application/x-tar' }, body: bytes, signal: AbortSignal.timeout(600_000) });
    if (!r.ok) throw new Error(`site answered ${r.status}`);
    writeFileSync(stamp, today);
    log('backup: sent');
    return true;
  }
  return { tick, backup };
}

/** The real programs. */
function realCommands(home) {
  const env = { ...process.env, HOME: home, PATH: `/usr/local/sbin:${home}/.local/bin:/usr/local/bin:/usr/bin:/bin` };
  const exec = async (program, args, { input = '', timeout = 60_000, ...options } = {}) => {
    const p = run(program, args, { env, timeout, maxBuffer: 512 << 20, ...options });
    p.child.stdin.on('error', () => {}); // a program that ended early
    p.child.stdin.end(input);
    // Its own text may hold a name, so only the code goes on.
    return (await p.catch(e => { throw new Error(`${program} ${args.slice(0, 2).join(' ')} failed (${e.code ?? e.signal})`); })).stdout;
  };
  const t3 = (args, input) => exec('t3', args, { input });
  /** Runs a script that sees the system's programs and `mounts` only: no home, no network, no other process. */
  const inside = (mounts, script, args, options) => exec('/usr/bin/bwrap', [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp', '--setenv', 'LC_ALL', 'C.UTF-8',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--ro-bind', '/etc/fonts', '/etc/fonts', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    ...mounts.flatMap(([from, to]) => ['--bind', from, to]), '--chdir', '/', '--', 'bash', '-c', script, 'inside', ...args], { timeout: 120_000, ...options });
  const history = sid => { const d = join(home, 'private/git', `${sid}.git`); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
  return {
    /** Writes a file into `files/`, and a PDF's first ten pages as pictures: the agent can only look at pictures. */
    async put(folder, name, bytes) {
      const out = await inside([[join(folder, 'files'), '/files']], `set -eu
cd /files; rm -rf -- "$1"; cat > "$1"
case "$1" in *.[pP][dD][fF])
  if [ ! -e "$1-1.png" ] && [ ! -e "$1-01.png" ]; then pdftoppm -png -r 110 -l 10 -- "$1" "$1" >&2 || true; fi
  ls -v -- "$1"-*.png 2>/dev/null || true;;
esac`, [name], { input: bytes });
      return out.split('\n').filter(Boolean);
    },
    async commit(sid, folder, message) { await inside([[folder, '/work'], [history(sid), '/history']], COMMIT, ['/work', '/history', message]); },
    bundle: sid => inside([[history(sid), '/history']], 'git --git-dir=/history bundle create -q - --all', [], { encoding: 'buffer' }),
    tar: dir => exec('tar', ['-c', '-C', dir, '.'], { encoding: 'buffer' }),
    async addProject(folder, title) {
      await run('t3', ['project', 'add', '--title', title, folder], { env }).catch(e => {
        if (!/already/i.test(`${e.stdout}${e.stderr}`)) throw new Error('t3 project add failed');
      });
    },
    /** The project's threads, newest first. */
    threads: async folder => JSON.parse(await t3(['thread', 'list', '--project', folder, '--json'])),
    startThread: async (folder, title, message) => JSON.parse(await t3(['thread', 'start', '--title', title, '--json', folder, '-'], message)),
    sendFresh: async (thread, message) => JSON.parse(await t3(['thread', 'send', '--fresh', '--json', thread, '-'], message)),
    /** From this folder a command reads its own files and not this program's key. Anything else counts as open. */
    async wallHolds(folder) {
      if (!existsSync('/etc/codex/requirements.toml') || !existsSync('/etc/codex/hooks/tool-guard.mjs')) return false;
      // With T3 Code's own PATH: that is where its Codex looks for `bwrap`, and an update may change it.
      const pid = (await run('systemctl', ['--user', 'show', '-p', 'MainPID', '--value', 't3code'], { env }).catch(() => ({ stdout: '' }))).stdout.trim();
      const path = /^[1-9]\d*$/.test(pid) && readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find(v => v.startsWith('PATH='))?.slice(5);
      if (!path) return false;
      const { stdout } = await run(join(home, '.local/bin/codex'), ['sandbox', '-c', 'sandbox_mode="workspace-write"', '--', 'bash', '-c',
        `[ -r ${home}/agent/AGENTS.md ] && [ ! -e ${home}/private ] && [ ! -e ${home}/.codex/auth.json ] && [ "$(ls ${home}/students)" = "$(basename "$PWD")" ] && [ "$(command -v git)" = /usr/local/sbin/git ] && echo holds`],
      { env: { ...env, PATH: path }, cwd: folder, timeout: 60_000 }).catch(() => ({ stdout: '' }));
      return stdout.trim() === 'holds';
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const home = process.env.HOME, log = line => console.log(line);
  const key = readFileSync(join(home, 'private/site-key'), 'utf8').trim();
  const worker = createWorker({
    home, key, log, now: () => new Date(), commands: realCommands(home),
    site: process.env.SITE ?? 'http://127.0.0.1:3000',
  });
  let nextBackup = 0;
  for (;;) {
    await worker.tick().catch(e => log(`tick: ${e.message}`));
    if (Date.now() >= nextBackup) {
      nextBackup = Date.now() + 600_000;
      await worker.backup().catch(e => { nextBackup += 3_000_000; log(`backup: ${e.message}`); });
    }
    await new Promise(r => setTimeout(r, 20_000));
  }
}
