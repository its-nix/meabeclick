import {error} from '@sveltejs/kit';
import {resolveFamilyAccess} from '$server/family.ts';
import {savedQuestionnaire} from '$server/booking-questionnaire.ts';
import {openBookingQuiz} from '$server/quiz/booking.ts';
import type {PageServerLoad} from './$types';
export const load:PageServerLoad=({locals,params,setHeaders})=>{
 setHeaders({'Cache-Control':'private, no-store'});
 const access=locals.family?resolveFamilyAccess(locals.family):null;
 if(!access?.canSeeParentView)error(401,'אין גישה');
 const bookingId=Number(params.bookingId);
 if(!Number.isSafeInteger(bookingId)||bookingId<1)error(404,'אין גישה');
 try{openBookingQuiz(bookingId,access.account.id)??savedQuestionnaire(bookingId,access.account.id);}catch{error(404,'אין גישה');}
 return {bookingId};
};
