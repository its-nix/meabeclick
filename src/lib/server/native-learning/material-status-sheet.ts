import type {WorkspaceCell} from '../../learning/workspace.ts';
import type {GoogleApi} from './approval-google.ts';

const title='Native Site Status';
const metadataKey='meaNativeRecords';
const materialTitle='Native Materials';

interface StatusCell {materialId:string;row:number;column:number;value:string}
interface Tab {properties:{sheetId:number;title:string};developerMetadata?:{metadataKey:string;metadataValue:string}[]}
const stringCell=(stringValue:string)=>({userEnteredValue:{stringValue}});
function columnName(index:number) {
 let name='';
 for(let n=index+1;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;
 return name;
}
const headerKey=(h:WorkspaceCell)=>String(h??'').trim().match(/\[([a-z][a-z0-9_]+)\]$/)?.[1]??String(h??'').trim();

/** Drive versions can lag Sheets edits. A lookup follows the row's current ID even
 * when a tutor sorts the register between the final read and Sheets' atomic write. */
export async function updateMaterialStatuses(api:GoogleApi,base:string,grid:WorkspaceCell[][],changes:StatusCell[]) {
 const keys=grid[0].map(headerKey),idCol=keys.indexOf('material_id'),siteCol=keys.indexOf('site_status');
 if(idCol<0||siteCol<0||keys.lastIndexOf('site_status')!==siteCol||keys.lastIndexOf('material_id')!==idCol)throw Error('site_status_unavailable');
 if(changes.some(c=>c.column!==siteCol||!c.materialId||String(grid[c.row]?.[idCol]??'').trim()!==c.materialId))throw Error('conflict');
 const meta=await api.json(`${base}?fields=sheets(properties(sheetId,title),developerMetadata)`);
 const tabs:Tab[]=meta.sheets,materials=tabs.find(t=>t.properties.title===materialTitle);
 if(!materials)throw Error('conflict');
 const marker=api.scope+':native-v1:SiteStatus',owned=tabs.filter(t=>t.developerMetadata?.some(m=>m.metadataKey===metadataKey&&m.metadataValue===marker));
 const table=tabs.find(t=>t.properties.title===title);
 if(owned.length!==(table?1:0)||table!==owned[0])throw Error('conflict');
 const usedIds=new Set(tabs.map(t=>t.properties.sheetId));
 let tableId=table?.properties.sheetId??1;
 if(!table)while(usedIds.has(tableId))tableId++;
 const requests:object[]=[],status=new Map<string,string>();
 if(table){
  const range=encodeURIComponent(`'${title}'!A:B`);
  const saved=await api.json(`${base}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`);
  for(const [key,value] of saved.values??[])if(key&&value)status.set(String(key),String(value));
 }else{
  requests.push({addSheet:{properties:{sheetId:tableId,title,hidden:true,gridProperties:{columnCount:2,rowCount:5001}}}},
   {createDeveloperMetadata:{developerMetadata:{metadataKey,metadataValue:marker,visibility:'DOCUMENT',location:{sheetId:tableId}}}});
  // Preserve previous releases' literal statuses when migrating the register.
  for(const row of grid.slice(1))if(row[idCol]&&row[siteCol])status.set(String(row[idCol]).trim(),String(row[siteCol]));
 }
 for(const c of changes)status.set(c.materialId,c.value);
 const activeIds=new Set(grid.slice(1).map(row=>String(row[idCol]??'').trim()));
 const rows=Array.from(status).filter(([id])=>activeIds.has(id)).map(([id,value])=>({values:[stringCell(id),stringCell(value)]}));
 requests.push({updateCells:{range:{sheetId:tableId,startColumnIndex:0,endColumnIndex:2},rows,fields:'userEnteredValue'}});
 const idColumn=columnName(idCol);
 const formulaValue=`=XLOOKUP(INDEX($${idColumn}:$${idColumn},ROW()),'${title}'!$A:$A,'${title}'!$B:$B,"",0)`;
 requests.push({repeatCell:{range:{sheetId:materials.properties.sheetId,startRowIndex:1,endRowIndex:grid.length,startColumnIndex:siteCol,endColumnIndex:siteCol+1},cell:{userEnteredValue:{formulaValue}},fields:'userEnteredValue'}});
 await api.json(base+':batchUpdate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})});
}
