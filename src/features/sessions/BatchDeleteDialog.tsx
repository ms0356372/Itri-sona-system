import {useLayoutEffect,useRef,useState} from 'react';
import type {Session} from '../../types';
import {getWorkflowMode,workflowModeLabels} from '../workflow/mode';
import {batchConfirmation,batchResultLabels,clearDeletedBatchSession,deleteBatchSession,type BatchResult} from './batchDelete';

export function BatchDeleteDialog({targets,userId,canRun,onCloudDeleted,onRefresh,onNotice,onClose}:{
  targets:Session[];userId:string;canRun:()=>boolean;onCloudDeleted:(id:string)=>void;
  onRefresh:()=>Promise<void>;onNotice:(message:string)=>void;onClose:()=>void;
}){
  const [results,setResults]=useState<Record<string,BatchResult>>({});
  const [phrase,setPhrase]=useState('');
  const [busy,setBusy]=useState(false);
  const [running,setRunning]=useState('');
  const [warning,setWarning]=useState('');
  const [ran,setRan]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const live=useRef(false);
  const lifetime=useRef(0);
  const executing=useRef(false);
  useLayoutEffect(()=>{
    live.current=true;
    const element=dialog.current!;
    if(typeof element.showModal==='function')element.showModal();
    else element.open=true;
    const leave=()=>{live.current=false;lifetime.current++;};
    const returnFromCache=(event:PageTransitionEvent)=>{if(event.persisted)onClose();};
    window.addEventListener('pagehide',leave);
    window.addEventListener('pageshow',returnFromCache);
    return()=>{
      leave();
      window.removeEventListener('pagehide',leave);
      window.removeEventListener('pageshow',returnFromCache);
      if(typeof element.close==='function')element.close();
    };
  },[onClose]);

  const isActive=()=>live.current&&canRun();
  const retryTargets=targets.filter(target=>!results[target.id]||['pending','failed'].includes(results[target.id].status));
  const run=async()=>{
    if(executing.current||!isActive()||phrase!==batchConfirmation||!retryTargets.length)return;
    const started=lifetime.current;
    const canContinue=()=>isActive()&&started===lifetime.current;
    executing.current=true;
    setBusy(true);setRan(true);setPhrase('');setWarning('');
    let needsRefresh=false;
    try{
      for(const [index,target] of retryTargets.entries()){
        if(!canContinue())break;
        setRunning(`處理中 ${index+1}／${retryTargets.length}・${target.companyName}`);
        const result=await deleteBatchSession(target,userId,canContinue,id=>{
          needsRefresh=true;
          onCloudDeleted(id);
        });
        if(!canContinue())break;
        setResults(previous=>({...previous,[target.id]:result}));
        if(result.status==='unknown')needsRefresh=true;
        if(result.stop){setWarning('批次作業已暫停，其餘場次尚未處理。');break;}
      }
      if(needsRefresh&&canContinue()){
        setRunning('正在更新場次列表…');
        try{await onRefresh();}
        catch{if(canContinue())setWarning(previous=>`${previous}場次列表刷新失敗，請重新整理。`);}
      }
    }finally{
      executing.current=false;
      if(live.current){setBusy(false);setRunning('');}
    }
  };

  const retryLocal=async(id:string)=>{
    if(executing.current||!isActive()||results[id]?.status!=='localFailed')return;
    const started=lifetime.current;
    executing.current=true;
    setBusy(true);setRunning('正在重試本機清除…');
    try{
      const result=await clearDeletedBatchSession(id);
      if(isActive()&&started===lifetime.current)setResults(previous=>({...previous,[id]:result}));
    }
    finally{
      executing.current=false;
      if(live.current){setBusy(false);setRunning('');}
    }
  };
  const counts=targets.reduce<Record<string,number>>((total,target)=>{
    const status=results[target.id]?.status??'pending';
    total[status]=(total[status]??0)+1;
    return total;
  },{});
  const summary=Object.entries(batchResultLabels).map(([status,label])=>counts[status]?`${label} ${counts[status]} 場`:null).filter(Boolean).join('・');
  const close=()=>{
    if(executing.current)return;
    if(ran&&isActive())onNotice(`批次處理結果：${summary}。${warning}`);
    onClose();
  };

  return <dialog ref={dialog} aria-labelledby="batch-delete-title" aria-busy={busy}
    onCancel={event=>{event.preventDefault();close();}}
    className="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-auto rounded-2xl p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60">
    <div className="space-y-4 p-4 sm:p-5">
      <header className="flex items-center justify-between gap-3">
        <h2 id="batch-delete-title" className="text-xl font-black">批次刪除場次</h2>
        <button type="button" className="secondary min-h-11 px-3" disabled={busy} onClick={close}>{ran?'關閉':'取消'}</button>
      </header>
      {!ran&&<p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">將永久刪除所選場次及相關雲端作業資料，並清除目前瀏覽器中這些場次的整理排程與上傳狀態。請先用各場次原有功能匯出報到及超音波 Excel。Excel 報表無法完整復原場次。</p>}
      <p className="font-bold">{ran?'處理結果':'將處理'} {targets.length} 場</p>
      {ran&&<p role="status" className="text-sm" aria-label="批次結果統計">{summary}</p>}
      {busy&&<p role="status" className="font-bold text-teal-800">{running}</p>}
      {warning&&<p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{warning}</p>}
      <ul aria-label="批次確認場次" tabIndex={0} className="max-h-[32dvh] space-y-2 overflow-auto rounded-xl border border-slate-200 p-2">
        {targets.map(target=>{
          const result=results[target.id];
          return <li key={target.id} className="break-words rounded-lg bg-slate-50 p-3 text-sm" data-session-id={target.id}>
            <p className="font-bold">{target.companyName}</p>
            <p>{target.sessionDate}｜{workflowModeLabels[getWorkflowMode(target)]}</p>
            {ran&&<p className="mt-1 font-bold">{batchResultLabels[result?.status??'pending']}</p>}
            {result?.message&&<p>{result.message}</p>}
            {result?.status==='localFailed'&&<button type="button" className="secondary mt-2 min-h-11 px-3" disabled={busy} onClick={()=>void retryLocal(target.id)}>重試本機清除</button>}
          </li>;
        })}
      </ul>
      {retryTargets.length>0&&<form className="space-y-2" onSubmit={event=>{event.preventDefault();void run();}}>
        {ran&&<p className="text-sm">可重新確認 {retryTargets.length} 場，系統會逐筆檢查最新狀態。</p>}
        <label className="block text-sm font-bold">請輸入「刪除場次」以確認
          <input className="input mt-1" value={phrase} onChange={event=>setPhrase(event.target.value)} disabled={busy} autoComplete="off"/>
        </label>
        <button className="danger min-h-11 px-3 disabled:opacity-40" disabled={busy||phrase!==batchConfirmation}>
          {ran?'確認重試':'確認批次刪除'}
        </button>
      </form>}
    </div>
  </dialog>;
}
