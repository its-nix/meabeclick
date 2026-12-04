import {createHash} from 'node:crypto';
import {readFeedbackSnapshot,FEEDBACK_DOC,type FeedbackGoogleApi} from '../learning-feedback/google.ts';

export interface HomeworkApproval {docId:string;revision:string;contentHash:string;token:string}
export async function readHomeworkApproval(docId:string,api?:FeedbackGoogleApi):Promise<HomeworkApproval>{
 if(!api){
  const {learningService}=await import('../learning-google.ts');
  const {centralDriveApi}=await import('../central-drive/api.ts');
  api=centralDriveApi({access:learningService().syncAccess(),checkpoint:{read:()=>null,write:()=>{}}});
 }
 const snapshot=await readFeedbackSnapshot(api,docId,FEEDBACK_DOC);
 const {revision,contentHash}=snapshot;
 return {docId,revision,contentHash,token:createHash('sha256').update(JSON.stringify([docId,revision,contentHash])).digest('hex')};
}
export function sameHomeworkApproval(a:HomeworkApproval,b:HomeworkApproval){
 return a.docId===b.docId&&a.revision===b.revision&&a.contentHash===b.contentHash&&a.token===b.token;
}
