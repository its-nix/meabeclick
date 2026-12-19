/**
 * Running a coding-agent CLI as a subprocess, with the prompt on stdin. Ported from the old lesson runner,
 * without its telemetry, engine-health and lifecycle hooks (their timestamps would read the clock).
 *
 *  - BOTH streams are captured: a CLI's one diagnostic line may go to stdout with stderr empty, and the
 *    failure must still be classified (classifyOutput reads both).
 *  - The prompt goes over stdin, never argv: argv is visible in `ps` to every process on the box.
 *  - The timeout is the caller's. On a timeout the child gets SIGTERM, then SIGKILL after 5 s.
 *  - The child's environment is an argument, never this process's own: callers pass scrubAgentEnv(env).
 */
import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { ModelError, classifyOutput, codexHome } from './engine.ts';

/** How much of each stream is kept: the TAIL, where a CLI's fatal message is. */
const CAPTURE_TAIL = 8 * 1024;
/** The most stdout kept for an answer. */
const ANSWER_MAX = 4 * 1024 * 1024;

export interface SpawnOptions {
  /** Names the program in error messages. */
  label: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Resolve with the whole of stdout, for an agent whose answer IS its stdout. */
  collectStdout?: boolean;
  /** The child's whole environment. */
  env: Record<string, string | undefined>;
}

export function spawnAgent(bin: string, args: string[], prompt: string, cwd: string, options: SpawnOptions): Promise<string> {
  const { label, timeoutMs, collectStdout = false, signal: abortSignal, env } = options;
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(new ModelError('engine-timeout', `${label} cancelled before launch`));
      return;
    }
    if (label === 'codex') {
      const home = resolvePath(cwd, codexHome(env));
      for (const file of ['AGENTS.md', 'AGENTS.override.md']) {
        if (lstatSync(resolvePath(home, file), { throwIfNoEntry: false })) {
          reject(new ModelError('engine-home-guidance', `Remove ${file} from the effective CODEX_HOME before running Codex`));
          return;
        }
      }
    }
    const child = spawn(bin, args, { cwd, env: env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'] });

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
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    }, timeoutMs);
    const abort = () => {
      timedOut = true;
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
      // ENOENT is "installed in the builder stage, missing from the runtime image": its own kind.
      const kind = (spawnErr as NodeJS.ErrnoException).code === 'ENOENT' ? 'engine-missing' : 'engine-failed';
      reject(new ModelError(kind, `failed to start ${label}: ${spawnErr.message}`, `${bin} ${args.join(' ')}`));
    });

    child.on('close', code => {
      clearTimers();
      if (timedOut) {
        reject(new ModelError('engine-timeout', `${label} timed out after ${timeoutMs / 1000}s`, tail(out, err)));
        return;
      }
      if (code === 0) { resolve(answer); return; }
      const detail = tail(out, err);
      reject(new ModelError(classifyOutput(detail) ?? 'engine-failed', `${label} exited ${code}`, detail));
    });

    child.stdin!.on('error', () => {}); // the child may exit before reading it all
    child.stdin!.write(prompt);
    child.stdin!.end();
  });
}

const tail = (out: string, err: string): string =>
  [out.trim() && `stdout: ${out.trim()}`, err.trim() && `stderr: ${err.trim()}`]
    .filter(Boolean).join('\n') || '(no output on either stream)';
