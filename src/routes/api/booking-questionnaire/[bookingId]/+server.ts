import {json} from '$server/runtime-responses.ts';
import {resolveFamilyAccess} from '$server/family.ts';
import {getLearnerIntake} from '$server/booking-intake.ts';
import {handle} from '$server/db.ts';
import {savedQuestionnaire,questionnaireForBooking,answerQuestionnaire} from '$server/booking-questionnaire.ts';
import {openBookingQuiz,saveQuizAction} from '$server/quiz/booking.ts';
import type {QuestionnaireResponse} from '$lib/booking-frontend.ts';
import type {RequestHandler} from '$server/runtime-responses.ts';

export const GET:RequestHandler=({locals,params})=>{
 const access=locals.family?resolveFamilyAccess(locals.family):null;
 if(!access?.canSeeParentView)return json({error:'אין גישה'},{status:401});
 const id=Number(params.bookingId);if(!Number.isSafeInteger(id)||id<1)return json({error:'אין גישה'},{status:404});
 try{
  // A response can be used immediately, so freeze any interim questions and their receipt on the first owned GET.
  const questionnaire=openBookingQuiz(id,access.account.id)??savedQuestionnaire(id,access.account.id,true);
  const booking=handle().prepare('SELECT b.student_id,e.level FROM bookings_v2 b LEFT JOIN enrollments e ON e.id=b.enrollment_id AND e.student_id=b.student_id WHERE b.id=?').get(id)!;
  const headers={'Cache-Control':'private, no-store'};
  if(questionnaire?.version===3)return json({questionnaire},{headers});
  return json({questionnaire,grade:typeof booking.level==='string'?booking.level:null,intake:getLearnerIntake(Number(booking.student_id))} satisfies QuestionnaireResponse,{headers});
 }catch{return json({error:'אין גישה'},{status:404});}
};
export const POST:RequestHandler=async({locals,params,request})=>{
 const access=locals.family?resolveFamilyAccess(locals.family):null;
 if(!access?.canSeeParentView)return json({error:'אין גישה'},{status:401});
 const id=Number(params.bookingId);if(!Number.isSafeInteger(id)||id<1)return json({error:'אין גישה'},{status:404});
 const origin=request.headers.get('origin');
 if(origin && origin!==new URL(request.url).origin)return json({error:'אין גישה'},{status:403});
 if(!/^application\/json\b/i.test(request.headers.get('content-type')??''))return json({error:'נתונים לא תקינים'},{status:415});
 // Bound bytes before JSON parsing, including requests without Content-Length.
 const reader=request.body?.getReader();let size=0;const chunks:Uint8Array[]=[];
 if(!reader)return json({error:'נתונים לא תקינים'},{status:400});
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16000){reader.releaseLock();return json({error:'הבקשה ארוכה מדי'},{status:413});}chunks.push(value);}}catch{return json({error:'נתונים לא תקינים'},{status:400});}
 let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return json({error:'נתונים לא תקינים'},{status:400});}
 try{
  if(!body||typeof body!=='object'||Array.isArray(body))throw Error('invalid-answer');
  const quiz=body.action==='generate'?openBookingQuiz(id,access.account.id,body.intake):saveQuizAction(id,access.account.id,body);
  const questionnaire=quiz??(body.action==='answer'?answerQuestionnaire(id,access.account.id,body.answers,body.receipt):body.action==='generate'?await questionnaireForBooking(id,access.account.id,body.intake??{}):null);
  if(!questionnaire)throw Error('invalid-answer');
  return json({questionnaire},{headers:{'Cache-Control':'private, no-store'}});
 }catch(e){
  const kind=(e as Error).message;
  const quizAction = body?.action==='player' || body?.action==='note' || (body?.action==='answer' && Object.hasOwn(body,'node'));
  if (quizAction && ['already-answered','already-saved-player','unexpected-node','stale-questionnaire'].includes(kind)) {
   return json({code:'quiz-state-changed',error:'המשחק התעדכן. אפשר לנסות שוב.'},{status:400,headers:{'Cache-Control':'private, no-store'}});
  }
  return json({error:kind==='not-allowed'?'אין גישה':'לא הצלחנו לשמור. רעננו ונסו שוב.'},{status:kind==='not-allowed'?404:400});
 }
};
