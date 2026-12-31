import assert from 'node:assert/strict';
import {api,tokenFor} from './auth.mjs';

// Only the disposable PostgREST instance used by data-integrity/run.sh.
const sessionId=process.argv[2];
const expected=Number(process.argv[3]??0);
const samples=Number(process.env.DI_REPEATS??3);
assert.match(sessionId??'',/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
assert.ok(Number.isInteger(expected)&&expected>=0&&expected<=1);
assert.ok(Number.isInteger(samples)&&samples>=1);
const roomFilter='in.(診間 1,診間1,room_1)';
const queries=[
  ['original','examinations',{'select':'*,participants!inner(session_id)',
    'participants.session_id':`eq.${sessionId}`,'room_id':roomFilter,'status':'eq.in_progress'}],
  ['session-first','participants',{'select':'examinations!inner(*)',
    'session_id':`eq.${sessionId}`,'examinations.room_id':roomFilter,'examinations.status':'eq.in_progress','limit':'2'}],
];
for(let sample=1;sample<=samples;sample++){
  for(const[label,table,filters]of sample%2?queries:[...queries].reverse()){
    const url=new URL(`${api}/${table}`);
    url.search=new URLSearchParams(filters).toString();
    const start=performance.now();
    const response=await fetch(url,{headers:{Authorization:`Bearer ${tokenFor(4)}`}});
    const headersMs=Math.round(performance.now()-start);
    const body=await response.json();
    const rows=Array.isArray(body)?label==='session-first'?body.flatMap(person=>person.examinations):body:null;
    console.log(JSON.stringify({sample,label,status:response.status,headersMs,ms:Math.round(performance.now()-start),
      rows:rows?.length??null,code:response.ok?undefined:body.code}));
    if(response.ok||label==='session-first'){
      assert.ok(response.ok);
      assert.equal(rows?.length,expected);
    }else{
      assert.equal(body.code,'57014');
    }
  }
}
