import { requireAuth } from '$server/auth.ts';
import { frontendPage } from '$server/frontend-page.ts';
import { gamesLibrary } from '$server/games-library-page.ts';
import type { GamesLibraryData } from '$lib/frontend-tutor-contract.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage<GamesLibraryData>(() => gamesLibrary(requireAuth(event)));
