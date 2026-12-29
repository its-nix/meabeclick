// Connects the site to the lesson agent. Runs on the server as the user `lessons` (lesson-worker.service).
//
// Every 20 seconds it asks the site, over the server's own loopback, for the next event. For each one it makes
// sure the student has a folder and a T3 Code project, downloads the lesson's files, and sends the event to the
// student's thread. Each event starts a fresh session there. The run ends by writing `.event-done` in its folder;
// the worker then commits the folder and tells the site. At night it sends the site one backup of all the folders.
//
// The agent itself has no network, no logins and no other student's folder (see ../wall). Everything that needs
// one of those happens here. Logs carry ids only, never names or lesson text.
import { execFile } from 'node:child_process';
import { constants, chmodSync, existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
// A run that stopped shows in the thread's state; six hours is for anything that state does not show.
const STATE_AFTER_MS = 60_000, GIVE_UP_MS = 6 * 3_600_000, DONE_MAX = 4096;
export const DONE_FILE = '.event-done';
const STOPPED = new Set(['completed', 'interrupted', 'failed', 'cancelled', 'rolled_back']);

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

  /** The student's folder and T3 Code project. Safe to repeat. */
  async function prepare(student, sid, folder) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!existsSync(join(folder, '.git'))) await commands.git(folder, 'init', '-q');
    await commands.addProject(folder, `${student.name} (${sid})`);
  }

  /** Sends one event to the student's thread; the first one makes the thread. */
  async function send(event, sid, folder) {
    // `<` is escaped, so no text from a family can close the tag.
    const message = `A site event for this student. Follow "Every event" in your instructions.\n\n<site-event>\n${JSON.stringify(event).replaceAll('<', '\\u003c')}\n</site-event>`;
    const thread = threads.get(sid);
    if (!thread) return threads.set(sid, await commands.startThread(folder, event.student.name, message));
    try {
      return await commands.sendFresh(thread, message);
    } catch (e) {
      if (await commands.threadState(folder, thread) === null) threads.set(sid, null); // deleted by hand: the next try makes a new one
      throw e;
    }
  }

  /** The event as the agent gets it: files are on disk, under names that are safe. */
  async function withFiles(event, folder) {
    const files = [];
    mkdirSync(join(folder, 'files'), { recursive: true });
    for (const f of event.files ?? []) {
      const name = `f${Number(f.id)}-${safeName(f.name)}`;
      const r = await call(`files/${Number(f.id)}?event=${encodeURIComponent(event.eventId)}`, { method: 'GET' });
      if (!r.ok) { files.push({ name: safeName(f.name), missing: true }); continue; }
      const path = join(folder, 'files', name);
      rmSync(path, { force: true, recursive: true }); // never write through a link the agent left there
      writeFileSync(path, new Uint8Array(await r.arrayBuffer()), { flag: 'wx', mode: 0o600 });
      files.push({ kind: f.kind, path: `files/${name}` });
    }
    return { ...event, files };
  }

  async function step(item) {
    const { event, file } = item;
    const sid = `s${Number(event.student.id)}`;
    if (!/^s[1-9]\d*$/.test(sid)) return end(file, event.eventId, 'failed', 'bad student id');
    const folder = join(home, 'students', sid);
    if (item.postedAt) {
      const waited = now() - new Date(item.postedAt);
      // Asked before the file is read, so a run that ends in between still counts as done.
      const state = !item.done && waited > STATE_AFTER_MS ? await commands.threadState(folder, threads.get(sid)) : undefined;
      const done = item.done ?? readDone(folder, event.eventId);
      if (done) {
        // Kept first: the site may be down, and the file must not be in the commit.
        if (!item.done) writeJson(file, { ...item, done, file: undefined });
        rmSync(join(folder, DONE_FILE), { force: true });
        await commands.commit(folder, done.summary);
        return end(file, event.eventId, done.status, done.reason);
      }
      if (state === null || STOPPED.has(state)) return end(file, event.eventId, 'failed', `the run stopped (${state ?? 'thread deleted'})`);
      if (waited > GIVE_UP_MS) return end(file, event.eventId, 'failed', 'no answer from the agent');
      return undefined;
    }
    if (!threads.get(sid)) await prepare(event.student, sid, folder);
    if (!(await commands.wallHolds(folder))) return end(file, event.eventId, 'failed', 'the wall between students is open');
    rmSync(join(folder, DONE_FILE), { force: true, recursive: true });
    await send(await withFiles(event, folder), sid, folder);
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
    for (const sid of readdirSync(students).filter(n => /^s[1-9]\d*$/.test(n) && existsSync(join(students, n, '.git')))) {
      await commands.commit(join(students, sid), 'Nightly save');
      await commands.bundle(join(students, sid), join(dir, `${sid}.bundle`));
    }
    const bytes = await commands.tar(dir);
    rmSync(dir, { recursive: true, force: true });
    if (bytes) {
      const r = await call('backup', { headers: { 'content-type': 'application/x-tar' }, body: bytes, signal: AbortSignal.timeout(600_000) });
      if (!r.ok) throw new Error(`site answered ${r.status}`);
    }
    writeFileSync(stamp, today);
    log('backup: sent');
    return true;
  }
  return { tick, backup };
}

/** The real programs. The folder's content is the agent's, so Git runs without hooks or a pager. */
function realCommands(home) {
  const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', PATH: `/usr/local/sbin:${home}/.local/bin:/usr/local/bin:/usr/bin:/bin` };
  const git = (folder, ...args) => run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'user.name=Lesson agent', '-c', 'user.email=lessons@localhost', '-C', folder, ...args], { env, maxBuffer: 16 << 20 });
  /** The message goes in on stdin: other users of the server can see a program's arguments. */
  const t3 = async (args, input = '') => {
    const p = run('t3', args, { env, timeout: 60_000, maxBuffer: 16 << 20 });
    p.child.stdin.end(input);
    return (await p.catch(e => { throw new Error(`t3 ${args[0]} ${args[1]} failed (${e.code ?? e.signal})`); })).stdout; // its text may hold a name
  };
  return {
    git,
    async commit(folder, message) {
      await git(folder, 'add', '-A');
      if ((await git(folder, 'status', '--porcelain')).stdout) await git(folder, 'commit', '-q', '-m', message);
    },
    async bundle(folder, to) {
      if (await git(folder, 'rev-parse', '-q', '--verify', 'HEAD').catch(() => null)) await git(folder, 'bundle', 'create', '-q', to, '--all');
    },
    async tar(dir) {
      if (readdirSync(dir).length === 0) return null;
      return (await run('tar', ['-c', '-C', dir, '.'], { env, encoding: 'buffer', maxBuffer: 512 << 20 })).stdout;
    },
    async addProject(folder, title) {
      await run('t3', ['project', 'add', '--title', title, folder], { env }).catch(e => {
        if (!/already/i.test(`${e.stdout}${e.stderr}`)) throw new Error('t3 project add failed');
      });
    },
    async startThread(folder, title, message) {
      return JSON.parse(await t3(['thread', 'start', '--title', title, '--json', folder, '-'], message)).threadId;
    },
    async sendFresh(thread, message) { await t3(['thread', 'send', '--fresh', '--json', thread, '-'], message); },
    /** What the thread's last run is doing; null when the thread is gone. */
    async threadState(folder, thread) {
      return JSON.parse(await t3(['thread', 'list', '--project', folder, '--json'])).find(x => x.threadId === thread)?.status ?? null;
    },
    /** From this folder a command reads its own files and not this program's key. Anything else counts as open. */
    async wallHolds(folder) {
      if (!existsSync('/etc/codex/requirements.toml') || !existsSync('/etc/codex/hooks/tool-guard.mjs')) return false;
      const { stdout } = await run('codex', ['sandbox', '-c', 'sandbox_mode="workspace-write"', '--', 'bash', '-c',
        `[ -r ${home}/agent/AGENTS.md ] && [ ! -e ${home}/private ] && [ ! -e ${home}/.codex/auth.json ] && [ "$(ls ${home}/students)" = "$(basename "$PWD")" ] && echo holds`],
      { env, cwd: folder, timeout: 60_000 }).catch(() => ({ stdout: '' }));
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
