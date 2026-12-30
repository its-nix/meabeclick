/**
 * The 'report.cards' job: one set of flashcards per report, about the skills it marked. Like games, the system checks
 * and publishes them with no approval. Using them changes no color on the tree: "I knew it" is not evidence.
 */
import type { MasterTree } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import type { CardsFile, Difficulty } from '../../practice/formats.ts';
import type { JobHandler } from '../jobs/runner.ts';
import { loadCards } from '../library/store.ts';
import { generateVersion, makeAndPublish, reportContext, ShapeError, type PracticeJobDeps, type ReportContext } from './game-job.ts';
import { skillLines, topicsOf } from './homework-job.ts';
import { CARDS_OUTPUT_SCHEMA, CARDS_PROMPT, fillPrompt } from './prompts.ts';
import { homeworkSkills, reportMarks } from './selection.ts';

function cardsFile(answer: unknown, meta: { id: string; version: number }, master: MasterTree, ctx: ReportContext, skills: string[]): CardsFile {
  const a = answer as { title: string; difficulty: Difficulty; cards: { front: string; back: string }[] } | null;
  if (!a || !Array.isArray(a.cards)) throw new ShapeError(['the answer does not match the schema']);
  const { grade, levels } = ctx.tree.scope;
  return {
    format: 'meabeclick.game', formatVersion: 1, id: meta.id, version: meta.version, language: 'he', masterTreeVersion: master.version,
    tags: { topics: topicsOf(master, skills), skills, grade, levels: grade >= 10 ? [...levels] : [], difficulty: a.difficulty, kind: 'cards' },
    kind: 'cards', content: { title: a.title, cards: a.cards.map((c, i) => ({ id: `c${i + 1}`, front: c?.front, back: c?.back })) },
  };
}

export function reportCardsHandler(deps: PracticeJobDeps): JobHandler {
  return async (job, { db, now }) => {
    const ctx = reportContext(db, deps.master, job.payload);
    const skills = homeworkSkills(deps.master, ctx.tree, reportMarks(db, ctx.reportId));
    if (skills.length === 0) return;
    await makeAndPublish(deps, { db, now }, ctx, {
      slot: `report:${ctx.reportId}:cards`, nodeKey: null,
      reusable: async (drive, versionId) => !!await loadCards({ db, drive, master: deps.master, now: now() }, versionId),
      generate: (drive, item) => generateVersion({
        db, master: deps.master, drive, model: deps.model, now, item, student: ctx.student, schema: CARDS_OUTPUT_SCHEMA,
        prompt: problems => fillPrompt(CARDS_PROMPT, { scope: scopeLabel(ctx.tree.scope), skills: skillLines(deps.master, skills), problems }),
        build: (answer, meta) => cardsFile(answer, meta, deps.master, ctx, skills),
      }),
    });
  };
}
