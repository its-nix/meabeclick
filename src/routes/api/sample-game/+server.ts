import {json} from '$server/runtime-responses.ts';
import {ensureSampleSession,SAMPLE_VERSION,sampleGameAction,SampleGameError} from '$server/native-learning/public-sample.ts';
import type {RequestHandler} from '$server/runtime-responses.ts';

const headers={'Cache-Control':'private, no-store'};

/** Opens the anonymous grading session from the public Next.js quiz. */
export const GET:RequestHandler=({cookies,url})=>{
 const id=ensureSampleSession(cookies.get('mea_sample_game'));
 cookies.set('mea_sample_game',id,{path:'/',httpOnly:true,secure:url.protocol==='https:',sameSite:'lax',maxAge:60*60});
 return json({version:SAMPLE_VERSION},{headers});
};

/** Grades one sample-game action on the server; nothing is stored. */
export const POST:RequestHandler=async({cookies,request})=>{
 const id=cookies.get('mea_sample_game');
 if(!id)return json({error:'טענו את הדף מחדש.'},{status:409,headers});
 let body:unknown;try{const raw=await request.text();if(raw.length>4000)throw Error();body=JSON.parse(raw);}catch{return json({error:'בקשה לא תקינה'},{status:400,headers});}
 try{return json(sampleGameAction(id,body),{headers});}
 catch(e){if(e instanceof SampleGameError)return json({error:e.message},{status:e.status,headers});throw e;}
};
