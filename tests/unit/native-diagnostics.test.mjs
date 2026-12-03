import {test} from 'node:test';
import assert from 'node:assert/strict';
import {traceNative} from '../../src/lib/server/native-learning/diagnostics.ts';
test('diagnostics reject private code-like text and unsafe sqlite numbers',()=>{
 const events=[],warn=console.warn;console.warn=(_label,json)=>events.push(JSON.parse(json));
 try{
  traceNative('drain','failed',{error:{kind:'native_player_PRIVATE_CANARY',code:'PRIVATE_CODE',message:'PRIVATE_MESSAGE',errcode:'5',stack:'PRIVATE_STACK',path:'/PRIVATE_PATH'},candidateHash:'PRIVATE_HASH',attempt:NaN});
  traceNative('failure-persistence','throw',{error:{kind:'engine-auth',errcode:5},secondaryError:{code:'ERR_SQLITE_ERROR',errcode:10},candidateHash:'a'.repeat(64),attempt:1});
  assert.deepEqual(events[0],{time:events[0].time,phase:'drain',outcome:'failed',code:'unknown',sqliteCode:null});
  assert.equal(events[1].code,'engine-auth');assert.equal(events[1].sqliteCode,5);assert.equal(events[1].secondaryCode,'ERR_SQLITE_ERROR');assert.equal(events[1].secondarySqliteCode,10);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
 }finally{console.warn=warn;}
});

test('diagnostics never throw or read message getters even when extraction or the logger fails',()=>{
 const warn=console.warn;let messages=0;
 try{
  console.warn=()=>{};
  for(const key of ['kind','code','message','errcode']){
   const error=Object.defineProperty({},key,{get(){if(key==='message')messages++;throw Error('PRIVATE_GETTER');}});
   assert.doesNotThrow(()=>traceNative('review','failed',{error}));
  }
  assert.equal(messages,0,'diagnostics must not inspect free-form error messages');
  assert.doesNotThrow(()=>traceNative('review','failed',Object.defineProperty({},'error',{get(){throw Error('PRIVATE_INPUT');}})));
  console.warn=()=>{throw Error('PRIVATE_LOGGER');};
  assert.doesNotThrow(()=>traceNative('review','completed'));
 }finally{console.warn=warn;}
});

test('changing getters cannot substitute private values after validation',()=>{
 const events=[],warn=console.warn;let reads=0;
 console.warn=(_label,json)=>events.push(JSON.parse(json));
 try{
  traceNative('review','completed',{get candidateHash(){return ++reads<=2?'a'.repeat(64):'/PRIVATE_PATH/cookie-PRIVATE_ID';}});
  assert.equal(reads,1,'capture optional values once');
  assert.equal(events[0].candidateHash,'a'.repeat(64));
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
 }finally{console.warn=warn;}
});

test('changing error input getters cannot substitute private values after capture',()=>{
 const events=[],warn=console.warn;let reads=0;
 console.warn=(_label,json)=>events.push(JSON.parse(json));
 try{
  traceNative('review','completed',{get error(){return ++reads===1?{kind:'engine-auth'}:{kind:'/PRIVATE_PATH/cookie-PRIVATE_ID'};}});
  assert.equal(reads,1,'capture optional values once');
  assert.equal(events[0].code,'engine-auth');
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
 }finally{console.warn=warn;}
});
