import type { TutorIdentity } from './auth.ts';
import type { GamesLibraryData } from '../frontend-tutor-contract.ts';
import { nativeWorkspace } from './learning-archive.ts';
import { nativeApprovalContext, type ApprovalContext } from './native-learning/approval-google.ts';
import { practiceGames } from './native-learning/game-library.ts';
import { listQuizVersionsForOwner, quizReviewForOwner } from './quiz/approvals.ts';

/** The quizzes families answer before a lesson. A revoked version is not in use and stays on the approval page only. */
function quizzes(): GamesLibraryData['quizzes'] {
  return listQuizVersionsForOwner().versions.flatMap(({ id, version, state, validationError }) => {
    if (state === 'revoked') return [];
    const { content, curriculum } = quizReviewForOwner(id, version);
    const topics = [...new Set(curriculum.flatMap(template => template.topics))].join(' · ');
    return [{
      id, version, state, problem: validationError,
      title: id === 'generic' ? 'מאגר השאלות הכללי' : topics || id,
      grades: content && 'nodes' in content ? content.grades : [],
      questions: !content ? null : 'nodes' in content ? Object.keys(content.nodes).length : content.questions.length,
      href: `/app/quiz-content/${encodeURIComponent(id)}/${version}`,
    }];
  });
}

export async function gamesLibrary(tutor: TutorIdentity, context: () => Promise<ApprovalContext | null> = nativeApprovalContext): Promise<GamesLibraryData> {
  const workspace = nativeWorkspace();
  const google = await context().catch(() => null);
  const { drive, lessons } = await practiceGames(tutor, google?.api ?? null);
  return {
    drive: workspace ? drive : 'none',
    folderUrl: workspace ? `https://drive.google.com/drive/folders/${encodeURIComponent(workspace.gamesId)}` : null,
    quizzes: quizzes(),
    lessons,
  };
}
