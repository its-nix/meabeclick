import type {WorkspaceCell} from '../../learning/workspace.ts';
import type {GoogleApi} from './approval-google.ts';

const title='Native Status Events';
const materialTitle='Native Materials';
const metadataKey='meaNativeRecords';
export const legacyStatusHeader='סטטוס אתר קודם [legacy_site_status]';
export const statusFormula=`=IFERROR(LET(k,INDIRECT(ADDRESS(ROW(),IFNA(MATCH("material_id",$1:$1,0),MATCH("*[material_id]",$1:$1,0)),4)),IF(k="","",XLOOKUP(k,INDIRECT("'${title}'!A:A"),INDIRECT("'${title}'!B:B"),"",0,-1))),"")`;
export const statusColumnMarker=(scope:string)=>scope+':native-v2:StatusColumn';
export const columnKey=(h:unknown)=>String(h??'').trim().match(/\[([a-z][a-z0-9_]+)\]$/)?.[1]??String(h??'').trim();

interface StatusCell {materialId:string;row:number;column:number;value:string}
interface Tab {properties:{sheetId:number;title:string};developerMetadata?:{metadataKey:string;metadataValue:string}[]}
const stringCell=(stringValue:string)=>({userEnteredValue:{stringValue}});
const eventRow=(id:string,value:string)=>({values:[stringCell(id),stringCell(value)]});
const markerRequest=(sheetId:number,metadataValue:string)=>({createDeveloperMetadata:{developerMetadata:{
 metadataKey,metadataValue,visibility:'DOCUMENT',location:{sheetId},
}}});
const marked=(tab:Tab,value:string)=>tab.developerMetadata?.some(m=>m.metadataKey===metadataKey&&m.metadataValue===value);

/** Existing Sheets have literal statuses. Insert a new blank column before filling it, in
 * the same atomic Sheets batch. No preflight coordinate is used to overwrite a tutor cell.
 * The old column is retained as history. Its header is identified by value across row 1. */
function migrateLookupColumn(sheetId:number,siteCol:number,header:string,rowCount:number,scope:string) {
 const range={sheetId,dimension:'COLUMNS',startIndex:siteCol,endIndex:siteCol+1};
 return [
  {findReplace:{find:header,replacement:legacyStatusHeader,matchEntireCell:true,matchCase:true,
   range:{sheetId,startRowIndex:0,endRowIndex:1}}},
  {insertDimension:{range}},
  {updateCells:{start:{sheetId,rowIndex:0,columnIndex:siteCol},rows:[{values:[stringCell(header)]}],fields:'userEnteredValue'}},
  {repeatCell:{range:{sheetId,startRowIndex:1,endRowIndex:rowCount,startColumnIndex:siteCol,endColumnIndex:siteCol+1},
   cell:{userEnteredValue:{formulaValue:statusFormula}},fields:'userEnteredValue'}},
  markerRequest(sheetId,statusColumnMarker(scope)),
 ];
}

/** The latest event for each ID supplies its visible status. Independent writers always
 * append, so updating material A cannot replace material B's committed event. */
export async function updateMaterialStatuses(api:GoogleApi,base:string,grid:WorkspaceCell[][],changes:StatusCell[]) {
 const keys=grid[0].map(columnKey),idCol=keys.indexOf('material_id'),siteCol=keys.indexOf('site_status');
 if(idCol<0||siteCol<0||keys.lastIndexOf('site_status')!==siteCol||keys.lastIndexOf('material_id')!==idCol)throw Error('site_status_unavailable');
 if(changes.some(c=>c.column!==siteCol||!c.materialId||String(grid[c.row]?.[idCol]??'').trim()!==c.materialId))throw Error('conflict');
 const eventMarker=api.scope+':native-v2:StatusEvents';
 async function metadata(){
  const meta=await api.json(`${base}?fields=sheets(properties(sheetId,title),developerMetadata)`);
  const tabs:Tab[]=meta.sheets;
  const materials=tabs.find(t=>t.properties.title===materialTitle);
  if(!materials)throw Error('conflict');
  const owned=tabs.filter(t=>marked(t,eventMarker)),events=tabs.find(t=>t.properties.title===title);
  if(owned.length!==(events?1:0)||events!==owned[0]||events&&!marked(materials,statusColumnMarker(api.scope)))throw Error('conflict');
  return {tabs,materials,events};
 }
 const batch=(requests:object[])=>api.json(base+':batchUpdate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})});
 const rows=changes.map(c=>eventRow(c.materialId,c.value));
 const append=(sheetId:number,eventRows:typeof rows)=>({appendCells:{sheetId,rows:eventRows,fields:'userEnteredValue'}});
 const {tabs,materials,events}=await metadata();
 if(events){await batch([append(events.properties.sheetId,rows)]);return;}
 const usedIds=new Set(tabs.map(t=>t.properties.sheetId));
 let sheetId=1;
 while(usedIds.has(sheetId))sheetId++;
 const requests:object[]=[
  {addSheet:{properties:{sheetId,title,hidden:true,gridProperties:{columnCount:2,rowCount:1000}}}},
  markerRequest(sheetId,eventMarker),
 ];
 const seed=grid.slice(1).filter(row=>row[idCol]&&row[siteCol]).map(row=>eventRow(String(row[idCol]).trim(),String(row[siteCol])));
 if(!marked(materials,statusColumnMarker(api.scope))){
  requests.push(...migrateLookupColumn(materials.properties.sheetId,siteCol,String(grid[0][siteCol]),grid.length,api.scope));
 }
 requests.push(append(sheetId,[...seed,...rows]));
 try{await batch(requests);}
 catch(error){
  // Another writer may have atomically created the uniquely named event tab. Retry
  // just our events. Replaying an identical event also covers an ambiguous response.
  const winner=(await metadata()).events;
  if(!winner)throw error;
  await batch([append(winner.properties.sheetId,rows)]);
 }
}
