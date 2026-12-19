import {json,error} from '$server/runtime-responses.ts';
import {requireOwner} from '$server/auth.ts';
import {centralLearningSync,SYNC_ERRORS} from '$server/central-drive/sync.ts';
import type {RequestHandler} from '$server/runtime-responses.ts';

export const GET:RequestHandler=event=>{
 requireOwner(event);event.setHeaders({'Cache-Control':'private, no-store'});
 return json(centralLearningSync().view());
};
export const POST:RequestHandler=async event=>{
 requireOwner(event);
 if(event.request.headers.get('origin')!==event.url.origin)error(403,'origin');
 event.setHeaders({'Cache-Control':'private, no-store'});
 let action:unknown;try{action=(await event.request.json()).action;}catch{error(400,'action');}
 if(!['sync','pause','resume'].includes(String(action)))error(400,'action');
 try{
  const sync=centralLearningSync();return json(action==='sync'?sync.queue():await sync.setEnabled(action==='resume'));
 }catch(e){const reason=e instanceof Error&&SYNC_ERRORS[e.message]?e.message:'google';return json({message:SYNC_ERRORS[reason]},{status:503});}
};
