import type { StudentGames } from '$lib/family-frontend.ts';
import {redirect} from '@sveltejs/kit';
import {resolveFamilyAccess} from '$server/family.ts';
import {sessionStudent} from '$server/native-learning/student-session.ts';
import {approvedGameLessonsForStudent} from '$server/native-learning/games.ts';
import {studentAssistantEnabled} from '$server/student-assistant.ts';
import type {PageServerLoad} from './$types';

/** Approved games only, answers stripped by the same boundary as the lesson player. */
export const load = ({locals,setHeaders}: Pick<Parameters<PageServerLoad>[0], 'locals' | 'setHeaders'>): StudentGames => {
 const student=sessionStudent(locals.family);
 if(!student)redirect(302,'/portal');
 const access=locals.family?resolveFamilyAccess(locals.family):null;
 setHeaders({'Cache-Control':'private, no-store'});
 return {code:student.code,isSelf:Boolean(access?.isSelf),name:student.name,assistantEnabled:studentAssistantEnabled(),lessons:approvedGameLessonsForStudent(student.id).map(l=>({bookingId:l.bookingId,games:l.games.map(g=>({id:g.id,title:g.title,intro:g.intro,kind:g.kind,rounds:g.rounds.length}))}))};
};
