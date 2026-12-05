// Which workflow jobs run each test file, and on which events. It reads the
// workflows' own text: triggers under `on:`, each job's `if:` event conditions,
// local reusable workflows (`uses: ./.github/workflows/…`), the npm scripts a job
// invokes and the files those scripts select, then follows relative imports.
import { dirname, join, normalize } from 'node:path';

export function triggers(text) {
  const inline = text.match(/^on:[ \t]*(\S.*)$/m);
  if (inline) return new Set(inline[1].replace(/[[\]]/g, '').split(',').map(event => event.trim()).filter(Boolean));
  const block = text.match(/^on:[ \t]*\n((?:(?:[ \t].*)?\n)*)/m)?.[1] ?? '';
  return new Set([...block.matchAll(/^  ([a-z_]+):/gm)].map(match => match[1]));
}

export function jobs(text) {
  const start = text.search(/^jobs:[ \t]*$/m);
  if (start < 0) return [];
  return text.slice(start).split(/^  (?=[\w-]+:[ \t]*$)/m).slice(1).map(part => ({
    name: part.match(/^([\w-]+):/)[1],
    condition: part.match(/^    if:[ \t]*(.*)$/m)?.[1] ?? '',
    text: part,
  }));
}

/** Events a job can run on. `== 'x'` limits it to the named events; `!= 'x'` excludes x
 *  unless an `||` branch (such as a repository variable) can still admit it. */
export function jobEvents(events, condition) {
  const only = [...condition.matchAll(/github\.event_name == '(\w+)'/g)].map(match => match[1]);
  const not = [...condition.matchAll(/github\.event_name != '(\w+)'/g)].map(match => match[1]);
  if (only.length) return new Set([...events].filter(event => only.includes(event)));
  return new Set([...events].filter(event => condition.includes('||') || !not.includes(event)));
}

const glob = pattern => new RegExp('^' + normalize(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*\//g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '(?:.*/)?') + '$');

/** Patterns for the test files a command line runs, expanding npm scripts. */
function selectors(command, scripts, read, seen = new Set()) {
  const found = [];
  for (const [, name, args = ''] of command.matchAll(/\bnpm (?:run ([\w:-]+)|test\b(?![:\w-]))(.*)/g)) {
    const script = name ?? 'test';
    // Files named after `--` narrow the script to those files.
    const named = [...(args.split(/\s--\s/)[1] ?? '').matchAll(/(tests\/[\w./-]+\.mjs)/g)].map(match => glob(match[1]));
    if (named.length) { found.push(...named); continue; }
    if (seen.has(script) || !scripts[script]) continue;
    seen.add(script);
    found.push(...selectors(scripts[script], scripts, read, seen));
  }
  for (const [, quoted, bare] of command.matchAll(/node --test (?:"([^"]+)"|([^\s"]+\.mjs))/g)) found.push(glob(quoted ?? bare));
  for (const [, file] of command.matchAll(/\bnode (?:--test )?(tests\/[\w./-]+\.mjs)/g)) found.push(glob(file));
  for (const [, config] of command.matchAll(/playwright test (?:--config|-c)[ =]([\w./-]+)/g)) {
    const text = read(config);
    const dir = text.match(/testDir:\s*'([^']+)'/)?.[1];
    const match = text.match(/testMatch:\s*'([^']+)'/)?.[1] ?? '**/*.spec.mjs';
    if (dir) found.push(glob(join(dir, match)));
  }
  return found;
}

/** Map of test file → [{ job: 'workflow.yml:job', events: Set }]. */
export function evidenceRuns({ workflows, scripts, files, read }) {
  const runs = new Map();
  const add = (file, entry) => runs.set(file, [...(runs.get(file) ?? []), entry]);
  for (const [path, text] of Object.entries(workflows)) {
    const events = triggers(text);
    events.delete('workflow_call');
    for (const job of jobs(text)) {
      const on = jobEvents(events, job.condition);
      if (!on.size) continue;
      let command = job.text;
      const called = job.text.match(/uses:\s*\.\/(\.github\/workflows\/[\w.-]+)/)?.[1];
      if (called && workflows[called]) command += jobs(workflows[called]).map(inner => inner.text).join('\n');
      const patterns = selectors(command, scripts, read);
      const selected = new Set(files.filter(file => patterns.some(pattern => pattern.test(file))));
      for (const file of selected) {
        for (const [, target] of read(file).matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+\.mjs)'/g)) {
          const imported = join(dirname(file), target);
          if (files.includes(imported)) selected.add(imported);
        }
      }
      for (const file of selected) add(file, { job: `${path.split('/').pop()}:${job.name}`, events: on });
    }
  }
  return runs;
}
