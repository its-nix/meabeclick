import {json} from '@sveltejs/kit';
import { canAccessBooking } from '$server/tutor-scope.ts';
import {apiAuthDenied,ownerDenied} from '$server/auth.ts';
import {previewAction} from '$server/visual-pilot.ts';
import {nativeActivitySource} from '$server/native-learning/activities.ts';
import {practiceActivityRef,practiceActivitySource} from '$server/native-learning/coverage-practice.ts';
import type {RequestHandler} from './$types';
export const POST:RequestHandler=async event=>{
 const denied=apiAuthDenied(event);if(denied)return denied;
 const headers={'Cache-Control':'private, no-store'};
 const id=event.params.bookingId,practice=practiceActivityRef(id),bookingId=practice?.bookingId??Number(id);
 if(id==='sample'){const forbidden=ownerDenied(event);if(forbidden)return forbidden;}
 const pilot=id==='sample'||canAccessBooking(event.locals.tutor!,bookingId)?(practice?practiceActivitySource(bookingId,practice.releaseId,practice.version):nativeActivitySource(id)):null;
 if(!pilot)return json({error:'חומרי השיעור אינם זמינים'},{status:id==='sample'?503:404,headers});
 let data;try{const raw=await event.request.text();if(raw.length>12000)throw Error();data=JSON.parse(raw);}catch{return json({error:'בקשה לא תקינה'},{status:400,headers});}
 if(id!=='sample'&&!canAccessBooking(event.locals.tutor!,bookingId))return json({error:'חומרי השיעור אינם זמינים'},{status:404,headers});
 if(!data||typeof data!=='object'||data.version!==pilot.version||(practice&&!practiceActivitySource(bookingId,practice.releaseId,practice.version)))return json({error:'הגרסה התחלפה. פתחו מחדש את התרגול.'},{status:409,headers});
 const task=[...pilot.bundle.tasks,...pilot.bundle.homework,...pilot.bundle.games.flatMap(g=>g.rounds)].find(t=>t.id===data.taskId);
 if(!task)return json({error:'המשימה לא נמצאה'},{status:404,headers});
 try{return json(previewAction(event.cookies.get('mea_visual_preview')??'',pilot.version,task,data.action,data.input,data.eventId),{headers});}
 catch(e){const message=e instanceof Error?e.message:'';return json({error:/attempt/.test(message)?'נסו קודם בעצמכם, ואז אפשר לבקש עזרה.':/stale|limit/.test(message)?'תצוגת הבדיקה התחדשה. טענו את הדף מחדש.':'בדקו את התשובה והגבולות שהקלדתם.'},{status:/stale|limit|attempt/.test(message)?409:400,headers});}
};
