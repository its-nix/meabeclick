import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readHomeworkApproval,sameHomeworkApproval} from '../../src/lib/server/native-learning/homework-approval.ts';
const docId='homeworkApprovalDoc';
const api=value=>({scope:'synthetic',privateFolder:async()=>{},json:async url=>{
 assert.match(url,/docs\.googleapis\.com\/v1\/documents\/homeworkApprovalDoc\?includeTabsContent=true$/);
 return value;
}});
const doc=(revision,text='Question A')=>({documentId:docId,revisionId:revision,body:{content:[{startIndex:1,endIndex:text.length+1,paragraph:{elements:[{startIndex:1,endIndex:text.length+1,textRun:{content:text}}]}}]}});
test('editable Doc revision and actual content, independently of export sourceHash, bind the approval',async()=>{
 const a=await readHomeworkApproval(docId,api(doc('revision-1')));
 const metadataOnlyEdit=await readHomeworkApproval(docId,api(doc('revision-2')));
 const questionEdit=await readHomeworkApproval(docId,api(doc('revision-3','Untaught question B')));
 assert.equal(a.contentHash,metadataOnlyEdit.contentHash);
 assert.notEqual(a.token,metadataOnlyEdit.token);
 assert.notEqual(a.contentHash,questionEdit.contentHash);
 assert.equal(sameHomeworkApproval(a,questionEdit),false);
 assert.equal(sameHomeworkApproval(a,await readHomeworkApproval(docId,api(doc('revision-1')))),true);
});
test('a Doc without a real revision or with the wrong identity cannot supply approval evidence',async()=>{
 await assert.rejects(()=>readHomeworkApproval(docId,api(doc(undefined))),/source_limit/);
 await assert.rejects(()=>readHomeworkApproval(docId,api({...doc('revision-1'),documentId:'foreignDocAAAA'})),/google_response/);
});
