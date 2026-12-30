import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {api,tokenFor} from './auth.mjs';
const repo=resolve(process.argv[2]??'.'), phase=process.argv[3]??'head', repeats=Number(process.env.DI_REPEATS??10);
const xlsxRepeats=Number(process.env.DI_XLSX_REPEATS??Math.min(3,repeats));
const endpoint=process.env.DI_API??api;
if(!/^http:\/\/127\.0\.0\.1:319[78]$/.test(endpoint))throw new Error('Isolated API only');
if(!['base','head'].includes(phase)||!Number.isInteger(repeats)||repeats<1)throw new Error('Invalid benchmark options');
const require=createRequire(repo+'/package.json');
const esbuild=require('esbuild');
const {createClient}=require('@supabase/supabase-js');
const built=resolve(repo,`node_modules/.cache/data-integrity-bench-${process.pid}.mjs`);
await mkdir(resolve(built,'..'),{recursive:true});
const bundle=await esbuild.build({stdin:{contents:`
export {listParticipants,uploadPreparedSchedule,importSchedule} from './src/features/schedule/service';
export {listSessions} from './src/features/sessions/service';
export {listExaminations} from './src/features/examination/service';
export {getStandardWaitingQueue} from './src/features/workflow/service';
export {cleanupSummary} from './src/features/cleanup/summary';
export {buildUltrasoundWorkbook,buildCheckinWorkbook} from './src/features/export/sessionExport';
`,resolveDir:repo},bundle:true,platform:'node',format:'esm',write:false,external:['xlsx'],plugins:[{name:'isolation',setup(b){b.onResolve({filter:/\/lib\/supabase$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function requireSupabase(){return globalThis.auditClient}'}));}}]});
await writeFile(built,bundle.outputFiles[0].contents);
const svc=await import(pathToFileURL(built));
await unlink(built);
const {utils,write,read}=require('xlsx');
const sqlTruth=process.env.DI_TRUTH?new Map((await readFile(process.env.DI_TRUTH,'utf8')).trim().split('\n').map(l=>{const v=JSON.parse(l);return [v.label,v];})):null;
function verify(label,key,rows){
 if(!sqlTruth)return;
 const expected=sqlTruth.get(label)[key];
 // Report the actual count for truncated baselines without printing rows.
 if(phase==='base'&&rows.length!==expected.length)return;
 assert.deepEqual(rows,expected);
}
function verifyRoster(label,people){
 const rows=people.map(person=>[person.id,person.employeeNo,person.status]);
 if(phase==='base'&&sqlTruth){
  const byId=(left,right)=>left[0].localeCompare(right[0]);
  const expected=sqlTruth.get(label).participants;
  if(rows.length===expected.length)assert.deepEqual(rows.slice().sort(byId),expected.slice().sort(byId));
  return;
 }
 verify(label,'participants',rows);
}
let http=[];
let failParticipantPage=false;
const headers={Authorization:'Bearer '+tokenFor(1)};
const measuredFetch=async(input,init)=>{
 const url=new URL(input);const path=url.pathname.replace('/rest/v1','')+url.search;
 const item={path:Buffer.byteLength(path),method:init?.method??'GET',bytes:0,headers:0};http.push(item);
 let response;const started=performance.now();
 try{
  const fetched=await fetch(endpoint+path,{...init,signal:init?.signal??AbortSignal.timeout(8000)});
  response=failParticipantPage&&url.pathname.endsWith('/participants')&&Number(url.searchParams.get('offset'))>0
    ? new Response(JSON.stringify({code:'DI_FIXTURE',message:'Synthetic second page failure'}),{status:503,headers:{'content-type':'application/json'}})
    : fetched;
  if(response!==fetched)await fetched.body?.cancel();
  item.status=response.status;item.range=response.headers.get('content-range');
  item.headersMs=Math.round(performance.now()-started);
  item.headers=[...response.headers].reduce((n,[key,val])=>n+key.length+val.length+4,0);
  item.bytes=(await response.clone().arrayBuffer()).byteLength;
 }catch(error){item.error=error.cause?.code??error.name;throw error;}
 finally{item.ms=performance.now()-started;}
 return response;
};
globalThis.auditClient=createClient(endpoint,'loopback-fixture',{auth:{persistSession:false,autoRefreshToken:false},global:{headers,fetch:measuredFetch},db:{retry:false}});
const lookup=async(label)=>{const query=new URL(endpoint+'/health_sessions');query.searchParams.set('company_name','eq.合成驗收 '+label);const rows=await fetch(query,{headers}).then(r=>r.json());return {id:rows[0].id,companyName:rows[0].company_name,sessionDate:rows[0].session_date,workflowMode:rows[0].workflow_mode};};
const xlsxRows=(book,sheet)=>{const decoded=read(write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});return Math.max(0,utils.decode_range(decoded.Sheets[sheet]['!ref']??'A1').e.r);};
const scenarios=[
 ['p0',0],['p1',1],['p200',200],['p249',249],['p250',250],['p251',251],['p400',400],['p499',499],['p500',500],['p600',600],['p999',999],['p1000',1000],['p1001',1001],['p1500',1500],['p2000',2000],['p2001',2001],['p3000',3000],
 ['q0',0],['q200',200],['q249',249],['q250',250],['q251',251],['q400',400],['q999',999],['q1000',1000],['q1001',1001],['q1500',1500],['q2001',2001]
];
const groups=process.env.DI_GROUPS?.split(',')??['people','queue','exam','sessions','xlsx','checks'];
const stats=(samples)=>{const values=[...samples].sort((a,b)=>a-b);const percentile=p=>Math.round(values[Math.max(0,Math.ceil(values.length*p)-1)]??0);return {min:percentile(0),median:percentile(.5),p95:values.length>=20?percentile(.95):null,max:percentile(1)};};
let failures=0;
async function run(label,wanted,func,count=repeats,warmup=true){
 const all=[];let first;
 for(let i=warmup?-1:0;i<count;i++){
  http=[];const start=performance.now();const record={};
  try{const value=await func();Object.assign(record,typeof value==='number'?{actual:value}:value);}catch(error){record.error=error.code||error.message?.split('\n')[0]?.slice(0,100)||'request failed';}
  record.ms=performance.now()-start;record.http=http;
  if(i>=0)all.push(record);else first=record;
  if(phase==='base'&&record.error&&count>4&&i>=3)break;
 }
 if(all.some(result=>result.actual!==wanted))failures++;
 const samples=process.env.DI_RAW==='1'?{first,observations:all}:{};
 console.log(JSON.stringify({label,wanted,samples:all.length,status:all.map(x=>x.actual===wanted?'PASS':x.error?'ERROR':'FAIL'),actual:[...new Set(all.map(x=>x.actual??null))],error:[...new Set(all.flatMap(x=>[...x.http.map(h=>h.error),x.error].filter(Boolean)))],ms:stats(all.map(x=>x.ms)),requests:[...new Set(all.map(x=>x.http.length))],payload:Math.max(0,...all.map(x=>x.http.reduce((n,h)=>n+h.bytes,0))),maxUrl:Math.max(0,...all.flatMap(x=>x.http.map(h=>h.path))),maxHeaders:Math.max(0,...all.flatMap(x=>x.http.map(h=>h.headers))),evidence:all[0]&&Object.fromEntries(Object.entries(all[0]).filter(([key])=>!['http','ms','actual','error'].includes(key))),...samples}));
}
const included=new Set(process.env.DI_LABELS?.split(',')??[]);
const include=label=>!included.size||included.has(label);
const focused=new Set(['p200','p400','p999','p1000','p1001','p1500','q200','q400','q1500']);
for(const [label,n] of scenarios){
 if(!include(label))continue;
 const queue=label.startsWith('q');
 if(!groups.includes(queue?'queue':'people'))continue;
 const session=await lookup(label);
 await run(label,n,async()=>{
  if(queue){const map=await svc.getStandardWaitingQueue(session.id);verify(label,'queue',[...map]);return {actual:map.size,last:[...map.values()].at(-1)??0};}
  const p=await svc.listParticipants(session.id);verifyRoster(label,p);return {actual:p.length,tail:!n||p.some(x=>x.employeeNo==='ZZTAIL'+label.toUpperCase()),summary:svc.cleanupSummary(p)};
 },focused.has(label)?repeats:1);
}
if(groups.includes('sessions')&&include('sessions'))await run('sessions',Number(process.env.DI_SESSION_TOTAL??2001),async()=>{
 const sessions=await svc.listSessions();
 const fixture=sessions.filter(x=>x.companyName.startsWith('合成'));
 verify('sessions','sessions',fixture.map(x=>x.id));
 return {actual:fixture.length,old:fixture.filter(x=>x.sessionDate==='2000-01-01').length};
});
const examinations=[['p0',0],['p1',12],['p200',200],['p249',249],['p250',250],['p251',251],['p400',400],['p400x3',1200],['p499',1000],['p600',1200],['p999',999],['p1000',1000],['p1001',1001],['p2001',2001]];
for(const [label,n] of examinations)if(groups.includes('exam')&&include('exam-'+label)){
 const session=await lookup(label);
 const p=await svc.listParticipants(session.id);
 const exam=()=>svc.listExaminations(p.map(x=>x.id));
 await run('exam-'+label,n,async()=>{
  const e=await exam();const actual=e.map(x=>[x.id,x.participantId,x.roundNo,x.itemCount]);
  if(phase==='base')actual.sort((left,right)=>left[2]-right[2]||left[0].localeCompare(right[0]));
  verify(label,'examinations',actual);
  const tailId=p.find(person=>person.employeeNo==='ZZTAIL'+label.toUpperCase())?.id;
  return {actual:e.length,items:e.reduce((sum,x)=>sum+x.itemCount,0),tailRounds:e.filter(x=>x.participantId===tailId).length};
 },['p200','p400','p400x3','p499','p600'].includes(label)?repeats:1);
}
for(const [label,people,rounds] of [['p200',200,200],['p400',400,400],['p400x3',400,1200],['p1500',1500,null]])if(groups.includes('xlsx')&&include('xlsx-'+label)){
 const session=await lookup(label);
 await run('xlsx-'+label,rounds??people,async()=>{
  const p=await svc.listParticipants(session.id);
  if(rounds===null){const book=svc.buildCheckinWorkbook(p,session);return {actual:xlsxRows(book,'今日已報到')+xlsxRows(book,'今日應報到未報到')};}
  const e=await svc.listExaminations(p.map(x=>x.id));
  const started=performance.now();
  const actual=xlsxRows(svc.buildUltrasoundWorkbook(session,p,e),'檢查者明細');
  return {actual,workbookMs:Math.round(performance.now()-started)};
 },xlsxRepeats);
}

if(groups.includes('checks')&&phase==='head'&&!included.size){
 const session=await lookup('p400x3');
 const mixed=await lookup('p400');
 const current=await svc.listParticipants(session.id);
 const other=await svc.listParticipants(mixed.id);
 await run('exam-deduped-subset',4,async()=>{
  const rows=await svc.listExaminations([current[0].id,current[0].id,other[0].id]);
  assert.ok(rows.every(row=>row.participantId===current[0].id||row.participantId===other[0].id));
  return rows.length;
 },1);
 await run('exam-empty-subset',0,async()=>(await svc.listExaminations([])).length,1);
 const failureTarget=await lookup('p1001');
 const newPrepared={localId:'synthetic-new',sequence:1002,employeeNo:'000DI-R1',name:'合成新受檢者',
  gender:'女',scheduleDate:failureTarget.sessionDate,slot:'07:30~08:00',item:'一般',extension:'',
  nationalId:'',originalActivity:'一般',dailyActivity:'一般',issues:[],confirmed:true};
 const verifyNew=async(count)=>{
  const url=new URL(endpoint+'/participants');
  url.searchParams.set('session_id','eq.'+failureTarget.id);
  url.searchParams.set('employee_no','eq.'+newPrepared.employeeNo);
  url.searchParams.set('select','employee_no,status');
  const response=await fetch(url,{headers});
  assert.ok(response.ok);
  const rows=await response.json();
  assert.equal(rows.length,count);
  if(count)assert.deepEqual(rows,[{employee_no:newPrepared.employeeNo,status:'未報到'}]);
 };
 await run('failed-page-blocks-upload',0,async()=>{
  await verifyNew(0);
  failParticipantPage=true;
  try{
   await assert.rejects(svc.uploadPreparedSchedule(failureTarget.id,[newPrepared]),error=>error.code==='DI_FIXTURE');
   await verifyNew(0);
   return http.filter(request=>request.method==='POST').length;
  }finally{failParticipantPage=false;}
 },1);

 for(const label of ['p1001','p1500']){
  const target=await lookup(label);
  const people=await svc.listParticipants(target.id);
  const tail=people.find(row=>row.employeeNo==='ZZTAIL'+label.toUpperCase());
  const prepared={localId:'synthetic-tail',sequence:tail.sequence,employeeNo:tail.employeeNo,name:tail.name,
   gender:tail.gender,scheduleDate:target.sessionDate,slot:'07:30~08:00',item:'一般',extension:'',
   nationalId:'',originalActivity:'一般',dailyActivity:'一般',issues:[],confirmed:true};
  await run('upload-'+label,1,async()=>{
   const before=http.length;
   const prior=await svc.uploadPreparedSchedule(target.id,[prepared]);
   assert.equal(prior.inserted,0);
   assert.equal(http.slice(before).some(request=>request.method==='POST'),false);
   return prior.skipped;
  },1);
 }
 if(process.env.DI_VERIFY_NEW_UPLOAD==='1'){
  await verifyNew(0);
  await run('upload-new-once',1,async()=>{
   const result=await svc.uploadPreparedSchedule(failureTarget.id,[newPrepared]);
   await verifyNew(1);
   assert.equal(http.filter(request=>request.method==='POST').length,1);
   return result.inserted;
  },1,false);
 }
}

if(phase==='head'&&failures)process.exitCode=1;
