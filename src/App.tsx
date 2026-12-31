import {useCallback,useEffect,useRef,useState} from 'react';
import type {Session as AuthSession} from '@supabase/supabase-js';
import {Activity,AlertTriangle,ArrowLeft,ClipboardList,FileSpreadsheet,LogOut,Settings,X} from 'lucide-react';
import {isSupabaseConfigured,supabase} from './lib/supabase';
import {signIn,signOut} from './features/auth/service';
import {createSession,listSessions} from './features/sessions/service';
import {RoomCountField} from './features/sessions/RoomCountField';
import {SessionRoomCountEditor} from './features/sessions/SessionRoomCountEditor';
import {SessionList} from './features/sessions/SessionList';
import {BatchDeleteDialog} from './features/sessions/BatchDeleteDialog';
import {defaultWorkSession,groupSessionsByDate,sessionDateGroups,sessionDateLabels} from './features/sessions/sessionDates';
import {DEFAULT_ROOM_COUNT,getRoomCount,isValidRoomCount} from './features/room/status';
import {listParticipants} from './features/schedule/service';
import {RosterManager} from './features/roster/RosterManager';
import {RegistrationPreparationStatus} from './features/roster/RegistrationPreparationStatus';
import {SessionProgressSummary} from './features/workflow/SessionProgressSummary';
import {WorkflowCheckin} from './features/workflow/WorkflowCheckin';
import {WorkflowModeField} from './features/workflow/WorkflowModeField';
import {getWorkflowMode,isSimpleSession,workflowModeLabels} from './features/workflow/mode';
import {clearPreparedSchedule} from './features/roster/db';
import {UltrasoundConsole} from './features/console/Console';
import {UltrasoundRoom} from './features/room/UltrasoundRoom';
import {RoomStatusOverview} from './features/room/RoomStatusOverview';
import {subscribeParticipants,subscribeSessions} from './features/sync/realtime';
import {createRefreshCoalescer,type RefreshCoalescer} from './features/sync/refresh';
import {clearSessionSchedule,deleteSession} from './features/sessions/management';
import {cleanupSummary} from './features/cleanup/summary';
import {listExaminations} from './features/examination/service';
import {buildCheckinReport} from './features/export/statistics';
import type {Participant,Session,WorkflowMode} from './types';
import {friendlyError} from './lib/errors';
import {canUsePage,firstAllowedPage,getAllowedPages,permissionAccessMessage,type WorkPage} from './features/auth/permissions';
import {useStaffPermissions} from './features/auth/useStaffPermissions';
import {useRoomClaims} from './features/room/useRoomClaims';
import {taiwanToday} from './lib/time';
import {PublicBoardSettings} from './features/public-board/PublicBoardSettings';

export default function App(){
  const[auth,setAuth]=useState<AuthSession|null>(null);
  const[checking,setChecking]=useState(true);
  const[sessions,setSessions]=useState<Session[]>([]);
  const[current,setCurrent]=useState<Session|null>(null);
  const[participants,setParticipants]=useState<Participant[]>([]);
  const[participantSummarySource,setParticipantSummarySource]=useState<{sessionId:string;version:number}|null>(null);
  const[notice,setNotice]=useState('');
  const[busy,setBusy]=useState(false);
  const[page,setPage]=useState<WorkPage>('registration');
  const[pageOwner,setPageOwner]=useState<string|null>(null);
  const userId=auth?.user.id??null;
  const access=useStaffPermissions(userId);
  const allowedPages=getAllowedPages(access.permissions);
  const effectivePage=pageOwner===userId&&canUsePage(access.permissions,page)?page:firstAllowedPage(access.permissions);
  // Keep the lease controller outside the permission render guard. A focus
  // check or brief connection failure must not release an otherwise valid lease.
  const leaseContext=useRef<{userId:string;session:Session}|null>(null);
  if(access.ready){
    if(effectivePage==='room'&&userId){
      if(current)leaseContext.current={userId,session:current};
    }else leaseContext.current=null;
  }else if(leaseContext.current?.userId!==userId||(!access.loading&&!access.error))leaseContext.current=null;
  const leaseSession=leaseContext.current?.userId===userId?leaseContext.current.session:null;
  const roomClaims=useRoomClaims(leaseSession?.id??null,leaseSession?.roomCount,localStorage.getItem('itri-ultrasound-room'));
  const sessionRequest=useRef(0);
  const participantRequest=useRef(0);
  const participantRevision=useRef(0);
  const authRequest=useRef(0);
  const authenticatedUser=useRef<string|null>(null);
  const signingOut=useRef(false);
  const batchRegistration=useRef(false);
  batchRegistration.current=effectivePage==='registration';
  const activeSessionId=useRef(current?.id??null);activeSessionId.current=current?.id??null;
  const participantIds=useRef<ReadonlySet<string>>(new Set());
  participantIds.current=new Set(participants.filter(person=>person.sessionId===current?.id).map(person=>person.id));
  const sessionRefresh=useRef<{version:number;controller:RefreshCoalescer}|null>(null);
  const participantRefresh=useRef<{version:number;sessionId:string;controller:RefreshCoalescer}|null>(null);
  const accessKey=[userId,access.ready,access.permissions?.canRegistration,access.permissions?.canConsole,access.permissions?.canRoom].join(':');
  const workAccess=useRef({key:accessKey,userId,ready:access.ready,permissions:access.permissions,version:0});
  if(workAccess.current.key!==accessKey){
    workAccess.current={key:accessKey,userId,ready:access.ready,permissions:access.permissions,version:workAccess.current.version+1};
    sessionRequest.current++;participantRequest.current++;
  }
  const accessVersion=workAccess.current.version;
  const currentId=current?.id??null;

  const readSessions=useCallback(async()=>{
    const context=workAccess.current;
    if(!context.ready)return;
    const request=++sessionRequest.current;
    try{
      const values=await listSessions();
      if(!workAccess.current.ready||context.version!==workAccess.current.version||request!==sessionRequest.current)return;
      if(leaseContext.current&&!values.some(value=>value.id===leaseContext.current?.session.id))leaseContext.current=null;
      setSessions(values);
      setCurrent(previous=>values.find(x=>x.id===previous?.id)??values.find(x=>x.id===leaseContext.current?.session.id)??values.find(x=>x.id===localStorage.getItem('itri-current-session'))??defaultWorkSession(values,taiwanToday()));
    }catch(error){
      if(context.version===workAccess.current.version&&workAccess.current.ready&&request===sessionRequest.current)throw error;
    }
  },[]);
  const reloadSessions=useCallback(async()=>{
    const context=workAccess.current;
    const scope=sessionRefresh.current;
    if(context.ready&&scope?.version===context.version){
      sessionRequest.current++;
      await scope.controller.refresh(true);
    }
  },[]);
  const reloadParticipants=useCallback(async(session?:Session|null)=>{
    const context=workAccess.current;
    const scope=participantRefresh.current;
    const id=session===undefined?activeSessionId.current:session?.id??null;
    if(context.ready&&scope?.version===context.version&&scope.sessionId===id&&id===activeSessionId.current){
      participantRequest.current++;participantRevision.current++;
      await scope.controller.refresh(true);
    }
  },[]);

  useEffect(()=>{
    if(!supabase){setChecking(false);return;}
    let active=true;
    const generation=authRequest.current;
    void supabase.auth.getSession().then(({data})=>{
      if(active&&generation===authRequest.current){authenticatedUser.current=data.session?.user.id??null;setAuth(data.session);setChecking(false);}
    }).catch(error=>{if(active&&generation===authRequest.current){setChecking(false);setNotice(friendlyError(error));}});
    const{data:{subscription}}=supabase.auth.onAuthStateChange((_event,next)=>{
      authRequest.current++;
      if(active){authenticatedUser.current=next?.user.id??null;setAuth(next);setChecking(false);}
    });
    return()=>{active=false;subscription.unsubscribe();};
  },[]);
  useEffect(()=>{
    if(!access.ready){setSessions([]);setCurrent(null);setParticipants([]);setNotice('');}
  },[access.ready,userId]);
  useEffect(()=>{
    if(access.ready&&effectivePage){setPage(effectivePage);setPageOwner(userId);}
  },[access.ready,effectivePage,userId]);
  useEffect(()=>{
    if(!access.ready)return;
    const scope={version:accessVersion,controller:createRefreshCoalescer(readSessions)};
    sessionRefresh.current=scope;
    const showError=(error:unknown)=>{if(workAccess.current.ready&&workAccess.current.version===scope.version)setNotice(friendlyError(error));};
    const refresh=(invalidate=true)=>{
      if(invalidate)sessionRequest.current++;
      void scope.controller.schedule(invalidate).catch(showError);
    };
    const unsubscribe=subscribeSessions(()=>refresh(),status=>{if(status==='SUBSCRIBED')refresh(false);});
    void scope.controller.refresh().catch(showError);
    return()=>{unsubscribe();scope.controller.dispose();if(sessionRefresh.current===scope)sessionRefresh.current=null;};
  },[access.ready,userId,accessVersion,readSessions]);
  useEffect(()=>{
    setParticipantSummarySource(null);
    if(!access.ready||!currentId){setParticipants([]);return;}
    const version=accessVersion;
    // PK-only DELETE events can precede the first list response. Tombstones
    // prevent that response from restoring a deleted participant.
    const deletedIds=new Set<string>();
    let active=true;
    const scope={version,sessionId:currentId,controller:createRefreshCoalescer(async()=>{
      if(!active||!workAccess.current.ready||version!==workAccess.current.version||currentId!==activeSessionId.current)return;
      const request=++participantRequest.current;
      const isCurrent=()=>active&&workAccess.current.ready&&version===workAccess.current.version&&request===participantRequest.current&&currentId===activeSessionId.current;
      try{
        let values=await listParticipants(currentId);
        if(!isCurrent())return;
        if(values.some(person=>deletedIds.has(person.id))){
          setParticipantSummarySource(null);
          values=await listParticipants(currentId);
          if(!isCurrent())return;
          if(values.some(person=>deletedIds.has(person.id)))throw new Error('受檢名單正在同步，請重新讀取。');
        }
        setParticipants(values);
        setParticipantSummarySource({sessionId:currentId,version});
      }catch(error){
        if(isCurrent()){
          setParticipantSummarySource(null);
          throw error;
        }
      }
    })};
    participantRefresh.current=scope;
    const showError=(error:unknown)=>{if(active&&workAccess.current.ready&&version===workAccess.current.version&&currentId===activeSessionId.current)setNotice(friendlyError(error));};
    const refresh=(invalidate=true)=>{
      if(invalidate){participantRequest.current++;participantRevision.current++;}
      void scope.controller.schedule(invalidate).catch(showError);
    };
    const unsubscribe=subscribeParticipants(currentId,()=>refresh(),{
      getKnownParticipantIds:()=>participantIds.current,
      onDelete:id=>{deletedIds.add(id);},
      onStatus:status=>{if(status==='SUBSCRIBED')refresh(false);},
    });
    void scope.controller.refresh().catch(showError);
    return()=>{
      active=false;
      unsubscribe();scope.controller.dispose();
      if(participantRefresh.current===scope)participantRefresh.current=null;
    };
  },[access.ready,userId,accessVersion,currentId]);
  useEffect(()=>{if(access.ready&&currentId)localStorage.setItem('itri-current-session',currentId);},[access.ready,currentId]);

  if(checking)return <Shell><div className="grid min-h-[60vh] place-items-center text-slate-500">正在確認登入狀態…</div></Shell>;
  if(!auth)return <Shell><Login onLogin={async(email,password)=>{
    setBusy(true);
    try{const{data,error}=await signIn(email,password);if(error)throw error;authenticatedUser.current=data.session?.user.id??null;setAuth(data.session);}
    catch(error){throw new Error(friendlyError(error));}
    finally{setBusy(false);}
  }} busy={busy}/></Shell>;
  const header=<div className="system-user"><span>{access.permissions?.displayName||auth.user.email}</span><button disabled={busy} onClick={async()=>{
    signingOut.current=true;
    setBusy(true);
    try{await roomClaims.release().catch(()=>false);await signOut();}
    catch(error){setNotice(friendlyError(error));}
    finally{signingOut.current=false;setBusy(false);}
  }}><LogOut size={17}/>登出</button></div>;
  if(!access.ready||!effectivePage)return <Shell header={header}>
    <div role={access.loading?'status':'alert'} className="mx-auto mt-10 max-w-xl rounded-2xl bg-white p-6 text-center font-bold text-slate-700">
      {access.loading?'正在確認系統權限…':access.error||permissionAccessMessage(access.permissions)}
    </div>
    {notice&&<Notice text={notice} clear={()=>setNotice('')}/>}
  </Shell>;

  const selectSession=(id:string)=>{
    if(!workAccess.current.ready)return;
    const next=sessions.find(x=>x.id===id)??null;
    if(!next)leaseContext.current=null;
    activeSessionId.current=next?.id??null;participantRequest.current++;
    setParticipants([]);setParticipantSummarySource(null);setCurrent(next);
  };
  const canManageRegistration=()=>workAccess.current.ready&&workAccess.current.userId===userId&&canUsePage(workAccess.current.permissions,'registration');
  const canManageSession=(id:string)=>canManageRegistration()&&activeSessionId.current===id&&sessions.some(session=>session.id===id);
  const canRunBatch=()=>batchRegistration.current&&!signingOut.current&&authenticatedUser.current===userId
    &&workAccess.current.version===accessVersion&&canManageRegistration();
  const batchSessionDeleted=(id:string)=>{
    if(authenticatedUser.current!==userId||!canManageRegistration())return;
    if(localStorage.getItem('itri-current-session')===id)localStorage.removeItem('itri-current-session');
    sessionRequest.current++;
    setSessions(previous=>previous.filter(session=>session.id!==id));
    if(activeSessionId.current===id){
      activeSessionId.current=null;
      participantRequest.current++;participantRevision.current++;
      setParticipants([]);setParticipantSummarySource(null);
      setCurrent(previous=>previous?.id===id?null:previous);
    }
  };
  const registrationNotice=(message:string)=>{if(canManageRegistration())setNotice(message);};
  const currentParticipants=participants.filter(person=>person.sessionId===current?.id);
  const participantsReady=participantSummarySource?.sessionId===currentId&&participantSummarySource.version===accessVersion;
  const workSessionGroups=effectivePage==='registration'?null:groupSessionsByDate(sessions,taiwanToday());
  const labels:Record<WorkPage,string>={registration:'健檢報到站',console:'超音波控制台',room:'超音波診間'};
  return <Shell room={effectivePage==='room'} navigation={<nav className="system-navigation" aria-label="工作站導覽">
    {allowedPages.map(value=><button key={value} className={effectivePage===value?'is-active':''} onClick={()=>{if(canUsePage(access.permissions,value)){batchRegistration.current=value==='registration';setPage(value);}}}>{labels[value]}</button>)}
  </nav>} header={header}>
    {notice&&<Notice text={notice} clear={()=>setNotice('')}/>}
    {workSessionGroups&&<label className="mb-3 flex flex-wrap items-center gap-2 text-sm font-bold text-slate-700">
      工作場次<select className="input min-h-10 w-auto max-w-full" aria-label="工作場次" value={current?.id??''} onChange={event=>selectSession(event.target.value)}>
        <option value="">選擇場次</option>
        {sessionDateGroups.map(group=>workSessionGroups[group].length>0&&<optgroup key={group} label={sessionDateLabels[group]}>
          {workSessionGroups[group].map(value=><option key={value.id} value={value.id}>{value.sessionDate}｜{value.companyName}{value.status==='closing'?'｜關閉處理中':''}</option>)}
        </optgroup>)}
      </select>
    </label>}
    {effectivePage==='registration'?<Registration key={auth.user.id} authId={auth.user.id} participantRevision={participantRevision} sessions={sessions} current={current} participants={currentParticipants} participantsReady={participantsReady} canManageSession={canManageSession} canRunBatch={canRunBatch} onBatchDeleted={batchSessionDeleted} onBatchRefresh={reloadSessions} onSelect={selectSession} onCreated={async session=>{
      if(!canManageRegistration())return;
      await reloadSessions();
      if(!canManageRegistration())return;
      setCurrent(session);setNotice('場次建立成功。');
    }} onImported={async message=>{if(!canManageRegistration())return;await reloadParticipants();registrationNotice(message);}} onCheckedIn={async()=>{if(canManageRegistration())await reloadParticipants();}} onManaged={async(message,refreshTarget)=>{
      if(!canManageRegistration())return;await reloadSessions();if(!canManageRegistration())return;
      if(refreshTarget)await reloadParticipants(refreshTarget);
      registrationNotice(message);
    }} setNotice={registrationNotice}/>:effectivePage==='console'?<UltrasoundConsole canRoom={access.permissions?.canRoom===true} current={current} participants={currentParticipants} participantsReady={participantsReady} onChanged={()=>reloadParticipants(current)} onError={message=>setNotice('操作失敗：'+friendlyError(message))}/>:<UltrasoundRoom historyAccount={auth.user.id} current={current} participants={currentParticipants} participantsReady={participantsReady} claimState={roomClaims} onChanged={()=>reloadParticipants(current)}/>}
  </Shell>;
}

function Shell({children,header,navigation,room=false}:{children:React.ReactNode;header?:React.ReactNode;navigation?:React.ReactNode;room?:boolean}){return <div className={`min-h-screen bg-slate-50 text-slate-900 ${room?'pb-0':'pb-20'}`}><header className="system-header"><div className="system-toolbar"><div className="system-brand"><span className="system-logo"><Activity/></span><h1>超音波健檢系統</h1></div>{navigation}{header??<span className={`rounded-full px-3 py-1 text-xs font-bold ${isSupabaseConfigured?'bg-emerald-100 text-emerald-800':'bg-amber-100 text-amber-800'}`}>{isSupabaseConfigured?'雲端已連線':'尚未設定雲端'}</span>}</div></header><main className={`mx-auto max-w-7xl p-4 ${room?'pb-0 md:pb-0':'md:p-6'}`}>{children}</main></div>}
function Notice({text,clear}:{text:string;clear:()=>void}){return <div role="status" className="mb-4 flex justify-between rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-900"><span>{text}</span><button aria-label="關閉訊息" className="font-bold" onClick={clear}>×</button></div>}
function Login({onLogin,busy}:{onLogin:(email:string,password:string)=>Promise<void>;busy:boolean}){const[email,setEmail]=useState('');const[password,setPassword]=useState('');const[error,setError]=useState('');return <div className="mx-auto mt-10 max-w-md rounded-2xl bg-white p-6 shadow-sm"><Title title="工作人員登入" subtitle="請使用受管理的 Supabase Auth 工作人員帳號。"/><form onSubmit={async e=>{e.preventDefault();setError('');try{await onLogin(email,password);}catch(reason){setError(friendlyError(reason));}}} className="space-y-4"><label className="block"><span className="label">Email</span><input className="input" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label className="block"><span className="label">Password</span><input className="input" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>{error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}<button disabled={busy||!isSupabaseConfigured} className="primary w-full disabled:opacity-40">{busy?'登入中…':'登入'}</button></form></div>}

function Registration({authId,participantRevision,sessions,current,participants,participantsReady,canManageSession,canRunBatch,onBatchDeleted,onBatchRefresh,onSelect,onCreated,onImported,onCheckedIn,onManaged,setNotice}:{authId:string;participantRevision:{current:number};sessions:Session[];current:Session|null;participants:Participant[];participantsReady:boolean;canManageSession:(id:string)=>boolean;canRunBatch:()=>boolean;onBatchDeleted:(id:string)=>void;onBatchRefresh:()=>Promise<void>;onSelect:(id:string)=>void;onCreated:(s:Session)=>Promise<void>;onImported:(s:string)=>Promise<void>;onCheckedIn:()=>Promise<void>;onManaged:(message:string,refreshTarget?:Session)=>Promise<void>;setNotice:(s:string)=>void}){
  const[view,setView]=useState<'work'|'sessions'|'roster'>('work');const[date,setDate]=useState(taiwanToday);const[company,setCompany]=useState('');const[roomCount,setRoomCount]=useState(DEFAULT_ROOM_COUNT);const[workflowMode,setWorkflowMode]=useState<WorkflowMode>('standard');const[busy,setBusy]=useState(false);const[manage,setManage]=useState<Session|null>(null);const simple=isSimpleSession(current);
  const[batchTargets,setBatchTargets]=useState<Session[]|null>(null);
  const closeBatch=useCallback(()=>setBatchTargets(null),[]);
  const dateInput=useRef<HTMLInputElement>(null);
  const copySessionSettings=()=>{
    if(!current||busy)return;
    setCompany(current.companyName);
    setWorkflowMode(getWorkflowMode(current));
    setRoomCount(getRoomCount(current.roomCount));
    setDate('');
    dateInput.current?.focus();
  };
  if(view==='roster')return <section><ManagementHeader title="名單管理" onBack={()=>setView('work')}/>{current?<RosterManager key={current.id} current={current} canUpload={()=>canManageSession(current.id)} participants={participants} onUploaded={onImported} setNotice={setNotice}/>:<Empty text="請先到場次管理建立或選擇場次。"/>}</section>;
  if(view==='sessions')return <section>
    <ManagementHeader title="場次管理" onBack={()=>setView('work')}/>
    <div className="mx-auto grid max-w-4xl items-start gap-5 lg:grid-cols-2">
      <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm"><h3 className="text-lg font-black">建立今日場次</h3><label className="block"><span className="label">公司名稱</span><input className="input" value={company} onChange={e=>setCompany(e.target.value)}/></label><label className="block"><span className="label">健檢日期</span><input ref={dateInput} type="date" className="input" value={date} onChange={e=>setDate(e.target.value)}/></label><WorkflowModeField value={workflowMode} onChange={setWorkflowMode} disabled={busy}/><RoomCountField value={roomCount} onChange={setRoomCount} disabled={busy}/><button disabled={busy||!company.trim()||!date||!isValidRoomCount(roomCount)} className="primary w-full disabled:opacity-40" onClick={async()=>{setBusy(true);try{await onCreated(await createSession(company,date,authId,roomCount,workflowMode));setCompany('');setRoomCount(DEFAULT_ROOM_COUNT);setWorkflowMode('standard');}catch(e){setNotice(friendlyError(e));}finally{setBusy(false);}}}>建立場次</button></div>
      <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <SessionList sessions={sessions} current={current} onSelect={onSelect} onBatch={targets=>{
          if(!busy&&!manage&&targets.length&&canRunBatch())setBatchTargets(open=>open??targets);
        }}/>
        {current&&<div className="space-y-4 break-words border-t border-slate-200 pt-4" aria-label="當前選取場次">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-black">當前選取場次</h3>
            <button type="button" className="secondary min-h-10 px-3 text-sm" onClick={()=>onSelect('')}>取消選取場次</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="secondary min-h-10 px-3 text-sm disabled:opacity-40" disabled={busy} onClick={copySessionSettings}>複製場次</button>
            <p className="text-sm text-slate-600">僅帶入基本設定，不包含受檢者資料。</p>
          </div>
          <SessionRoomCountEditor key={current.id} session={current} onSaved={async updated=>{await onManaged(`超音波診間數量已更新為 ${getRoomCount(updated.roomCount)} 間。`);}}/>
          <SessionExportPanel key={`export:${current.id}`} session={current} participantRevision={participantRevision} canStart={()=>canManageSession(current.id)} participants={participants} participantsReady={participantsReady} setNotice={setNotice}/>
          <section className="space-y-2">
            <h4 className="font-black">場次資料管理</h4>
            <button className="secondary w-full border-amber-400 text-amber-900" onClick={()=>setManage(open=>open??current)}><Settings size={18}/>{simple?'清除資料或刪除場次':'清除排程或刪除場次'}</button>
          </section>
        </div>}
      </div>
    </div>
    {batchTargets&&<BatchDeleteDialog targets={batchTargets} userId={authId} canRun={canRunBatch}
      onCloudDeleted={onBatchDeleted} onRefresh={onBatchRefresh} onNotice={setNotice} onClose={closeBatch}/>}
    {manage&&<SessionManager key={manage.id} session={current?.id===manage.id?current:manage}
      participants={current?.id===manage.id&&participantsReady?participants:null} canStart={()=>canManageSession(manage.id)}
      onClose={()=>setManage(null)}
      onLocalFailure={()=>setNotice(`${manage.companyName}（${manage.sessionDate}）雲端操作已完成，此瀏覽器的本機排程資料尚未清除。`)}
      onDone={async(deleted,message)=>{
        try{await onManaged(message,deleted?undefined:manage);}
        catch(error){setNotice(`${message}畫面同步失敗，請重新整理。${friendlyError(error)}`);}
        finally{setManage(null);}
      }}/>}
  </section>;
  return <section className="registration-workspace"><div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h2 className="text-2xl font-black">健檢報到站</h2><p className="mt-1 text-base font-bold text-teal-900">{current?`${current.companyName} ｜ ${current.sessionDate.replaceAll('-','/')} ｜ ${workflowModeLabels[getWorkflowMode(current)]}`:'請選擇工作場次'}</p></div><div className="flex gap-2"><button className="secondary" onClick={()=>setView('sessions')}><Settings size={18}/>場次管理</button><button className="secondary" onClick={()=>setView('roster')}><ClipboardList size={18}/>名單管理</button></div></div>{current&&<><div className="mb-3"><SessionProgressSummary session={current} participants={participants} participantsReady={participantsReady}/></div><RegistrationPreparationStatus key={authId} session={current}/><RoomStatusOverview sessionId={current.id} roomCount={current.roomCount}/></>}<WorkflowCheckin key={current?.id??'no-session'} current={current} participants={participants} onSuccess={onCheckedIn} setNotice={setNotice}/></section>
}
function SessionExportPanel({session,participants,participantsReady,canStart,participantRevision,setNotice}:{session:Session;participantRevision:{current:number};participants:Participant[];participantsReady:boolean;canStart:()=>boolean;setNotice:(message:string)=>void}){
  const[exporting,setExporting]=useState<'checkin'|'ultrasound'|null>(null);const report=buildCheckinReport(participants);const exportActive=useRef(true);const simple=isSimpleSession(session);
  const summary=participantsReady?cleanupSummary(participants):null;
  const count=(value:number)=>participantCount(participantsReady?value:undefined);
  useEffect(()=>{exportActive.current=true;return()=>{exportActive.current=false;};},[]);
  const run=async(kind:'checkin'|'ultrasound')=>{
    const active=()=>exportActive.current&&canStart();
    if(!active())return;
    const revision=participantRevision.current;
    const verifySnapshot=()=>{
      if(participantRevision.current!==revision)throw new Error('受檢名單正在同步，請重新匯出。');
    };
    setExporting(kind);
    try{
      const freshParticipants=await listParticipants(session.id);
      if(!active())return;
      if(kind==='checkin'){
        const {downloadCheckinReport}=await import('./features/export/sessionExport');
        if(!active())return;
        verifySnapshot();
        downloadCheckinReport(session,freshParticipants);
        setNotice('今日報到狀況 Excel 已完成下載。');return;
      }
      const examinations=await listExaminations(freshParticipants.map(person=>person.id));
      if(!active())return;
      verifySnapshot();
      if(!examinations.length){setNotice('此場次目前尚無超音波檢查紀錄。');return;}
      const {downloadUltrasoundReport}=await import('./features/export/sessionExport');
      if(!active())return;
      verifySnapshot();
      downloadUltrasoundReport(session,freshParticipants,examinations);
      const inProgress=examinations.filter(item=>item.status==='in_progress').length;
      setNotice(inProgress?`今日超音波狀況 Excel 已完成下載；目前仍有 ${inProgress} 人檢查中，完成統計僅計入已完成檢查。`:'今日超音波狀況 Excel 已完成下載。');
    }catch(error){if(active())setNotice(`匯出失敗：${friendlyError(error)}`);}
    finally{if(exportActive.current)setExporting(null);}
  };
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3">
      <Stat label="公司名稱" value={session.companyName}/>
      <Stat label="健檢日期" value={session.sessionDate}/>
      <Stat label="場次模式" value={workflowModeLabels[getWorkflowMode(session)]}/>
      {!simple&&<Stat label="今日排程" value={count(participants.length)}/>}
      <Stat label="已報到" value={count(report.checkedIn.length)}/>
      {!simple&&<Stat label="未報到" value={count(report.notCheckedIn.length)}/>}
      <Stat label="已完成超音波" value={participantCount(summary?.completed)}/>
      <Stat label="已報到未完成" value={participantCount(summary?.checkedInIncomplete)}/>
      <Stat label="檢查中" value={participantCount(summary?.inProgress)}/>
      <Stat label="超音波診間" value={`${getRoomCount(session.roomCount)}間`}/>
      <Stat label="場次狀態" value={session.status}/>
    </dl>
    <div className="rounded-xl border border-teal-100 p-4">
      <h4 className="mb-3 font-black"><FileSpreadsheet className="mr-2 inline text-teal-700" size={20}/>資料匯出</h4>
      <div className="grid gap-2">
        <button className="primary w-full disabled:opacity-50" disabled={exporting!==null} onClick={()=>void run('checkin')}><FileSpreadsheet size={18}/>{exporting==='checkin'?'正在整理 Excel……':'匯出今日報到狀況'}</button>
        <button className="secondary w-full disabled:opacity-50" disabled={exporting!==null} onClick={()=>void run('ultrasound')}><FileSpreadsheet size={18}/>{exporting==='ultrasound'?'正在整理 Excel……':'匯出今日超音波狀況'}</button>
      </div>
    </div>
  </div>;
}
function ManagementHeader({title,onBack}:{title:string;onBack:()=>void}){return <header className="mb-5 flex items-center gap-4 border-b border-slate-200 pb-4"><button className="secondary" onClick={onBack}><ArrowLeft size={19}/>返回報到站</button><div><h2 className="text-2xl font-black">{title}</h2><p className="text-sm text-slate-500">管理作業完成後，可返回現場工作畫面。</p></div></header>}
function SessionManager({session,participants,canStart,onClose,onLocalFailure,onDone}:{
  session:Session;participants:Participant[]|null;canStart:()=>boolean;
  onClose:()=>void;onLocalFailure:()=>void;onDone:(deleted:boolean,message:string)=>Promise<void>;
}){
  const[action,setAction]=useState<'clear'|'delete'|null>(null);
  const[phrase,setPhrase]=useState('');
  const[busy,setBusy]=useState(false);
  const[cloudDone,setCloudDone]=useState(false);
  const[error,setError]=useState('');
  const[targetInvalidated,setTargetInvalidated]=useState(false);
  const executing=useRef(false);
  const summary=participants===null?null:cleanupSummary(participants);
  const simple=isSimpleSession(session);
  const deleting=action==='delete';
  const confirmation=deleting?'刪除場次':simple?'清除報到資料':'清除排程';
  const clearLabel=simple?'清除本場次報到資料':'清除今日排程';
  const clearScope=simple
    ?'清除本場次受檢者、報到號碼、診間租約及相關檢查紀錄，並重設取號。場次設定仍保留，可繼續使用。'
    :'清除本場次受檢者、今日排程、報到及相關檢查紀錄。場次設定仍保留，可繼續使用。';
  const deleteScope='刪除本場次及相關雲端作業資料，包括受檢者、報到與檢查紀錄。';
  const validTarget=canStart();
  const targetChanged=(!validTarget||targetInvalidated)&&!busy&&!cloudDone;
  const risky=Boolean(summary&&(summary.checkedIn>0||summary.completed>0));
  useEffect(()=>{
    if(!validTarget&&!busy&&!cloudDone)setTargetInvalidated(true);
  },[validTarget,busy,cloudDone]);

  const execute=async()=>{
    if(executing.current||!action||(!cloudDone&&(targetInvalidated||!canStart()||phrase!==confirmation)))return;
    executing.current=true;
    setBusy(true);
    setError('');
    try{
      if(!cloudDone){
        try{
          if(deleting)await deleteSession(session.id);
          else await clearSessionSchedule(session.id);
        }catch(reason){
          setError(`雲端操作失敗，未變更本機資料：${friendlyError(reason)}`);
          return;
        }
        setCloudDone(true);
      }
      try{
        await clearPreparedSchedule(session.id);
      }catch(reason){
        setError(`雲端已完成，但目前裝置的本機排程資料清除失敗，請重試本機清除。${friendlyError(reason)}`);
        onLocalFailure();
        return;
      }
      if(deleting&&localStorage.getItem('itri-current-session')===session.id)localStorage.removeItem('itri-current-session');
      const message=deleting?'場次及其雲端作業資料已刪除；公司大名單未受影響。'
        :simple?'本場次報到與相關作業資料已清除；場次與公司大名單仍保留。'
        :'今日排程與相關作業資料已清除；場次與公司大名單仍保留。';
      await onDone(deleting,message);
    }finally{
      executing.current=false;
      setBusy(false);
    }
  };
  const close=()=>{if(!executing.current)onClose();};
  const cancel=()=>{
    if(executing.current)return;
    setAction(null);
    setPhrase('');
    setError('');
  };
  return <div className="fixed inset-0 z-50 grid grid-cols-1 bg-slate-950/60 p-3" role="dialog" aria-modal="true" aria-label="管理場次">
    <div className="m-auto max-h-full w-full min-w-0 max-w-2xl overflow-auto break-words rounded-2xl bg-white shadow-2xl">
      <header className="flex items-center justify-between gap-2 border-b p-5">
        <h2 className="text-xl font-black">場次資料管理</h2>
        <button type="button" disabled={busy} className="secondary min-h-10 px-3" onClick={close} aria-label="關閉"><X/></button>
      </header>
      <div className="space-y-5 p-4 sm:p-5">
        <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3">
          <Stat label="公司名稱" value={session.companyName}/>
          <Stat label="健檢日期" value={session.sessionDate}/>
          {!cloudDone&&<>
            <Stat label="場次模式" value={workflowModeLabels[getWorkflowMode(session)]}/>
            {!simple&&<Stat label="今日排程" value={participantCount(summary?.total)}/>}
            <Stat label="已報到" value={participantCount(summary?.checkedIn)}/>
            {!simple&&<Stat label="未報到" value={participantCount(summary&&summary.total-summary.checkedIn)}/>}
            <Stat label="已完成檢查" value={participantCount(summary?.completed)}/>
            <Stat label="已報到未完成" value={participantCount(summary?.checkedInIncomplete)}/>
            <Stat label="檢查中" value={participantCount(summary?.inProgress)}/>
            <Stat label="超音波診間" value={`${getRoomCount(session.roomCount)}間`}/>
            <Stat label="場次狀態" value={session.status}/>
          </>}
        </dl>
        {targetChanged?<p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-900">原操作場次已變更或無法存取。請關閉視窗，再開啟要管理的場次。</p>
          :cloudDone?<div className="space-y-3">
            <h3 className="font-black">完成本機清除</h3>
            {error&&<p role="alert" className="rounded-lg bg-red-100 p-3 text-red-900">{error}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" disabled={busy} className="danger px-3 disabled:opacity-40" onClick={()=>void execute()}>{busy?'處理中…':'重試本機清除'}</button>
            </div>
          </div>
          :!action?<div className="space-y-4">
            <PublicBoardSettings key={session.id} session={session} disabled={busy}/>
            <p className="text-sm text-slate-700">可在場次詳情匯出 Excel。清除或刪除會處理本場次資料，兩項操作均保留公司本機大名單、歷年超音波資料、其他場次與已下載的 Excel。</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <button type="button" className="secondary w-full border-amber-400 px-3 text-amber-900" onClick={()=>setAction('clear')}>{clearLabel}</button>
                <p className="text-sm text-slate-700">{clearScope}</p>
              </div>
              <div className="space-y-2">
                <button type="button" className="danger w-full px-3" onClick={()=>setAction('delete')}>刪除整個場次</button>
                <p className="text-sm text-slate-700">{deleteScope}</p>
              </div>
            </div>
          </div>
          :<div className={`rounded-xl border-2 p-4 sm:p-5 ${risky?'border-red-500 bg-red-50':'border-amber-400 bg-amber-50'}`}>
            <div className="flex gap-3">
              <AlertTriangle className="shrink-0 text-red-700"/>
              <div className="min-w-0 space-y-2">
                <h3 className="text-lg font-black">{deleting?'確定要刪除這個健檢場次？':`確定要${clearLabel}？`}</h3>
                <p>公司：{session.companyName}<br/>日期：{session.sessionDate}</p>
                <p>{deleting?deleteScope:clearScope} 也會清除目前瀏覽器的本場次整理排程及上傳狀態。公司本機大名單、歷年超音波資料、其他場次與已下載的 Excel 均保留。</p>
                <p>如需保留本場次報到及超音波檢查紀錄，請先完成 Excel 匯出。Excel 為作業紀錄報表，無法用來完整還原場次。</p>
                {summary&&summary.checkedInIncomplete>0&&<p className={`font-bold ${summary.inProgress>0?'text-red-800':'text-amber-900'}`}>
                  目前仍有 {summary.checkedInIncomplete} 位已報到受檢者尚未完成檢查{summary.inProgress>0?`，其中 ${summary.inProgress} 位正在檢查中`:''}。請確認現場作業狀況再{deleting?'刪除':'清除'}。
                </p>}
                {!summary&&<p>尚未確認此場次的最新人數，請確認現場作業狀況。</p>}
                <p className="text-red-800">此操作無法從目前系統直接復原。</p>
              </div>
            </div>
            <label className="mt-4 block">
              <span className="label">請輸入「{confirmation}」以確認</span>
              <input autoFocus className="input" value={phrase} onChange={event=>setPhrase(event.target.value)} disabled={busy}/>
            </label>
            {error&&<p role="alert" className="mt-3 rounded-lg bg-red-100 p-3 text-red-900">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-3">
              <button type="button" disabled={busy} className="secondary px-3" onClick={cancel}>取消</button>
              <button type="button" disabled={busy||phrase!==confirmation||!validTarget} className="danger px-3 disabled:opacity-40" onClick={()=>void execute()}>{busy?'處理中…':deleting?'確認刪除':'確認清除'}</button>
            </div>
          </div>}
      </div>
    </div>
  </div>;
}
function participantCount(count:number|null|undefined){return count==null?'尚未確認':`${count} 人`;}
function Stat({label,value}:{label:string;value:string}){return <div><dt className="text-xs font-bold text-slate-500">{label}</dt><dd className="mt-1 font-black">{value}</dd></div>}
function Title({title,subtitle}:{title:string;subtitle:string}){return <div className="mb-5"><h2 className="text-2xl font-black">{title}</h2><p className="mt-1 text-slate-500">{subtitle}</p></div>}
function Empty({text}:{text:string}){return <div className="grid min-h-36 place-items-center text-center text-slate-400">{text}</div>}
