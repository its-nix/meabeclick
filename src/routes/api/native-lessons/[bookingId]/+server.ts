import {json} from '$server/runtime-responses.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import {apiAuthDenied} from '$server/auth.ts';
import {readJson} from '$server/http.ts';
import {getNativeLessonJob} from '$server/native-learning/jobs.ts';
import {bindNativePreparation,retryNativePreparation} from '$server/native-learning/context.ts';
import {queueNativeLessonWork} from '$server/native-learning/worker.ts';
import {tutorAlignment} from '$server/native-learning/review-alignment.ts';
import type {RequestHandler} from '$server/runtime-responses.ts';
export const GET:RequestHandler=event=>{
 const denied=apiAuthDenied(event);if(denied)return denied;
 const id=Number(event.params.bookingId),job=getNativeLessonJob(id,teacherFilter(event.locals.tutor!));
 return job?json({job},{headers:{'Cache-Control':'private, no-store'}}):json({error:'השיעור לא נמצא'},{status:404});
};
/** Names each answer the lesson writer would refuse, with a wording it accepts. Null when both can be used. */
function unusableAnswers(answers:Record<string,unknown>):string|null{
 // Trimmed like bindNativePreparation, which saves the trimmed text.
 const [request,priorKnowledge]=[answers.request,answers.priorKnowledge].map(value=>typeof value==='string'?value.trim():'');
 const {goal,priorKnowledge:prior}=tutorAlignment({readiness:'tutor-reported',request,priorKnowledge} as Parameters<typeof tutorAlignment>[0]);
 return [
  goal.status!=='verified'&&'מטרת השיעור צריכה להיות נושא מתכנית הלימודים במתמטיקה לכיתות א–י״ב, בלי מילים נוספות. למשל: ״משוואות ממעלה ראשונה״ או ״לתרגל אחוזים״.',
  prior.status!=='verified'&&'לא הצלחנו להשתמש בתיאור הידע הקודם. כתבו ״לא נבדק״, או משפט קצר עם שם הנושא. למשל: ״מבין שברים ומתקשה באחוזים״.',
 ].filter(Boolean).join(' ')||null;
}
export const POST:RequestHandler=async event=>{
 const denied=apiAuthDenied(event);if(denied)return denied;
 const bookingId=Number(event.params.bookingId),teacherId=teacherFilter(event.locals.tutor!);
 const missing=()=>json({error:'השיעור לא נמצא'},{status:404});
 if(!getNativeLessonJob(bookingId,teacherId))return missing();
 const body=await readJson(event.request).catch(()=>json({error:'בקשה לא תקינה'},{status:400}));
 const saved=getNativeLessonJob(bookingId,teacherId);if(!saved)return missing();
 if(body instanceof Response)return body;
 if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'בקשה לא תקינה'},{status:400});
 const input=body as Record<string,unknown>,studentId=input.studentId;
 if(typeof studentId!=='number'||!Number.isSafeInteger(studentId))return json({error:'בקשה לא תקינה'},{status:400});
 const preparation=input.preparation;
 const retry=input.retryPreparation===true;
 if(!retry&&(!preparation||typeof preparation!=='object'||Array.isArray(preparation)))return json({error:'בקשה לא תקינה'},{status:400});
 const answers=preparation as Record<string,unknown>;
 // A generated draft keeps its saved answers, so only a new request is checked.
 const refused=retry||(saved.snapshot as {authored?:unknown}).authored?null:unusableAnswers(answers);
 if(refused)return json({error:refused},{status:422});
 try{
  const job=retry?retryNativePreparation({bookingId,studentId,teacherId}):
   bindNativePreparation({bookingId,studentId,request:answers.request,priorKnowledge:answers.priorKnowledge});
  queueNativeLessonWork();return json({job},{headers:{'Cache-Control':'private, no-store'}});
 }
 catch{return json({error:'מצב השיעור או פרטי ההזמנה אינם מאפשרים הכנה כעת.'},{status:409});}
};
