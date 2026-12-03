import {reserveNativeReviewRecheck} from '$server/native-learning/review-recheck.ts';
import {json} from '@sveltejs/kit';
import { teacherFilter } from '$server/tutor-scope.ts';
import {apiAuthDenied,currentTutor} from '$server/auth.ts';
import {readJson} from '$server/http.ts';
import {getNativeLessonJob,nativeLessonEffectiveTeacher,retryNativePreparation} from '$server/native-learning/jobs.ts';
import {bindNativePreparation} from '$server/native-learning/context.ts';
import {queueNativeLessonWork} from '$server/native-learning/worker.ts';
import type {RequestHandler} from './$types';
export const GET:RequestHandler=event=>{
 const denied=apiAuthDenied(event);if(denied)return denied;
 const id=Number(event.params.bookingId),job=getNativeLessonJob(id,teacherFilter(event.locals.tutor!));
 return job?json({job},{headers:{'Cache-Control':'private, no-store'}}):json({error:'השיעור לא נמצא'},{status:404});
};
export const POST:RequestHandler=async event=>{
 const denied=apiAuthDenied(event);if(denied)return denied;
 const bookingId=Number(event.params.bookingId),teacherId=teacherFilter(event.locals.tutor!);
 const missing=()=>json({error:'השיעור לא נמצא'},{status:404});
 const initial=getNativeLessonJob(bookingId,teacherId);if(!initial)return missing();
 const effectiveTeacher=nativeLessonEffectiveTeacher(initial);
 const body=await readJson(event.request).catch(()=>json({error:'בקשה לא תקינה'},{status:400}));
 if(!currentTutor(event.locals.tutor!))return json({error:'unauthorized'},{status:401});
 if(!getNativeLessonJob(bookingId,teacherId))return missing();
 if(body instanceof Response)return body;
 if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'בקשה לא תקינה'},{status:400});
 const input=body as Record<string,unknown>,studentId=input.studentId;
 if(typeof studentId!=='number'||!Number.isSafeInteger(studentId))return json({error:'בקשה לא תקינה'},{status:400});
 if(input.action==='recheck-review'){
  if(event.locals.tutor!.role!=='owner')return json({error:'unauthorized'},{status:403});
  if(input.attempt!==3||typeof input.candidateVersion!=='string'||typeof input.rendererHash!=='string')return json({error:'בקשה לא תקינה'},{status:400});
  try{const job=reserveNativeReviewRecheck({bookingId,studentId,effectiveTeacher,attempt:input.attempt,candidateVersion:input.candidateVersion,rendererHash:input.rendererHash,tutor:event.locals.tutor!});queueNativeLessonWork();return json({job},{headers:{'Cache-Control':'private, no-store'}});}
  catch{return json({error:'מצב השיעור או הרשאת הבדיקה אינם מאפשרים בדיקה נוספת.'},{status:409});}
 }
 if(input.action==='retry'){
  if(typeof input.attempt!=='number'||!Number.isSafeInteger(input.attempt)||input.attempt<1)return json({error:'בקשה לא תקינה'},{status:400});
  try{const job=retryNativePreparation({bookingId,studentId,attempt:input.attempt,tutor:event.locals.tutor!});queueNativeLessonWork();return json({job},{headers:{'Cache-Control':'private, no-store'}});}
  catch{return json({error:'מצב השיעור או פרטי ההזמנה אינם מאפשרים ניסיון נוסף כעת.'},{status:409});}
 }
 if(input.action!==undefined)return json({error:'בקשה לא תקינה'},{status:400});
 const preparation=input.preparation;
 if(!preparation||typeof preparation!=='object'||Array.isArray(preparation))return json({error:'בקשה לא תקינה'},{status:400});
 try{const job=bindNativePreparation({bookingId,studentId,request:(preparation as Record<string,unknown>).request,priorKnowledge:(preparation as Record<string,unknown>).priorKnowledge});queueNativeLessonWork();return json({job},{headers:{'Cache-Control':'private, no-store'}});}
 catch{return json({error:'מצב השיעור או פרטי ההזמנה אינם מאפשרים הכנה כעת.'},{status:409});}
};
