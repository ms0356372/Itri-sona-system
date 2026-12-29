import {useLiveQuery} from 'dexie-react-hooks';
import type {Session} from '../../types';
import {normalizeCompanyName} from '../../lib/company';
import {formatTaiwan} from '../../lib/time';
import {isSimpleSession} from '../workflow/mode';
import {getPreparedSchedule,getPreparedUpload,rosterDb} from './db';
import {preparedScheduleSignature} from './uploadStatus';

const unconfirmed='本機資料狀態暫無法確認，請至名單管理確認。';
type PreparationItem={text:string;tone:'saved'|'empty'|'attention'};
const toneClasses={saved:'text-teal-800',empty:'text-slate-600',attention:'text-amber-900'};

async function readPreparation(sessionId:string,companyKey:string,simple:boolean):Promise<PreparationItem[]>{
  const countMaster=()=>rosterDb.masterPeople.where('companyKey').equals(companyKey).count();
  const masterItem=(count:number):PreparationItem=>({
    text:count>0?`本機大名單已保存 ${count} 筆`:'本機尚無公司大名單',
    tone:count>0?'saved':'empty',
  });
  try{
    if(simple)return [masterItem(await countMaster())];
    return await rosterDb.transaction('r',[rosterDb.masterPeople,rosterDb.preparedPeople,rosterDb.preparedUploads],async()=>{
      const [masterCount,prepared,uploaded]=await Promise.all([countMaster(),getPreparedSchedule(sessionId),getPreparedUpload(sessionId)]);
      const items:PreparationItem[]=[masterItem(masterCount),{
        text:prepared.length?`本場次本機整理後排程已保存 ${prepared.length} 筆`:'尚無本機整理排程',
        tone:prepared.length?'saved':'empty',
      }];
      if(!uploaded)return [...items,{text:'本機尚無上傳紀錄',tone:'empty'}];
      if(uploaded.sessionId!==sessionId||typeof uploaded.uploadedPreparedSignature!=='string'||
        !Number.isSafeInteger(uploaded.lastUploadedCount)||uploaded.lastUploadedCount<0||!Number.isFinite(Date.parse(uploaded.lastUploadedAt))){
        return [...items,{text:'本機上傳紀錄暫無法確認，請至名單管理確認。',tone:'attention'}];
      }
      if(uploaded.hasPendingChanges===true||preparedScheduleSignature(prepared)!==uploaded.uploadedPreparedSignature){
        return [...items,{text:'本機排程內容有變更，請至名單管理確認',tone:'attention'}];
      }
      return [...items,{text:`本機上次成功上傳 ${uploaded.lastUploadedCount} 筆・${formatTaiwan(uploaded.lastUploadedAt)}`,tone:'saved'}];
    });
  }catch{
    return [{text:unconfirmed,tone:'attention'}];
  }
}

export function RegistrationPreparationStatus({session}:{session:Session}){
  const companyKey=normalizeCompanyName(session.companyName);
  const simple=isSimpleSession(session);
  return <PreparationStatus key={JSON.stringify([session.id,companyKey,simple])} sessionId={session.id} companyKey={companyKey} simple={simple}/>;
}

function PreparationStatus({sessionId,companyKey,simple}:{sessionId:string;companyKey:string;simple:boolean}){
  const items=useLiveQuery(()=>readPreparation(sessionId,companyKey,simple),[sessionId,companyKey,simple]);
  return <div aria-label="本機資料準備" role="status" className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
    <span className="font-bold text-slate-700">本機資料準備</span>
    {items?items.map(item=><span key={item.text} className={toneClasses[item.tone]}>{item.text}</span>)
      :<span className="text-slate-600">本機資料讀取中…</span>}
  </div>;
}
