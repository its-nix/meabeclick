/** The sample quiz's production wiring: the seeded game, its version hash and the clock. */
import { createHash } from 'node:crypto';
import seed from '../../shared/sample-game.json';
import type { DeckTask } from '../../practice/deck.ts';
import { createSampleGameHandlers } from './handlers.ts';

let memo: ReturnType<typeof createSampleGameHandlers> | null = null;

export function sampleGameHandlers(): ReturnType<typeof createSampleGameHandlers> {
  memo ??= createSampleGameHandlers({
    game: seed.games[0] as unknown as { rounds: DeckTask[] },
    // The page hashes the same JSON the same way (frontend/app/sample-game/page.tsx).
    version: createHash('sha256').update(JSON.stringify(seed)).digest('hex'),
    now: () => Date.now(),
    secure: (process.env.SITE_URL ?? '').startsWith('https:'),
  });
  return memo;
}
