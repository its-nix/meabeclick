import { requireAuth } from '$server/auth.ts';
import { frontendPage } from '$server/frontend-page.ts';
import { gamesLibrary } from '$server/games-library-page.ts';
import type { GamesLibraryData } from '$lib/frontend-tutor-contract.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

// Checked as the page itself, so a visitor who is not signed in is sent to log in and back here.
export const GET: RequestHandler = event =>
  frontendPage<GamesLibraryData>(() => gamesLibrary(requireAuth({ ...event, url: new URL('/app/library/games', event.url) })));
