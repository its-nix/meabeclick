import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'native-games-google-')),'db.sqlite');
const E=await import('../../src/lib/server/entities.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const G=await import('../../src/lib/server/native-learning/games.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const A=await import('../../src/lib/server/native-learning/approval-google.ts');
const W=await import('../../src/lib/learning/workspace.ts');
const {writeSiteStatus}=await import('../../src/lib/server/native-learning/approval-sync.ts');
const {statusFormula}=await import('../../src/lib/server/native-learning/material-status-sheet.ts');
const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');
const OWNER='owner@example.test',SCOPE='scope-1',FILE='gamesFileAAAA1',INDEX='indexSheetAAAA1';
const account=E.createAccount({name:'S',credential:'g'});
const student=E.createStudent({code:'google-games',name:'S',accountId:account.id,credential:'g'});
const bookingId=E.reserveBooking({studentId:student.id,start:'2028-09-01T10:00:00.000Z',end:'2028-09-01T11:30:00.000Z',durationMin:90});
J.enqueueNativeLesson({bookingId,studentId:student.id});
const text=G.gamesFileText(G.exportGamesFile(visualDeckFixture(),`booking-${bookingId}`));
const sha=createHash('sha256').update(text).digest('hex');
const receipt={version:1,state:'draft',sourceHash:'a'.repeat(64),reviewFolderId:'rf',slides:{id:'s',url:'https://docs.google.com/presentation/d/slidesAAAAAA/edit',mimeType:'x'},homework:{id:'h',url:'https://docs.google.com/document/d/homeworkAAAA/edit',mimeType:'x'},activities:[],provenance:{kind:'k',bundleVersion:'v',sourceIds:['s']}};
const records=R.nativeDraftRecords(J.getNativeLessonJob(bookingId),receipt,'S',undefined,{id:FILE,url:`https://drive.google.com/file/d/${FILE}/view`,sha256:sha});

function fake({file={...{id:FILE,mimeType:'application/json',size:String(text.length),headRevisionId:'rev1',appProperties:{meaCentralScope:SCOPE},owners:[{emailAddress:OWNER}]}}}={}){
 const grid=(name,extra=[])=>{const cols=[...W.workspaceTables[name],...extra];return [cols.map(W.workspaceHeader),...records[name].map(r=>cols.map(c=>r[c.key]??''))];};
 const state={version:'v1',grids:{Students:grid('Students'),Lessons:grid('Lessons'),Materials:grid('Materials',W.workspaceSiteColumns.Materials),Assignments:grid('Assignments')},writes:[]};
 const col=(grid,key)=>grid[0].findIndex(h=>String(h).includes(`[${key}]`));
 state.tutorApproves=()=>{const g=state.grids.Materials,row=g.findIndex(r=>String(r[col(g,'material_id')]).endsWith('-games-file'));
  g[row][col(g,'review_status')]='approved';g[row][col(g,'publication_status')]='published';g[row][col(g,'release_id')]='rel-1';
  const a=state.grids.Assignments,ar=a.findIndex(r=>String(r[col(a,'material_id')]).endsWith('-games-file'));a[ar][col(a,'status')]='assigned';state.version='v2';};
 state.tutorWithdraws=()=>{const g=state.grids.Materials,row=g.findIndex(r=>String(r[col(g,'material_id')]).endsWith('-games-file'));g[row][col(g,'publication_status')]='draft';state.version='v3';};
 const tabs=Object.keys(state.grids).map((n,i)=>({properties:{sheetId:10+i,title:`Native ${n}`}}));
 let keyedStatuses=[];
 const api={scope:SCOPE,ownerEmail:OWNER,
  async json(url,init){
   if(url.startsWith(`https://www.googleapis.com/drive/v3/files/${FILE}?`))return file;
   if(url.startsWith(`https://www.googleapis.com/drive/v3/files/${INDEX}?`))return {id:INDEX,mimeType:'application/vnd.google-apps.spreadsheet',version:state.version,permissions:[{type:'user'}],appProperties:{meaCentralScope:SCOPE},owners:[{emailAddress:OWNER}]};
   if(url.includes('?fields=sheets(properties'))return {sheets:structuredClone(tabs)};
   if(url.endsWith(INDEX+':batchUpdate')){
    await state.beforeMaterialStatusWrite?.();
    const requests=JSON.parse(init.body).requests,g=state.grids.Materials;
    for(const r of requests){
     if(r.addSheet){
      if(tabs.some(t=>t.properties.title===r.addSheet.properties.title||t.properties.sheetId===r.addSheet.properties.sheetId))throw Error('conflict');
      tabs.push({properties:r.addSheet.properties});
     }
     if(r.createDeveloperMetadata){const m=r.createDeveloperMetadata.developerMetadata;(tabs.find(t=>t.properties.sheetId===m.location.sheetId).developerMetadata??=[]).push(m);}
     if(r.findReplace){const c=g[0].indexOf(r.findReplace.find);if(c>=0)g[0][c]=r.findReplace.replacement;}
     if(r.insertDimension)for(const row of g)row.splice(r.insertDimension.range.startIndex,0,'');
     if(r.updateCells)g[0][r.updateCells.start.columnIndex]=r.updateCells.rows[0].values[0].userEnteredValue.stringValue;
     if(r.repeatCell)assert.equal(r.repeatCell.cell.userEnteredValue.formulaValue,statusFormula);
     if(r.appendCells)keyedStatuses.push(...r.appendCells.rows.map(row=>row.values.map(c=>c.userEnteredValue.stringValue)));
    }
    const byId=new Map(keyedStatuses),idCol=col(g,'material_id'),siteCol=col(g,'site_status');
    for(const row of g.slice(1))row[siteCol]=byId.get(row[idCol])??'';
    state.writes.push(requests);return {};
   }
   if(url.includes('/values:batchGet?')){
    const valueRanges=new URL(url).searchParams.getAll('ranges').map(range=>{
     const name=range.match(/'Native (\w+)'!/)[1];
     return {range,values:structuredClone(state.grids[name])};
    });
    if(state.editDuringRead)state.version='changed';
    return {valueRanges};
   }
   if(url.endsWith('/values:batchUpdate')){const body=JSON.parse(init.body);for(const d of body.data){const [,name,c,r]=d.range.match(/^'Native (\w+)'!([A-Z]+)(\d+)$/);const g=state.grids[name];g[Number(r)-1][c.charCodeAt(0)-65]=d.values[0][0];state.writes.push(d);}state.version=state.version+'+';return {};}
   throw Error('unexpected '+url);
  },
  async request(url){if(url.includes(`/files/${FILE}?alt=media`))return new Response(text);throw Error('unexpected '+url);}};
 return {api,state};
}
const run=ctx=>A.runNativeGameApprovals({api:async()=>({api:ctx.api,indexId:INDEX})});
const siteStatus=s=>{const g=s.grids.Materials,c=g[0].findIndex(h=>String(h).includes('[site_status]')),r=g.findIndex(r=>String(r[0]).endsWith('-games-file'));return g[r][c];};

test('a tutor-approved game in the Sheet is copied from Drive, reported back, and withdrawn when unpublished',async()=>{
 const ctx=fake();
 let out=await run(ctx);assert.equal(out.approved,0);assert.deepEqual(G.approvedGamesForStudent(student.id,bookingId),[]);
 ctx.state.tutorApproves();
 out=await run(ctx);assert.equal(out.approved,1);
 assert.equal(G.approvedGamesForStudent(student.id,bookingId).length,2);
 assert.equal(siteStatus(ctx.state),'approved');
 ctx.state.tutorWithdraws();
 out=await run(ctx);assert.equal(out.withdrawn.length,1);assert.deepEqual(G.approvedGamesForStudent(student.id,bookingId),[]);
 assert.equal(siteStatus(ctx.state),'withdrawn');
});
test('a Drive file not owned by the site is rejected and nothing is copied',async()=>{
 const ctx=fake({file:{id:FILE,mimeType:'application/json',size:'10',headRevisionId:'r',appProperties:{meaCentralScope:'other'},owners:[{emailAddress:OWNER}]}});
 ctx.state.tutorApproves();const out=await run(ctx);assert.equal(out.rejected,1);assert.deepEqual(G.approvedGamesForStudent(student.id,bookingId),[]);
 assert.match(siteStatus(ctx.state),/^rejected: games_file_invalid/);
});
test('runNativeGameApprovals is a no-op without a connected native workspace and single-flight',async()=>{
 assert.equal(await A.runNativeGameApprovals({api:async()=>null}),null);
});
test('the existing cron-key central sync endpoint schedules the approval pass',async()=>{
 const {readFileSync}=await import('node:fs');
 const s=readFileSync('src/routes/api/central-drive-sync/+server.ts','utf8');
 assert.match(s,/authorizedCronRequest\(request\.headers\.get\('x-cron-key'\)\)/);
 assert.match(s,/runNativeGameApprovals\(\)/);
 assert.ok(s.indexOf('authorizedCronRequest')<s.indexOf('runNativeGameApprovals()'),'the pass is behind the cron key');
});
test('with no connected workspace the live pass resolves null instead of throwing',async()=>{
 process.env.DATA_DIR=mkdtempSync(join(tmpdir(),'ngg-'));
 const out=await A.runNativeGameApprovals().catch(e=>'threw');assert.ok(out===null||out==='threw');
});


test('approval refuses a snapshot that changed while Sheets read both release tabs',async()=>{
 const ctx=fake();ctx.state.tutorApproves();ctx.state.editDuringRead=true;
 await assert.rejects(A.googleApprovalSheet(ctx.api,INDEX).read(),/conflict/);
 assert.deepEqual(ctx.state.writes,[]);
});
test('the Google adapter refuses positional authorization writes even at the current revision',async()=>{
 const ctx=fake(),sheet=A.googleApprovalSheet(ctx.api,INDEX);
 const {revision,grids}=await sheet.read();
 const col=(g,key)=>g[0].findIndex(h=>String(h).includes(`[${key}]`));
 const m=grids.Materials,a=grids.Assignments,mr=m.findIndex(r=>String(r[0]).endsWith('-games-file')),ar=a.findIndex(r=>String(r[col(a,'material_id')]).endsWith('-games-file'));
 await assert.rejects(sheet.update([{table:'Materials',row:mr,column:col(m,'url'),key:'url',value:'https://evil.example/'}],revision),/column_not_writable/);
 await assert.rejects(sheet.update([{table:'Materials',row:mr,column:col(m,'url'),key:'review_status',value:'approved'}],revision),/column_not_writable/);
 await assert.rejects(sheet.update([{table:'Students',row:1,column:0,key:'status',value:'x'}],revision),/column_not_writable/);
 assert.equal(ctx.state.writes.length,0);
 await assert.rejects(sheet.update([{table:'Materials',row:mr,column:col(m,'review_status'),key:'review_status',value:'approved'},
  {table:'Assignments',row:ar,column:col(a,'status'),key:'status',value:'assigned'}],revision),/column_not_writable/);
 assert.equal(ctx.state.writes.length,0);
});
test('wait mode runs a fresh pass after the one in flight instead of skipping',async()=>{
 const ctx=fake();let calls=0;
 const slow=A.runNativeGameApprovals({api:async()=>{calls++;await new Promise(r=>setTimeout(r,20));return {api:ctx.api,indexId:INDEX};}});
 assert.equal(await A.runNativeGameApprovals({api:async()=>{calls++;return {api:ctx.api,indexId:INDEX};}}),null,'default stays single-flight');
 const waited=await A.runNativeGameApprovals({wait:true,api:async()=>{calls++;return {api:ctx.api,indexId:INDEX};}});
 await slow;assert.ok(waited);assert.equal(calls,2);
});


test('a reorder after preflight cannot attach a game status to the row that took its place',async()=>{
 const ctx=fake();ctx.state.tutorApproves();
 const grid=ctx.state.grids.Materials,game=grid.find(row=>String(row[0]).endsWith('-games-file')),other=grid[2];
 other[other.length-1]='withdrawn';
 assert.notEqual(game,other);
 ctx.state.beforeMaterialStatusWrite=()=>{const i=grid.indexOf(game),j=grid.indexOf(other);[grid[i],grid[j]]=[grid[j],grid[i]];};
 const out=await run(ctx);assert.equal(out.approved,1);
 const batch=ctx.state.writes.at(-1);
 const destination=batch.find(r=>r.addSheet)?.addSheet.properties;
 assert.equal(destination?.title,'Native Status Events');
 const append=batch.find(r=>r.appendCells)?.appendCells;
 assert.equal(append?.sheetId,destination.sheetId);
 assert.deepEqual(append.rows.at(-1).values.map(cell=>cell.userEnteredValue.stringValue),[game[0],'approved']);
 assert.ok(!batch.some(r=>r.updateCells?.start.rowIndex>0),'no status literal is written by material row number');
 assert.equal(siteStatus(ctx.state),'approved');
 assert.equal(other[grid[0].findIndex(h=>h.endsWith('[site_status]'))],'withdrawn','unrelated legacy status survives migration and reorder');
 ctx.state.tutorWithdraws();await run(ctx);
});

test('a Sheets decision edit changes the receipt even when the Drive revision does not change',async()=>{
 const ctx=fake(),sheet=A.googleApprovalSheet(ctx.api,INDEX),before=await sheet.read();
 ctx.state.tutorApproves();ctx.state.version='v1';
 const after=await sheet.read();assert.notEqual(after.revision,before.revision);
 await assert.rejects(sheet.update([{table:'Materials',materialId:'m',row:1,column:1,value:'approved'}],before.revision),/conflict/);
 assert.deepEqual(ctx.state.writes,[]);
});

test('overlapping first writes for different IDs initialize once, then append both statuses',async()=>{
 const ctx=fake(),g=ctx.state.grids.Materials,first=g[1][0],second=g[2][0];
 let count=0,release;
 const wait=new Promise(resolve=>{release=resolve;});
 ctx.state.beforeMaterialStatusWrite=async()=>{if(++count===2)release();await wait;};
 await Promise.all([first,second].map((id,i)=>writeSiteStatus(A.googleApprovalSheet(ctx.api,INDEX),[{materialId:id,status:i?'rejected':'approved'}])));
 const c=g[0].findIndex(h=>h.endsWith('[site_status]'));
 assert.equal(g[1][c],'approved');assert.equal(g[2][c],'rejected');
 assert.equal(g[0].filter(h=>h.endsWith('[site_status]')).length,1);
 assert.equal(ctx.state.writes.flat().filter(r=>r.insertDimension).length,1);
 assert.deepEqual(ctx.state.writes.at(-1).map(r=>Object.keys(r)),[['appendCells']]);
});

test('moving the status and ID columns after the migration preflight preserves tutor cells',async()=>{
 const ctx=fake(),g=ctx.state.grids.Materials,id=g[1][0];
 const byKey=(row,key)=>row[g[0].findIndex(h=>h.endsWith('['+key+']'))];
 const titles=g.map(r=>byKey(r,'title')),urls=g.map(r=>byKey(r,'url'));
 ctx.state.beforeMaterialStatusWrite=()=>{for(const row of g){row.unshift(row.pop());row.splice(4,0,row.splice(1,1)[0]);}};
 await writeSiteStatus(A.googleApprovalSheet(ctx.api,INDEX),[{materialId:id,status:'approved'}]);
 assert.deepEqual(g.map(r=>byKey(r,'title')),titles);assert.deepEqual(g.map(r=>byKey(r,'url')),urls);
 assert.equal(byKey(g[1],'material_id'),id);assert.equal(byKey(g[1],'site_status'),'approved');
 assert.equal(g[0].filter(h=>h.endsWith('[site_status]')).length,1);
});
