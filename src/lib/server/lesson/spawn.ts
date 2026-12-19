import { observeOperation } from '../telemetry.ts';
/**
 * Running a coding-agent CLI as a subprocess, with the prompt on stdin.
 *
 * Shared by the two callers that need it — lesson generation (prep.ts) and
 * the student's question box (/api/ask) — deliberately, rather than each
 * growing its own copy. This repo has been bitten more than once by two
 * sides of one concern drifting apart after being written separately, and
 * the details here are exactly the kind that get lost in a second copy:
 *
 *  - BOTH streams are captured. The previous version piped only stderr, on
 *    the reasoning that stdout was noise — and then the failure that
 *    actually happened printed its one diagnostic line to stdout and left
 *    stderr empty:
 *
 *        $ claude -p "reply with exactly: OK"
 *        Your organization has disabled Claude subscription access for Claude Code
 *        exit=1
 *
 *    so the rejection carried an empty string and weeks of failed bookings
 *    recorded nothing usable. The deadlock hazard that argument was built on
 *    is real, but it is solved by DRAINING the pipe, which is what happens
 *    here, not by refusing to read it.
 *
 *  - The prompt goes over stdin, never argv. It embeds text a parent or
 *    child typed, and argv is visible in `ps` to every process on the box.
 *
 *  - The timeout is the caller's, not a constant here. A lesson is minutes
 *    of work; a child waiting on an answer is not.
 *
 * The `label` parameter survives from when there were two engines. It is
 * always 'codex' now and stays only because an error message that names the
 * program is worth more than one that says "the agent".
 */
import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import {constants} from 'node:os';
import { LessonGenerationError, classifyOutput, codexHome } from './engine.ts';
import { noteEngineFailure, noteEngineSuccess } from './engine-health.ts';
import { scrubAgentEnv } from './agent-env.ts';

/** How much of each stream is kept. The TAIL, not the head: a CLI's fatal
 *  message is its last word, and Codex's stdout is a whole transcript whose
 *  opening lines are a banner. Bounded so a chatty run cannot grow the
 *  server's heap by the length of its own output. */
const CAPTURE_TAIL = 8 * 1024;

export interface SpawnLifecycle {
  time:string;event:'start'|'error'|'timeout'|'close';exitCode:number|null;signal:string|null;timedOut:boolean;errorCode:string|null;
}
export interface SpawnOptions {
  /** Optional bounded metadata only; omitted for ordinary generation/questionnaire calls. */
  onLifecycle?:(event:SpawnLifecycle)=>void;
  /** Names the program in error messages. */
  label: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Resolve with the whole of stdout, for an agent whose answer IS its
   *  stdout (Claude Code, opencode) rather than a file it writes (Codex). */
  collectStdout?: boolean;
  /** The child's whole environment. Omitted, the child inherits this
   *  process's environment WITHOUT the app's secrets (scrubAgentEnv): the
   *  agent never needs SESSION_SECRET, ADMIN_PASSWORD, mail credentials and
   *  the like, and it runs on text people typed. */
  env?: NodeJS.ProcessEnv;
}

/** The most stdout kept for an answer: a lesson plan is tens of kilobytes. */
const ANSWER_MAX = 4 * 1024 * 1024;

export function spawnAgent(
  bin: string,
  args: string[],
  prompt: string,
  cwd: string,
  options: SpawnOptions,
): Promise<string> {
  return observeOperation('agent.execute', () => runAgent(bin, args, prompt, cwd, options));
}

function runAgent(
  bin: string,
  args: string[],
  prompt: string,
  cwd: string,
  { label, timeoutMs, collectStdout = false, onLifecycle, signal: abortSignal, env }: SpawnOptions,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(new LessonGenerationError('engine-timeout', `${label} cancelled before launch`));
      return;
    }
    if (label === 'codex') {
      const home = resolvePath(cwd, codexHome());
      for (const file of ['AGENTS.md', 'AGENTS.override.md']) {
        if (lstatSync(resolvePath(home, file), { throwIfNoEntry: false })) {
          reject(new LessonGenerationError('engine-home-guidance', `Remove ${file} from the effective CODEX_HOME before running Codex`));
          return;
        }
      }
    }
    const child = spawn(bin, args, { cwd, env: env ?? scrubAgentEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'] });

    let out = '';
    let err = '';
    let answer = '';
    const keep = (buf: string, chunk: unknown): string => {
      const next = buf + String(chunk);
      return next.length > CAPTURE_TAIL ? next.slice(-CAPTURE_TAIL) : next;
    };
    child.stdout!.on('data', c => {
      out = keep(out, c);
      if (collectStdout && answer.length < ANSWER_MAX) answer += String(c);
    });
    child.stderr!.on('data', c => { err = keep(err, c); });

    let timedOut = false;
    const lifecycle=(event:SpawnLifecycle['event'],code:number|null=null,signal:NodeJS.Signals|null=null,errorCode:unknown=null)=>{
      const allowed=['ENOENT','EACCES','EPERM','EMFILE','ENFILE','ENOMEM','EIO','ENOSPC'];
      try{onLifecycle?.({time:new Date().toISOString(),event,exitCode:Number.isSafeInteger(code)?code:null,signal:signal&&Object.hasOwn(constants.signals,signal)?signal:null,timedOut,errorCode:typeof errorCode==='string'&&allowed.includes(errorCode)?errorCode:null});}catch{/* Diagnostics must not alter subprocess settlement. */}
    };
    lifecycle('start');
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      lifecycle('timeout');
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    }, timeoutMs);

    const abort = () => {
      timedOut = true;
      lifecycle('timeout');
      child.kill('SIGKILL');
    };
    abortSignal?.addEventListener('abort', abort, { once: true });
    const clearTimers = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      abortSignal?.removeEventListener('abort', abort);
    };

    child.on('error', spawnErr => {
      clearTimers();
      lifecycle('error',null,null,(spawnErr as NodeJS.ErrnoException).code);
      // ENOENT here is the "installed in the builder stage, missing from the
      // runtime image" mistake the Dockerfile warns about, so it gets its own
      // kind rather than hiding inside a generic failure.
      const kind = (spawnErr as NodeJS.ErrnoException).code === 'ENOENT' ? 'engine-missing' : 'engine-failed';
      noteEngineFailure(label, kind, '');
      reject(new LessonGenerationError(kind, `failed to start ${label}: ${spawnErr.message}`, `${bin} ${args.join(' ')}`));
    });

    child.on('close', (code,signal) => {
      clearTimers();
      lifecycle('close',code,signal);
      if (timedOut) {
        reject(new LessonGenerationError('engine-timeout', `${label} timed out after ${timeoutMs / 1000}s`, tail(out, err)));
        return;
      }
      /* Every run says whether the engine is there (engine-health.ts): the
         dashboard tells the tutor it is down, and until when. */
      if (code === 0) { noteEngineSuccess(label); resolve(answer); return; }
      const detail = tail(out, err);
      const kind = classifyOutput(detail) ?? 'engine-failed';
      noteEngineFailure(label, kind, detail);
      reject(new LessonGenerationError(kind, `${label} exited ${code}`, detail));
    });

    child.stdin!.on('error', () => {}); // the child may exit before reading it all
    // The lifecycle callback can cancel synchronously before the abort listener is installed.
    if (abortSignal?.aborted) { abort(); child.stdin!.end(); return; }
    child.stdin!.write(prompt);
    child.stdin!.end();
  });
}

const tail = (out: string, err: string): string =>
  [out.trim() && `stdout: ${out.trim()}`, err.trim() && `stderr: ${err.trim()}`]
    .filter(Boolean).join('\n') || '(no output on either stream)';
