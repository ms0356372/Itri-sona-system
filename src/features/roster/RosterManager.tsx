import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {AlertTriangle,CheckCircle2,Download,HelpCircle,Lock,LockOpen,Plus,Search,Upload,X} from 'lucide-react';
import type {Participant,Session} from '../../types';
import {addMasterPerson,clearCompanyMaster,getCompanyMaster,getCompanyMasterLockState,getPreparedSchedule,getPreparedUpload,mergeCompanyMaster,replaceCompanyMaster,replacePreparedSchedule,savePreparedUpload,setCompanyMasterLocked,setPreparedUploadPendingChanges} from './db';
import {normalizeCompanyName} from '../../lib/company';
import {friendlyError} from '../../lib/errors';
import {formatTaiwan} from '../../lib/time';
import {issueLabels,makePreparedFromMaster,matchRoster} from './match';
import type {MasterPerson,PreparedPerson,PreparedUploadMetadata} from './types';
import {preparedScheduleSignature} from './uploadStatus';
import {uploadPreparedSchedule} from '../schedule/service';
import {MasterImportModal,type MasterImportMode} from './MasterImportModal';
import {previewCompanyMasterUpdate,type MasterUpdateSummary} from './masterImport';
import {isSimpleSession} from '../workflow/mode';
import {ImportFormatHelp} from '../import-help/ImportFormatHelp';
import {ExcelFilePicker} from '../import-help/ExcelFilePicker';
import {runExcelSelection,usePreventFileDropNavigation} from '../import-help/excelSelection';
import type {ImportTemplateKind} from '../import-help/templates';

const blankPerson=(companyName:string):MasterPerson=>({companyName,companyKey:normalizeCompanyName(companyName),employeeNo:'',name:'',nationalId:'',gender:'',originalActivity:'',item:'',extension:'',updatedAt:new Date().toISOString()});
const today=()=>new Date().toISOString().slice(0,10);
type Props={current:Session;participants:Participant[];canUpload?:()=>boolean;onUploaded:(message:string)=>Promise<void>;setNotice:(message:string)=>void};
type MasterImportPreview={rows:MasterPerson[];currentCount:number;summary:MasterUpdateSummary};
const masterErrorMessage=(error:unknown)=>{if(error instanceof Error)return error.message;if(error&&typeof error==='object'&&'message' in error&&typeof error.message==='string')return error.message;if(typeof error==='string')return error;return '本機大名單儲存失敗，請稍後重試。';};
// The key identifies only a session. Its value identifies the import that owns the protection.
const pendingChangeKey=(id:string)=>`itri-schedule-pending-unconfirmed:${id}`;
function readPendingProtection(id:string){
  const key=pendingChangeKey(id);
  try{
    const stored=localStorage.getItem(key);
    if(stored!==null)return stored;
    return sessionStorage.getItem(key)==='1'?undefined:null;
  }catch{return undefined;}
}
function preserveLegacyPendingProtection(id:string){
  const key=pendingChangeKey(id);
  try{
    if(sessionStorage.getItem(key)!=='1')return;
    if(localStorage.getItem(key)===null)localStorage.setItem(key,crypto.randomUUID());
    sessionStorage.removeItem(key);
  }catch{/* A remaining legacy flag still blocks output until storage is available. */}
}
function restorePendingProtection(id:string,owner:string,previous:string|null=null){
  const key=pendingChangeKey(id);
  if(localStorage.getItem(key)!==owner)return;
  if(previous===null)localStorage.removeItem(key);
  else localStorage.setItem(key,previous);
}

export function RosterManager({current,participants,canUpload,onUploaded,setNotice}:Props){
  usePreventFileDropNavigation();
  const simple=isSimpleSession(current);
  const[master,setMaster]=useState<MasterPerson[]>([]);const[masterLocked,setMasterLockedState]=useState(false);const[replacement,setReplacement]=useState<MasterImportPreview|null>(null);const[showUnlock,setShowUnlock]=useState(false);const[prepared,setPrepared]=useState<PreparedPerson[]>([]);const[pending,setPending]=useState<PreparedPerson[]>([]);const[help,setHelp]=useState(false);const[busy,setBusy]=useState(false);const[error,setError]=useState('');const[addMode,setAddMode]=useState<'master'|'new'|null>(null);const masterOperation=useRef(false);const active=useRef(true);const started=participants.some(p=>p.checkedInAt);
  const[uploadMetadata,setUploadMetadata]=useState<PreparedUploadMetadata|null>(null);
  const [masterReadFailed,setMasterReadFailed]=useState(false);
  const currentSessionId=useRef(current.id);currentSessionId.current=current.id;
  const rosterScope=JSON.stringify([current.id,current.companyName,current.sessionDate,simple]);
  const scopeRef=useRef({key:rosterScope});
  if(scopeRef.current.key!==rosterScope)scopeRef.current={key:rosterScope};
  const [loadedScope,setLoadedScope]=useState('');
  const [importingFile,setImportingFile]=useState(false);
  const selectionPending=useRef(false);
  const importBusy=busy||loadedScope!==rosterScope;
  const masterStatus=masterReadFailed?'等待重新讀取':master.length?`已匯入 ${master.length} 筆`:'尚未匯入';

  const preparedSignature=useMemo(()=>preparedScheduleSignature(prepared),[prepared]);
  const uploaded=uploadMetadata?.sessionId===current.id?uploadMetadata:null;
  const pendingProtection=simple?null:readPendingProtection(current.id);
  const pendingUnconfirmed=pendingProtection!==null;
  const needsReupload=!!uploaded&&(uploaded.hasPendingChanges||uploaded.uploadedPreparedSignature!==preparedSignature||pending.length>0||pendingUnconfirmed);
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const loadMaster=async()=>setMaster(await getCompanyMaster(current.companyName));
  useEffect(()=>{
    let cancelled=false;
    if(!simple)preserveLegacyPendingProtection(current.id);
    setPending([]);setReplacement(null);setPrepared([]);setUploadMetadata(null);setBusy(false);setImportingFile(false);setMasterReadFailed(false);setError('');
    Promise.all([getCompanyMaster(current.companyName),simple?Promise.resolve([]):getPreparedSchedule(current.id),getCompanyMasterLockState(current.companyName),simple?Promise.resolve(null):getPreparedUpload(current.id)]).then(async([savedMaster,savedPrepared,savedLockState,savedUpload])=>{
      if(cancelled)return;
      const savedLocked=savedLockState??savedMaster.length>0;
      setMaster(savedMaster);setPrepared(savedPrepared);setMasterLockedState(savedLocked);setUploadMetadata(savedUpload);
      if(savedLockState===undefined&&savedMaster.length)await setCompanyMasterLocked(current.companyName,true);
      if(!cancelled)setLoadedScope(rosterScope);
    }).catch(e=>{if(!cancelled)setError(String(e));});
    return()=>{cancelled=true;};
  },[current.companyName,current.id,rosterScope,simple]);
  const finalize=(next:PreparedPerson[])=>{const numbered=next.map((row,index)=>({...row,sequence:index+1}));setPrepared(numbered);void replacePreparedSchedule(current.id,numbered).catch(e=>setError(`本機排程儲存失敗：${String(e)}`));};
  const refreshSavedMaster=async(isCurrent:()=>boolean,message:string)=>{
    if(!isCurrent())return;
    setMasterLockedState(true);setMasterReadFailed(true);setMaster([]);setReplacement(null);
    try{
      const saved=await getCompanyMaster(current.companyName);
      if(!isCurrent())return;
      setMaster(saved);setMasterReadFailed(false);setNotice(message);
    }catch(error){
      if(isCurrent())setError(`大名單已儲存並鎖定，但重新讀取失敗。請重新開啟名單管理。${masterErrorMessage(error)}`);
    }
  };
  const saveMaster=async(rows:MasterPerson[],firstImport:boolean,isCurrent:()=>boolean)=>{
    await replaceCompanyMaster(current.companyName,rows);
    await refreshSavedMaster(isCurrent,firstImport?`已匯入並鎖定保存在本機的大名單，共 ${rows.length} 筆。`:`公司大名單已完整取代，目前共 ${rows.length} 人。`);
  };
  const importMaster=async(file:File,isCurrent:()=>boolean)=>{
    setBusy(true);setError('');
    try{
      const {readMasterFile}=await import('./excel');
      if(!isCurrent())return;
      const rows=await readMasterFile(file,current.companyName);
      if(!isCurrent())return;
      const savedMaster=await getCompanyMaster(current.companyName);
      if(!isCurrent())return;
      if(savedMaster.length){
        const summary=previewCompanyMasterUpdate(savedMaster,rows);
        setMaster(savedMaster);setReplacement({rows,currentCount:savedMaster.length,summary});
      }else await saveMaster(rows,true,isCurrent);
    }catch(e){if(isCurrent())setError(masterErrorMessage(e));}
  };
  const updateMaster=async(mode:MasterImportMode)=>{
    const scope=scopeRef.current;
    const stillViewing=()=>active.current&&scopeRef.current===scope;
    const isCurrent=()=>stillViewing()&&(canUpload?.()??true);
    if(!isCurrent()||masterOperation.current||busy||!replacement)return;
    masterOperation.current=true;setBusy(true);setError('');
    try{
      if(mode==='merge'){
        const result=await mergeCompanyMaster(current.companyName,replacement.rows);
        await refreshSavedMaster(isCurrent,`大名單增量更新完成：新增 ${result.inserted} 人、更新 ${result.updated} 人，目前共 ${result.total} 人。`);
      }else await saveMaster(replacement.rows,false,isCurrent);
    }catch(e){if(isCurrent())setError(`大名單更新失敗：${masterErrorMessage(e)}`);}
    finally{masterOperation.current=false;if(stillViewing())setBusy(false);}
  };
  const importDaily=async(file:File,isCurrent:()=>boolean)=>{
    if(started&&!confirm('本場次已有報到紀錄。重新整理只會更新本機排程；再次上傳時會保留雲端既有受檢者的報到編號、時間與狀態。確定繼續？'))return;
    setBusy(true);setError('');
    try{
      const {readDailyFile}=await import('./excel');
      if(!isCurrent())return;
      const daily=await readDailyFile(file);
      if(!isCurrent())return;
      const dates=new Set(daily.map(r=>r.scheduleDate));
      if(dates.size!==1)throw new Error('每日排程必須只包含單一健檢日期。');
      if(!dates.has(current.sessionDate))throw new Error(`檔案日期（${[...dates][0]||'空白'}）與目前場次（${current.sessionDate}）不一致。`);
      const result=matchRoster(master,daily);
      const numbered=result.ready.map((row,index)=>({...row,sequence:index+1}));
      const hasPending=result.pending.length>0;
      const sessionId=current.id;
      const previousProtection=readPendingProtection(sessionId);
      let owner:string|undefined;
      if(hasPending){
        try{
          if(previousProtection===undefined)throw new Error();
          owner=crypto.randomUUID();
          localStorage.setItem(pendingChangeKey(sessionId),owner);
        }catch{
          throw new Error('無法保存待確認保護，本機排程未更新。請重新開啟名單管理後重試。');
        }
      }
      try{
        await replacePreparedSchedule(sessionId,numbered);
      }catch(error){
        if(owner&&previousProtection!==undefined){
          try{restorePendingProtection(sessionId,owner,previousProtection);}
          catch{throw new Error('本機排程未更新，且無法還原待確認保護。請重新匯入每日排程。');}
        }
        throw error;
      }
      if(isCurrent()){
        setPrepared(numbered);setPending(result.pending);
        setUploadMetadata(previous=>previous?.sessionId===sessionId?{...previous,hasPendingChanges:hasPending}:null);
      }
      let protectionError='';
      if(!hasPending&&typeof previousProtection==='string'){
        try{restorePendingProtection(sessionId,previousProtection);}
        catch{protectionError='排程已存於本機，但無法解除待確認保護。請重新匯入每日排程。';}
      }
      try{
        const savedUpload=await setPreparedUploadPendingChanges(sessionId,hasPending);
        const currentProtection=readPendingProtection(sessionId);
        if(typeof currentProtection==='string'&&currentProtection!==(owner??previousProtection))return;
        if(owner&&previousProtection===null){
          try{restorePendingProtection(sessionId,owner);}
          catch{protectionError='排程已存於本機，但無法更新待確認保護。請完成待確認資料。';}
        }
        if(!isCurrent())return;
        if(savedUpload)setUploadMetadata(savedUpload);
        if(protectionError)setError(protectionError);
        else setNotice(`每日排程已整理並保存在本機：可用 ${result.ready.length} 筆，待確認 ${result.pending.length} 筆。`);
      }catch(error){
        const currentProtection=readPendingProtection(sessionId);
        if(typeof currentProtection==='string'&&currentProtection!==(owner??previousProtection))return;
        if(isCurrent())setError(protectionError||`排程已存於本機，但上傳狀態無法更新。${hasPending?'請先完成待確認資料。':''}${friendlyError(error)}`);
      }
    }catch(e){if(isCurrent())setError(friendlyError(e));}
  };
  const selectFile=async(kind:'master'|'daily',file:File)=>{
    const scope=scopeRef.current;
    const stillViewing=()=>active.current&&scopeRef.current===scope;
    const isCurrent=()=>stillViewing()&&(canUpload?.()??true);
    if(!isCurrent()||masterOperation.current||importBusy||replacement||showUnlock)return;
    if(masterReadFailed||(kind==='master'?masterLocked:simple||!master.length))return;
    await runExcelSelection(selectionPending,async()=>{
      setImportingFile(true);
      try{await (kind==='master'?importMaster:importDaily)(file,isCurrent);}
      finally{if(stillViewing()){setBusy(false);setImportingFile(false);}}
    });
  };
  const resolve=(row:PreparedPerson)=>{
    const valid=row.employeeNo&&row.name&&row.scheduleDate&&row.slot&&row.item;
    if(!valid){setError('請先補齊工號、姓名、日期、時段與項目。');return;}
    const protection=readPendingProtection(current.id);
    if(protection!==null&&pending.length===1){
      const scope=scopeRef.current;
      const isCurrent=()=>active.current&&scopeRef.current===scope&&(canUpload?.()??true);
      if(!isCurrent()||busy)return;
      void runExcelSelection(selectionPending,async()=>{
        setBusy(true);
        try{
          const next=[...prepared,{...row,issues:[],confirmed:true}].map((value,index)=>({...value,sequence:index+1}));
          await replacePreparedSchedule(current.id,next);
          if(isCurrent()){setPrepared(next);setPending([]);}
          try{
            if(typeof protection==='string')restorePendingProtection(current.id,protection);
          }catch{
            if(isCurrent())setError('排程已存於本機，但無法解除待確認保護。請重新匯入每日排程。');
            return;
          }
          if(isCurrent())setError('');
        }catch(error){if(isCurrent())setError(`本機排程儲存失敗：${friendlyError(error)}`);}
        finally{if(active.current&&scopeRef.current===scope)setBusy(false);}
      });
      return;
    }
    finalize([...prepared,{...row,issues:[],confirmed:true}]);
    setPending(value=>value.filter(item=>item.localId!==row.localId));setError('');
  };
  const complete=loadedScope===rosterScope&&!pendingUnconfirmed&&pending.length===0&&prepared.length>0;
  const canUsePrepared=()=>complete&&!selectionPending.current&&readPendingProtection(current.id)===null;
  const uploadSchedule=async()=>{
    if(!canUsePrepared())return;
    if(canUpload&&!canUpload())return;
    if(!confirm('此版本將上傳至雲端，但不包含身分證。確定繼續？'))return;
    const sessionId=current.id;
    const rows=prepared;
    const signature=preparedSignature;
    const isCurrent=()=>active.current&&currentSessionId.current===sessionId;
    setBusy(true);setError('');
    let succeeded=false;
    try{
      const result=await uploadPreparedSchedule(sessionId,rows,()=>isCurrent()&&canUsePrepared()&&(canUpload?.()??true));
      succeeded=true;
      // Capture the submitted content, including existing rows skipped by the upload service.
      const metadata:PreparedUploadMetadata={sessionId,lastUploadedAt:new Date().toISOString(),lastUploadedCount:rows.length,uploadedPreparedSignature:signature};
      if(isCurrent())setUploadMetadata(metadata);
      try{await savePreparedUpload(metadata);}catch(e){if(isCurrent())setError(`排程已上傳，但上傳狀態無法保存在本機：${friendlyError(e)}`);}
      if(isCurrent())await onUploaded(`上傳成功：新增 ${result.inserted} 筆，略過既有資料 ${result.skipped} 筆（未上傳身分證）。`);
    }catch(e){if(isCurrent())setError(`${succeeded?'排程已上傳，但重新載入失敗':'上傳失敗'}：${friendlyError(e)}`);}
    finally{if(isCurrent())setBusy(false);}
  };
  if(simple)return <div className="space-y-5">
    <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm"><h3 className="text-xl font-black">公司大名單管理</h3><p className="mt-1 text-sm text-slate-500">沿用本台電腦保存的公司大名單，提供簡易報到查詢。</p></section>
    {error&&!replacement&&<div role="alert" className="flex max-h-80 items-start gap-2 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-4 text-red-800"><AlertTriangle className="mt-0.5 shrink-0" size={20}/><span className="min-w-0 whitespace-pre-line break-words">{error}</span></div>}
    <div><ImportCard key={rosterScope} kind="master" onTemplateError={setError} processing={busy} title="廠商提供大名單" description="公司健檢期間保存在這台電腦的 IndexedDB，不會上傳雲端。" disabled={importBusy||masterReadFailed||masterLocked||!!replacement||showUnlock} locked={masterLocked} lockedDescription="公司大名單已匯入，可直接返回簡易報到查詢受檢者。" status={masterStatus} onFile={file=>void selectFile('master',file)} onLockClick={masterReadFailed?undefined:()=>{if(importBusy||masterReadFailed||replacement)return;if(masterLocked)setShowUnlock(true);else if(master.length)void setCompanyMasterLocked(current.companyName,true).then(()=>setMasterLockedState(true));}}/>{master.length>0&&<button disabled={busy||!!replacement} className="mt-2 text-sm font-bold text-red-700 disabled:opacity-40" onClick={async()=>{if(!confirm(`只有整間「${current.companyName}」公司健檢結束後才應清除。確定清除本機大名單？`))return;await clearCompanyMaster(current.companyName);setMaster([]);setMasterLockedState(false);setNotice('公司本機大名單與鎖定狀態已清除。');}}>整間公司健檢結束，清除本機大名單</button>}</div>
    {showUnlock&&<ConfirmModal title="確定要解鎖公司大名單？" confirmText="確認解鎖" onCancel={()=>setShowUnlock(false)} onConfirm={async()=>{await setCompanyMasterLocked(current.companyName,false);setMasterLockedState(false);setShowUnlock(false);setNotice('大名單已解鎖，原有資料仍完整保留。');}}>解鎖後可重新匯入公司大名單，原有資料不會自動清除。</ConfirmModal>}
    {replacement&&<MasterImportModal currentCount={replacement.currentCount} incomingCount={replacement.rows.length} summary={replacement.summary} busy={busy} error={error} onCancel={()=>{if(masterOperation.current)return;setReplacement(null);setError('');}} onConfirm={mode=>void updateMaster(mode)}/>}
  </div>;
  return <div className="space-y-5">
    <section className="rounded-2xl border border-teal-100 bg-white p-5 shadow-sm">
      <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div><h3 className="text-xl font-black">名單整理與上傳</h3><p className="mt-1 text-sm text-slate-500">依序匯入、核對、修正，再分別匯出或上傳。</p></div><button className="secondary shrink-0" onClick={()=>setHelp(true)}><HelpCircle size={19}/>匯入規則說明</button></div>
      <div className="grid gap-3 md:grid-cols-3"><Step n="1" title="廠商提供大名單" status={masterReadFailed?'已保存在本機・等待重新讀取':master.length?`已保存在本機・${master.length} 筆`:'尚未匯入'} active={masterReadFailed||master.length>0}/><Step n="2" title="每日排程" status={prepared.length||pending.length?`已匯入・共 ${prepared.length+pending.length} 筆`:'尚未匯入'} active={prepared.length+pending.length>0}/><Step n="3" title="我們整理後的排程" status={pending.length?`待確認 ${pending.length} 筆`:complete?`已產生・${prepared.length} 筆`:'尚未產生'} active={complete}/></div>
    </section>
    {error&&!replacement&&<div role="alert" className="flex max-h-80 items-start gap-2 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-4 text-red-800"><AlertTriangle className="mt-0.5 shrink-0" size={20}/><span className="min-w-0 whitespace-pre-line break-words">{error}</span></div>}
    {pendingUnconfirmed&&!pending.length&&!error&&<p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">{pendingProtection===undefined?'無法讀取待確認保護，請重新開啟名單管理後重試。':'請重新匯入每日排程並確認待確認資料，再匯出或上傳。'}</p>}
    <div className="grid gap-5 xl:grid-cols-2">
      <div><ImportCard key={rosterScope} kind="master" onTemplateError={setError} processing={busy} title="1. 廠商提供大名單" description="公司健檢期間保存在這台電腦的 IndexedDB，不會上傳雲端。" disabled={importBusy||masterReadFailed||masterLocked||!!replacement||showUnlock} locked={masterLocked} status={masterStatus} onFile={file=>void selectFile('master',file)} onLockClick={masterReadFailed?undefined:()=>{if(importBusy||masterReadFailed||replacement)return;if(masterLocked)setShowUnlock(true);else if(master.length)void setCompanyMasterLocked(current.companyName,true).then(()=>setMasterLockedState(true));}}/>{master.length>0&&<button disabled={busy||!!replacement} className="mt-2 text-sm font-bold text-red-700 disabled:opacity-40" onClick={async()=>{if(!confirm(`只有整間「${current.companyName}」公司健檢結束後才應清除。確定清除本機大名單？`))return;await clearCompanyMaster(current.companyName);setMaster([]);setMasterLockedState(false);setPrepared([]);setPending([]);setNotice('公司本機大名單與鎖定狀態已清除。');}}>整間公司健檢結束，清除本機大名單</button>}</div>
      <ImportCard key={rosterScope} kind="daily" onTemplateError={setError} processing={busy} title="2. 廠商提供資料（每日排程）" description={started?'已有報到紀錄；重新匯入前會警告，雲端既有報到與檢查狀態不會被覆蓋。':'只匯入今天的排程，系統會依工號與大名單比對。'} disabled={importBusy||masterReadFailed||!master.length||!!replacement||showUnlock} status={started?'已有報到・安全增量上傳':prepared.length+pending.length?`已匯入 ${prepared.length+pending.length} 筆`:'尚未匯入'} onFile={file=>void selectFile('daily',file)} uploadStatus={<span role="status" aria-live="polite" className={`inline-block max-w-full rounded-lg px-3 py-1 text-sm font-semibold ${uploaded?needsReupload?'bg-amber-50 text-amber-800':'bg-emerald-50 text-emerald-700':'bg-slate-100 text-slate-600'}`} title={uploaded?`上次成功上傳 ${uploaded.lastUploadedCount} 筆・${formatTaiwan(uploaded.lastUploadedAt)}`:undefined}>{uploaded?needsReupload?'⚠ 排程內容已變更，請重新上傳':`✓ 已上傳 ${uploaded.lastUploadedCount} 筆・${formatTaiwan(uploaded.lastUploadedAt)}`:'尚未上傳'}</span>}>
        <div className="mt-4 border-t border-slate-200 pt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button disabled={!complete||importingFile} className="secondary min-h-12 min-w-0 w-full disabled:opacity-40" onClick={async()=>{if(!canUsePrepared())return;const scope=scopeRef.current;const isCurrent=()=>active.current&&scopeRef.current===scope;try{const {exportPreparedRoster}=await import('./excel');if(isCurrent()&&canUsePrepared())exportPreparedRoster(prepared,current.companyName,current.sessionDate);}catch(e){if(isCurrent())setError(friendlyError(e));}}}><Download size={18} className="shrink-0"/>匯出整理後 Excel</button>
            <button disabled={!complete||busy} className="primary min-h-12 min-w-0 w-full disabled:opacity-40" onClick={()=>void uploadSchedule()}><Upload size={18} className="shrink-0"/>{uploaded?'重新上傳今日排程':'確認並上傳今日排程'}</button>
          </div>
          <p className="mt-3 text-sm text-slate-600">下載檔<strong>包含完整身分證</strong>，只會在您主動操作時產生。上傳至雲端的版本<strong>不包含身分證</strong>；完整大名單也不會上傳。</p>
        </div>
      </ImportCard>
    </div>
    {pending.length>0&&<section className="rounded-2xl border-2 border-amber-300 bg-amber-50/50 p-5"><div className="mb-4 flex items-center gap-2"><AlertTriangle className="text-amber-700"/><div><h3 className="text-lg font-black">待確認資料</h3><p className="text-sm text-amber-800">請直接修改欄位或確認後加入整理後排程，不需重匯 Excel。</p></div></div><div className="space-y-4">{pending.map(row=><IssueEditor key={row.localId} row={row} onChange={next=>setPending(all=>all.map(item=>item.localId===next.localId?next:item))} onResolve={resolve}/>)}</div></section>}
    <section className="rounded-2xl bg-white shadow-sm"><div className="flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="text-lg font-black">3. 我們整理後的排程</h3><p className="text-sm text-slate-500">{prepared.length} 筆；「項目」一律取自大名單的「項目」。</p></div><div className="flex flex-wrap gap-2"><button className="secondary" onClick={()=>setAddMode('master')} disabled={!master.length}><Search size={18}/>從大名單新增</button><button className="secondary" onClick={()=>setAddMode('new')}><Plus size={18}/>新增全新人員</button></div></div><RosterPreview rows={prepared} onChange={finalize}/></section>
    {showUnlock&&<ConfirmModal title="確定要解鎖公司大名單？" confirmText="確認解鎖" onCancel={()=>setShowUnlock(false)} onConfirm={async()=>{await setCompanyMasterLocked(current.companyName,false);setMasterLockedState(false);setShowUnlock(false);setNotice('大名單已解鎖，原有資料仍完整保留。');}}>解鎖後可重新匯入公司大名單。<br/>若只是匯入今天的健檢排程，請使用「廠商提供資料（每日排程）」，不需要解鎖大名單。</ConfirmModal>}
    {replacement&&<MasterImportModal currentCount={replacement.currentCount} incomingCount={replacement.rows.length} summary={replacement.summary} busy={busy} error={error} onCancel={()=>{if(masterOperation.current)return;setReplacement(null);setError('');}} onConfirm={mode=>void updateMaster(mode)}/>}
    {help&&<ImportHelp onClose={()=>setHelp(false)}/>} {addMode&&<AddPersonModal mode={addMode} master={master} companyName={current.companyName} date={current.sessionDate||today()} onClose={()=>setAddMode(null)} onAdd={async(row,addToMaster,person)=>{finalize([...prepared,row]);if(addToMaster&&person){await addMasterPerson(person);await loadMaster();}setAddMode(null);setNotice('受檢者已加入今日整理後排程。');}}/>}
  </div>;
}

function Step({n,title,status,active}:{n:string;title:string;status:string;active:boolean}){return <div className={`rounded-xl border p-4 ${active?'border-teal-300 bg-teal-50':'border-slate-200'}`}><div className="flex items-center gap-2"><span className={`grid h-7 w-7 place-items-center rounded-full text-sm font-black ${active?'bg-teal-700 text-white':'bg-slate-200'}`}>{active?<CheckCircle2 size={17}/>:n}</span><b>{title}</b></div><p className="mt-2 text-sm text-slate-600">{status}</p></div>}
function ImportCard({kind,onTemplateError,title,description,status,disabled,processing,locked=false,lockedDescription='公司大名單已匯入。每日健檢請使用下方「廠商提供資料（每日排程）」匯入功能。',onFile,onLockClick,uploadStatus,children}:{kind:Extract<ImportTemplateKind,'master'|'daily'>;onTemplateError:(message:string)=>void;title:string;description:string;status:string;disabled:boolean;processing:boolean;locked?:boolean;lockedDescription?:string;onFile:(file:File)=>void;onLockClick?:()=>void;uploadStatus?:React.ReactNode;children?:React.ReactNode}){return <section className={`rounded-2xl border bg-white p-5 shadow-sm ${locked?'border-slate-300':''}`}><div className="mb-3 flex items-start justify-between gap-3"><div><h3 className="font-black">{title}</h3><p className="mt-1 text-sm text-slate-500">{description}</p></div><div className="flex items-center gap-2"><span className="whitespace-nowrap rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{status}</span>{onLockClick&&<button type="button" className="secondary min-h-9 px-2" aria-label={locked?'解鎖公司大名單':'鎖定公司大名單'} onClick={onLockClick}>{locked?<Lock size={18}/>:<LockOpen size={18}/>}</button>}</div></div>{uploadStatus&&<div className="mb-3">{uploadStatus}</div>}{locked&&<div className="mb-3 rounded-xl bg-slate-100 p-3 text-sm text-slate-700"><p className="font-black">🔒 大名單已鎖定</p><p className="mt-1">{lockedDescription}</p></div>}<ImportFormatHelp kind={kind} onError={onTemplateError}/><ExcelFilePicker label={kind==='master'?'選擇公司大名單 Excel':'選擇每日排程 Excel'} disabled={disabled}
  disabledText={locked?'已鎖定，無法重新匯入':processing?'匯入處理中…':'目前無法匯入'} onError={onTemplateError} onFiles={files=>onFile(files[0])}
  className={`flex min-h-28 flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center font-bold ${disabled?'border-slate-200 bg-slate-50 text-slate-500':'border-teal-300 bg-teal-50 text-teal-800'}`}/>{children}</section>}
function IssueEditor({row,onChange,onResolve}:{row:PreparedPerson;onChange:(row:PreparedPerson)=>void;onResolve:(row:PreparedPerson)=>void}){const field=(key:keyof PreparedPerson,label:string)=><label><span className="label">{label}</span><input className="input" value={String(row[key])} onChange={e=>onChange({...row,[key]:e.target.value})}/></label>;return <article className="rounded-xl border border-amber-200 bg-white p-4"><div className="mb-3 flex flex-wrap gap-2">{row.issues.map(issue=><span key={issue} className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">{issueLabels[issue]}</span>)}</div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{field('employeeNo','工號')}{field('name','姓名')}{field('originalActivity','大名單活動項目(原始)')}{field('dailyActivity','每日排程活動項目')}{field('gender','性別')}{field('item','最終項目（大名單項目）')}{field('scheduleDate','排程日期')}{field('slot','排程時段')}</div><button className="primary mt-4" onClick={()=>onResolve(row)}><CheckCircle2 size={18}/>確認無誤，仍使用大名單的項目</button></article>}
function RosterPreview({rows,onChange}:{rows:PreparedPerson[];onChange:(rows:PreparedPerson[])=>void}){
  const[search,setSearch]=useState('');
  const[focusedRowId,setFocusedRowId]=useState<string|null>(null);
  useEffect(()=>{
    if(focusedRowId!==null&&!rows.some(row=>row.localId===focusedRowId))setFocusedRowId(null);
  },[rows,focusedRowId]);
  const query=search.trim().toLowerCase();
  const visibleRows=query?rows.filter(row=>row.localId===focusedRowId||row.name.toLowerCase().includes(query)||row.employeeNo.toLowerCase().includes(query)):rows;
  const edit=(id:string,key:keyof PreparedPerson,value:string)=>onChange(rows.map(row=>row.localId===id?{...row,[key]:value}:row));
  const cell=(row:PreparedPerson,key:keyof PreparedPerson,label:string)=><input
    aria-label={`${row.name} ${label}`}
    className="min-h-10 w-full min-w-0 rounded-lg border border-transparent bg-transparent px-1.5 hover:border-slate-300 focus:border-teal-600 focus:bg-white focus:outline-none"
    value={String(row[key])}
    onFocus={()=>setFocusedRowId(row.localId)}
    onChange={event=>edit(row.localId,key,event.target.value)}
  />;
  return <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 py-3">
      <input type="search" aria-label="搜尋姓名或工號" placeholder="搜尋姓名或工號" className="input min-w-0 sm:w-64" value={search} onChange={event=>setSearch(event.target.value)}/>
      <p className="text-sm text-slate-600" aria-live="polite">顯示 {visibleRows.length}／{rows.length} 筆</p>
      <p className="text-sm text-slate-600">搜尋只影響顯示。匯出及上傳仍使用完整排程。</p>
    </div>
    {!rows.length?<div className="grid min-h-40 place-items-center p-5 text-slate-400">尚無整理後排程。</div>
    :!visibleRows.length?<div className="grid min-h-40 place-items-center p-5 text-slate-500">查無符合條件的排程</div>
    :<>
      <p className="border-b bg-slate-50 px-5 py-2 text-xs text-slate-500">需要時可直接點選表格欄位修正個別資料。</p>
      <div className="roster-preview-wrap">
        <table className="roster-preview-table">
          <colgroup><col className="roster-col-sequence"/><col className="roster-col-employee"/><col className="roster-col-name"/><col className="roster-col-gender"/><col className="roster-col-date"/><col className="roster-col-slot"/><col className="roster-col-item"/><col className="roster-col-extension"/><col className="roster-col-national-id"/><col className="roster-col-action"/></colgroup>
          <thead><tr><th>序號</th><th>工號</th><th>姓名</th><th>性別</th><th>日期</th><th>時段</th><th>項目</th><th>分機</th><th>身分證</th><th>操作</th></tr></thead>
          <tbody>{visibleRows.map(row=><tr key={row.localId} onBlur={event=>{
            if(!event.currentTarget.contains(event.relatedTarget))setFocusedRowId(null);
          }}>
            <td>{row.sequence}</td>
            <td>{cell(row,'employeeNo','工號')}</td>
            <td>{cell(row,'name','姓名')}</td>
            <td>{cell(row,'gender','性別')}</td>
            <td>{cell(row,'scheduleDate','日期')}</td>
            <td>{cell(row,'slot','時段')}</td>
            <td>{cell(row,'item','項目')}</td>
            <td>{cell(row,'extension','分機')}</td>
            <td>{cell(row,'nationalId','身分證')}</td>
            <td><button className="roster-remove-button" onClick={()=>onChange(rows.filter(item=>item.localId!==row.localId))}>移除</button></td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </>;
}

function AddPersonModal({mode,master,companyName,date,onClose,onAdd}:{mode:'master'|'new';master:MasterPerson[];companyName:string;date:string;onClose:()=>void;onAdd:(row:PreparedPerson,add:boolean,person?:MasterPerson)=>Promise<void>}){const[query,setQuery]=useState('');const[selected,setSelected]=useState<MasterPerson|null>(null);const[person,setPerson]=useState(()=>blankPerson(companyName));const[scheduleDate,setDate]=useState(date);const[slot,setSlot]=useState('07:30~08:00');const[addToMaster,setAddToMaster]=useState(false);const hits=useMemo(()=>master.filter(p=>p.employeeNo.includes(query)||p.name.includes(query)).slice(0,20),[master,query]);const submit=async()=>{const source=mode==='master'?selected:person;if(!source||!source.employeeNo||!source.name||!source.item||!scheduleDate||!slot)return;await onAdd(makePreparedFromMaster(source,scheduleDate,slot,1),mode==='new'&&addToMaster,mode==='new'?{...source,originalActivity:source.originalActivity||source.item}:undefined);};return <Modal title={mode==='master'?'從大名單新增受檢者':'新增全新人員'} onClose={onClose}><div className="space-y-4">{mode==='master'?<><label><span className="label">依工號或姓名搜尋</span><input autoFocus className="input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="輸入工號或姓名"/></label><div className="max-h-48 overflow-auto rounded-xl border">{hits.map(hit=><button key={hit.id??hit.employeeNo} className={`block w-full border-b p-3 text-left ${selected===hit?'bg-teal-50':''}`} onClick={()=>setSelected(hit)}><b>{hit.name}</b>・{hit.employeeNo}<span className="ml-2 text-sm text-slate-500">{hit.item}</span></button>)}</div></>:<div className="grid gap-3 sm:grid-cols-2">{(['employeeNo','name','nationalId','gender','item','extension'] as const).map(key=><label key={key}><span className="label">{{employeeNo:'工號',name:'姓名',nationalId:'身分證',gender:'性別',item:'項目',extension:'院內分機（選填）'}[key]}</span><input className="input" value={person[key]} onChange={e=>setPerson({...person,[key]:e.target.value})}/></label>)}</div>}<div className="grid gap-3 sm:grid-cols-2"><label><span className="label">排程日期</span><input type="date" className="input" value={scheduleDate} onChange={e=>setDate(e.target.value)}/></label><label><span className="label">排程時段</span><input className="input" value={slot} onChange={e=>setSlot(e.target.value)}/></label></div>{mode==='new'&&<label className="flex items-center gap-3 rounded-xl bg-teal-50 p-4 font-bold"><input type="checkbox" className="h-5 w-5" checked={addToMaster} onChange={e=>setAddToMaster(e.target.checked)}/>同時加入公司大名單</label>}<button className="primary w-full" onClick={submit}>加入今日整理後排程</button></div></Modal>}
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}){return <div className="fixed inset-0 z-50 grid bg-slate-950/55 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="m-auto flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"><header className="flex items-center justify-between border-b p-4 sm:p-5"><h2 className="text-xl font-black">{title}</h2><button className="secondary min-h-10 px-3" onClick={onClose} aria-label="關閉"><X/></button></header><div className="overflow-y-auto p-4 sm:p-6">{children}</div></div></div>}
function ConfirmModal({title,confirmText,onCancel,onConfirm,children}:{title:string;confirmText:string;onCancel:()=>void;onConfirm:()=>void|Promise<void>;children:React.ReactNode}){return <Modal title={title} onClose={onCancel}><p className="leading-7 text-slate-700">{children}</p><div className="mt-6 flex justify-end gap-3"><button type="button" className="secondary" onClick={onCancel}>取消</button><button type="button" className="primary" onClick={()=>void onConfirm()}>{confirmText}</button></div></Modal>}

function ImportHelp({onClose}:{onClose:()=>void}){return <Modal title="名單匯入與自動整理說明" onClose={onClose}><p className="mb-6 text-slate-600">系統會依照公司大名單，自動補齊每日健檢排程，並協助確認資料差異。完成整理後，可下載完整 Excel，或上傳不含身分證的排程至雲端。</p><div className="space-y-7 text-[15px] leading-7"><HelpSection title="一、名單整理流程"><Flow n="①" title="匯入廠商提供大名單">公司開始健檢前，先匯入廠商提供的完整人員名單。大名單會保存在本台健檢報到站電腦，同一家公司健檢期間可以持續使用，不需要每天重新匯入。</Flow><Flow n="②" title="匯入廠商提供資料（每日排程）">每個健檢日前，匯入廠商提供的該日排程 Excel。每日排程用來確認當天有哪些受檢者、排程日期、排程時段及活動項目。</Flow><Flow n="③" title="自動比對與整理">系統依工號比對大名單，並使用姓名與活動項目進一步核對。比對成功後，自動補入性別、身分證及項目等資料。</Flow><Flow n="④" title="確認異常資料">若資料有差異、缺漏或找不到對應人員，系統會顯示待確認資料。請完成確認或修正後，再產生正式排程。</Flow><Flow n="⑤" title="匯出或上傳">整理完成後，可以：<br/>・下載含身分證的完整排程 Excel。<br/>・上傳不含身分證的當日排程至 Supabase。</Flow></HelpSection><HelpSection title="二、匯入檔案的差異"><HelpBlock title="廠商提供大名單">用途：提供公司健檢期間的人員基本資料，作為每日排程的比對及補資料來源。<br/><br/>主要欄位：<br/>・工號、・姓名、・身分證、・性別<br/>・活動項目(原始)、・項目、・院內分機（如有）<br/><br/>保存方式：匯入後保存在本台電腦的瀏覽器資料庫 IndexedDB，不會將整份大名單上傳至 Supabase。<br/><br/>保存期間：直到整間公司健檢結束，由使用者執行公司資料清除。</HelpBlock><HelpBlock title="廠商提供資料（每日排程）">用途：確認指定健檢日期的受檢人員與排程。<br/><br/>主要欄位：<br/>・人員工號、・人員姓名、・排程日期<br/>・排程時段、・活動項目、・院內分機（如有）<br/><br/>注意：每日排程只包含單一健檢日期。匯入時，請確認檔案日期與目前選擇的健檢場次一致。</HelpBlock></HelpSection><HelpSection title="三、系統如何比對資料？"><HelpBlock title="工號比對">以工號作為主要比對依據。<br/><br/>例如：每日排程工號 00125，對應大名單工號 00125，即可找到同一筆人員資料。<br/><br/><strong>注意：工號中的前導 0 會保留。00125 與 125 不會被直接視為相同工號。</strong></HelpBlock><HelpBlock title="姓名核對">找到相同工號後，系統會進一步核對姓名。若工號相同但姓名不同，會列入待確認資料，避免將其他人的資料誤帶入排程。</HelpBlock><HelpBlock title="活動項目核對">這是重要的比對規則。系統會比較大名單的「活動項目(原始)」與每日排程的「活動項目」。若兩者不一致，會顯示待確認提示。<br/><br/>使用者可以：<br/>・確認無誤，仍使用大名單的項目。<br/>・修正資料後繼續。<br/>・暫不處理。<br/><br/><strong>活動項目是用來核對的欄位，不是最終輸出到整理後排程的項目來源。</strong></HelpBlock></HelpSection><HelpSection title="四、整理後排程的「項目」來源"><p className="rounded-xl bg-teal-50 p-4"><strong>「我們整理後的排程」中的「項目」，一律取自「廠商提供大名單」中的「項目」欄位。</strong><br/><br/>不是取自：<br/>✕ 大名單的「活動項目(原始)」<br/>✕ 每日排程的「活動項目」</p><p>範例：<br/><br/>大名單：工號 00125／活動項目(原始)「員工一般健檢A」／項目「一般」<br/>每日排程：工號 00125／活動項目「員工一般健檢A」<br/>整理後排程：工號 00125／項目「一般」<br/><br/>即使兩份 Excel 的活動項目名稱不同，只要使用者完成確認，整理後排程仍使用大名單的「項目」。</p></HelpSection><HelpSection title="五、哪些情況需要人工確認？"><p>以下情況會顯示在「待確認資料」中：</p><p>・每日排程的工號在大名單中找不到。<br/>・工號相同，但姓名不同。<br/>・大名單與每日排程的活動項目不同。<br/>・大名單有重複工號。<br/>・必要資料缺漏。<br/>・每日排程有重複或不完整資料。</p><p>請點選異常資料，在系統內直接確認或修正。不需要回到原始 Excel 修改後重新匯入整份檔案。涉及人員身分的差異，請確認後再帶入對應資料。</p></HelpSection><HelpSection title="六、每日排程沒有這個人怎麼辦？"><HelpBlock title="情況 A：大名單有這個人">使用「新增受檢者」→「從大名單新增」，可依工號或姓名搜尋。系統會自動帶入大名單中的資料，使用者再補上當日排程資訊。</HelpBlock><HelpBlock title="情況 B：大名單也沒有這個人">使用「新增受檢者」→「新增全新人員」。手動輸入必要資料後，加入當日排程。新增時可以勾選「同時加入公司大名單」；勾選後，這位人員也會保存至本機大名單，方便後續健檢日使用。</HelpBlock></HelpSection><HelpSection title="七、完整 Excel 與雲端排程的差異"><HelpBlock title="匯出整理後 Excel">用途：提供現場作業或其他必要的名單整理使用。<br/>內容：包含完整身分證及整理後的排程欄位。<br/>操作：由使用者主動點選下載。<br/><br/>提醒：下載的 Excel 含有個人資料，請保存在院方允許的位置，避免傳送給未授權人員。</HelpBlock><HelpBlock title="上傳 Supabase">用途：提供當日健檢報到、控制台及後續工作流程使用。<br/>內容：只上傳不含身分證的當日排程資料。<br/><br/><strong>完整大名單不會上傳 Supabase。整理後排程中的身分證也不會上傳 Supabase。</strong></HelpBlock></HelpSection><HelpSection title="八、本機大名單保存注意事項"><p>公司大名單保存在本台報到站電腦的瀏覽器資料庫。</p><p>・同一家公司健檢期間，不需要每天重新匯入大名單。<br/>・結束當日健檢，不會自動清除公司大名單。<br/>・整間公司健檢結束後，再由管理功能清除。<br/>・不同電腦或不同瀏覽器設定檔，不會自動共用大名單。<br/>・若清除瀏覽器網站資料，可能一併清除本機大名單。</p><p>建議保留原始 Excel，以便必要時重新匯入。</p></HelpSection></div><div className="sticky bottom-0 mt-8 rounded-xl border border-teal-200 bg-teal-50 p-4 shadow-sm"><p className="mb-3 font-bold">請先完成資料比對及異常確認，再匯出或上傳正式排程。</p><button className="primary w-full" onClick={onClose}>我知道了</button></div></Modal>}
function HelpSection({title,children}:{title:string;children:React.ReactNode}){return <section className="space-y-3"><h3 className="border-b pb-2 text-lg font-black text-teal-800">{title}</h3>{children}</section>};function HelpBlock({title,children}:{title:string;children:React.ReactNode}){return <div className="rounded-xl bg-slate-50 p-4"><h4 className="mb-2 font-black">【{title}】</h4><p>{children}</p></div>};function Flow({n,title,children}:{n:string;title:string;children:React.ReactNode}){return <div className="grid grid-cols-[2rem_1fr] gap-2"><b className="text-teal-700">{n}</b><div><h4 className="font-black">{title}</h4><p>{children}</p></div></div>}
