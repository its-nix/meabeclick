/**
 * Structured generation with the Codex CLI: `codex exec` reads the prompt on stdin, runs read-only without a
 * shell or the web, and writes one JSON answer that must match the given schema. The child never sees the app's
 * secrets (scrubAgentEnv). A failure is a ModelError whose code says which thing broke; its detail is for the log.
 */
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scrubAgentEnv } from './agent-env.ts';
import { engineBin, ModelError } from './engine.ts';
import { spawnAgent } from './spawn.ts';
import { strictOutputSchema, type OutputSchema } from './structured-output.ts';

export interface StructuredModel { generate(r: { prompt: string; schema: OutputSchema; timeoutMs: number }): Promise<unknown> }
type Effort = 'low' | 'medium' | 'high';

const ANSWER_MAX_BYTES = 256 * 1024;

export function codexArgs(dir: string, o: { model: string | null; effort: Effort }): string[] {
  return [
    'exec', '-C', dir, '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"', '-c', `model_reasoning_effort="${o.effort}"`,
    '--output-schema', join(dir, 'schema.json'), '-o', join(dir, 'answer.json'), ...(o.model ? ['-m', o.model] : []), '-',
  ];
}

export function codexModel(o: { env: Record<string, string | undefined>; model: string | null; effort: Effort }): StructuredModel {
  return {
    async generate({ prompt, schema, timeoutMs }) {
      const dir = await mkdtemp(join(tmpdir(), 'meabeclick-model-'));
      try {
        await writeFile(join(dir, 'schema.json'), JSON.stringify(strictOutputSchema(schema)));
        await spawnAgent(engineBin(o.env), codexArgs(dir, o), prompt, dir, { label: 'codex', timeoutMs, env: scrubAgentEnv(o.env) });
        const answer = join(dir, 'answer.json');
        const info = await stat(answer).catch(() => null);
        if (!info) throw new ModelError('no-output', 'codex wrote no answer');
        if (info.size > ANSWER_MAX_BYTES) throw new ModelError('bad-output', 'codex answer is too large');
        const text = await readFile(answer, 'utf8');
        if (!text.trim()) throw new ModelError('no-output', 'codex wrote an empty answer');
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new ModelError('bad-output', 'codex answer is not JSON');
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
