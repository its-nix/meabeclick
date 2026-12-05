import { relative } from 'node:path';

function valueShape(value) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value ?? null;
  if (value instanceof RegExp) return value.toString();
  return typeof value;
}

export default async function* nextParityReport(events) {
  const failures = [];
  let summary;
  for await (const { type, data } of events) {
    if (type === 'test:fail' && data.file && data.details?.error?.failureType !== 'subtestsFailed') {
      const error = data.details?.error;
      const cause = error?.cause;
      const site = cause?.stack?.match(/\/(tests\/[^):\n]+\.mjs:\d+:\d+)/)?.[1];
      const signature = [
        error?.failureType ?? null,
        cause?.code ?? cause?.name ?? null,
        cause?.operator ?? null,
        valueShape(cause?.actual),
        valueShape(cause?.expected),
        site ?? null,
      ];
      failures.push({ file: relative(process.cwd(), data.file), name: data.name, signature });
    }
    if (type === 'test:summary' && !data.file) summary = data.counts;
  }
  yield JSON.stringify({ summary, failures }, null, 2) + '\n';
}
