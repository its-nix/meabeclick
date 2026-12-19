import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/library.ts';
import type { TeachingWorkspaceData } from '$lib/frontend-tutor-contract.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = event =>
  frontendPage<TeachingWorkspaceData>(setHeaders => {
    const data = load({ ...event, url: new URL('/app/library', event.url), setHeaders });
    const workspace = data.nativeWorkspace;
    if (!workspace) return { isOwner: data.isOwner, nativeWorkspace: null };
    const { workspaceId, presentationsId, homeworkId, gamesId, notesId, indexId, studentsId, templatesId, guideId } = workspace;
    return { isOwner: data.isOwner, nativeWorkspace: { workspaceId, presentationsId, homeworkId, gamesId, notesId, indexId, studentsId, templatesId, guideId } };
  });
