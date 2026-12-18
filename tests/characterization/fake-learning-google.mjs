/** Test preload only; production has no fake-provider switch. */
import {existsSync,readFileSync} from 'node:fs';
import {workspaceFixture} from '../learning-workspace-fixture.mjs';
import {workspaceTables,workspaceHeader} from '../../src/lib/learning/workspace.ts';
import {learningFiles} from '../../src/lib/server/learning-google.ts';
import {provider} from '../central-drive-fixture.mjs';
import {blobMarker} from '../../src/lib/server/central-drive/api.ts';
const central=provider();
let disabledDrive=false;
/** Files a test puts in Drive, as a person would: FAKE_DRIVE_FILES names a JSON list that is read again before every Drive call. */
function handPlacedFiles(){
 const path=process.env.FAKE_DRIVE_FILES;
 if(!path||!existsSync(path))return;
 for(const {text,role,sha256,...file} of JSON.parse(readFileSync(path,'utf8'))){
  const content=Buffer.from(text),folder=[...central.files.values()].find(f=>f.appProperties?.meaCentralScope);
  if(!folder)continue;
  central.files.set(file.id,{...file,mimeType:'application/json',size:String(content.length),content,owners:folder.owners,permissions:[{type:'user'}],
   appProperties:{meaCentralScope:folder.appProperties.meaCentralScope,meaCentralKey:blobMarker({role,mimeType:'application/json',sha256})}});
 }
}

export async function fakeLearningGoogle(url,init){
 if(url.hostname==='docs.googleapis.com'&&url.pathname==='/v1/documents/report-synthetic-homework'){
  return {documentId:'report-synthetic-homework',revisionId:'1',body:{content:[]}};
 }
 if(process.env.LEARNING_GOOGLE_CLIENT_ID!=='synthetic-learning-client')return null;
 const workspace=JSON.parse(readFileSync(process.env.LEARNING_GOOGLE_WORKSPACE_FILE,'utf8'));
 handPlacedFiles();
 if(url.pathname.startsWith('/drive/v3/files/')&&url.searchParams.get('alt')==='media'){
  const file=central.files.get(url.pathname.split('/').at(-1));
  return file?.content?new Response(file.content):Response.json({},{status:404});
 }
 if(url.hostname==='oauth2.googleapis.com'&&url.pathname==='/token'){
  const form=new URLSearchParams(String(init.body??''));
  if(form.get('client_id')!=='synthetic-learning-client')return null;
  if(form.get('grant_type')==='authorization_code')disabledDrive=form.get('code')==='learning.api-disabled';
  return {access_token:'fake-learning-access',refresh_token:'fake-learning-refresh',scope:'https://www.googleapis.com/auth/drive.file'};
 }
 if(url.pathname==='/drive/v3/about'&&process.env.FAKE_LEARNING_ABOUT_FAILS&&existsSync(process.env.FAKE_LEARNING_ABOUT_FAILS))return Response.json({error:{message:'access revoked'}},{status:403});
 if(url.pathname==='/drive/v3/about')return disabledDrive?Response.json({error:{message:'private-provider-detail',details:[{reason:'SERVICE_DISABLED',metadata:{service:'drive.googleapis.com'}}]}},{status:403}):{user:{emailAddress:workspace.ownerEmail}};
 if(url.pathname.startsWith('/drive/v3/files/')){
  const id=url.pathname.split('/').at(-1);
  if (id === 'report-synthetic-slides' && process.env.FAKE_REPORT_SLIDES_PORT) {
   const response = await fetch('http://127.0.0.1:' + process.env.FAKE_REPORT_SLIDES_PORT);
   return response.json();
  }
  if (id === 'report-synthetic-slides' && process.env.FAKE_REPORT_SLIDES_FILE) {
   return JSON.parse(readFileSync(process.env.FAKE_REPORT_SLIDES_FILE, 'utf8'));
  }
  const file=learningFiles(workspace).find(f=>f.id===id);
  if(file)return {id:file.id,mimeType:file.type,parents:file.parent?[file.parent]:[],owners:[{emailAddress:workspace.ownerEmail}],permissions:[{type:'user'}],trashed:false};
  return central.fetch(url,init);
 }
 if(url.pathname==='/drive/v3/files'||url.pathname.startsWith('/upload/drive/v3/files'))return central.fetch(url,init);
 if(url.hostname!=='sheets.googleapis.com')return null;
 if(url.pathname.endsWith('/values:batchGet')){
  const fixture=workspaceFixture(),grids=Object.fromEntries(Object.entries(workspaceTables).map(([name,cols])=>[name,[cols.map(workspaceHeader),...fixture[name].map(row=>cols.map(col=>row[col.key]??''))]]));
  grids.Config=[['key','value'],['schema_version','1'],['owner_email',workspace.ownerEmail],['project_folder_id',workspace.projectFolderId],['learning_folder_id',workspace.learningFolderId],['spreadsheet_id',workspace.spreadsheetId]];
  return {valueRanges:url.searchParams.getAll('ranges').map(range=>({range,values:grids[range.split('!')[0].replaceAll("'",'')]}))};
 }
 if(!url.pathname.includes(workspace.spreadsheetId))return central.fetch(url,init);
 return {spreadsheetId:workspace.spreadsheetId,properties:{timeZone:'Etc/UTC'},sheets:Object.entries({...workspaceTables,Config:[]}).map(([title,cols],index)=>({properties:{sheetId:index+1,title,gridProperties:{rowCount:100,columnCount:title==='Config'?2:cols.length}}}))};
}
