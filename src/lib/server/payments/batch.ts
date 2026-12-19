import { json } from '../runtime-responses.ts';

export function paymentBatchIds(input: unknown): number[] | Response {
  if (!Array.isArray(input) || !input.length) return json({ error: 'no payment ids' }, { status: 400 });
  if (input.length > 500) return json({ error: 'At most 500 payment ids per request' }, { status: 400 });
  if (!input.every(Number.isSafeInteger)) return json({ error: 'every id must be an integer' }, { status: 400 });
  return [...new Set<number>(input)];
}
