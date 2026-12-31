import {useEffect,useMemo,useRef,useState} from 'react';
import {Bell,Plus,X} from 'lucide-react';
import type {Examination,Participant,Session,UltrasoundItemName,WorkStatus} from '../../types';
import {ultrasoundItemNames} from '../../types';
import {formatAdditionalExaminationError,formatError,formatPromotionError} from '../../lib/errors';
import {callParticipant,cancelPromotedParticipant,promoteWaitingParticipant,updateWaitingStatus} from './service';
import {areValidUltrasoundItems,completedItems,enqueueAdditionalExamination,listExaminations,remainingPlannedItemsForParticipant} from '../examination/service';
import {getRoomCount,getRoomIds,getRoomNumber,isRoomEnabled,normalizeRoomId,roomStatusDotClasses,roomStatusLabels} from '../room/status';
import {useRoomStates} from '../room/useRoomStates';
import {subscribeExaminations} from '../sync/realtime';
import {createRefreshCoalescer} from '../sync/refresh';
import {getQueueNumber,isSimpleSession} from '../workflow/mode';
import {getAssignedRoom,sortConsoleRows,type ConsoleSortDirection,type ConsoleSortMode} from './sorting';
import {useWaitingQueue} from '../workflow/useWaitingQueue';
import {SessionProgressSummary} from '../workflow/SessionProgressSummary';

const waiting:Extract<WorkStatus,'等候中'|'上廁所'|'心電圖'|'先做其他'>[]=['等候中','上廁所','心電圖','先做其他'];
const statusFilters=['全部','已報到未完成','已完成'] as const;
type StatusFilter=typeof statusFilters[number];
const roomLabel=(roomId:string|null|undefined)=>{
  const number=getRoomNumber(roomId);
  return number?`診間${number}`:null;
};
export function UltrasoundConsole({current,participants,participantsReady,onChanged,onError,canRoom=false}:{current:Session|null;participants:Participant[];participantsReady:boolean;onChanged:()=>Promise<void>;onError:(message:string)=>void;canRoom?:boolean}){
  const simple=isSimpleSession(current);
  const waitingQueue=useWaitingQueue(current,participants,participantsReady);
  const[group,setGroup]=useState<'全部'|Participant['groupCode']>('全部');const[busy,setBusy]=useState('');const[examinations,setExaminations]=useState<Examination[]>([]);const[adding,setAdding]=useState<Participant|null>(null);const[additionalItems,setAdditionalItems]=useState<UltrasoundItemName[]>([]);
  const [confirmedExaminationScope,setConfirmedExaminationScope]=useState<string|null>(null);
  const [sortMode,setSortMode]=useState<ConsoleSortMode>('priority');
  const[sortDirection,setSortDirection]=useState<ConsoleSortDirection>('asc');
  const[search,setSearch]=useState('');
  const[statusFilter,setStatusFilter]=useState<StatusFilter>('全部');
  useEffect(()=>{setSortMode('priority');setSortDirection('asc');setSearch('');setStatusFilter('全部');},[current?.id]);
  const selectSort=(mode:ConsoleSortMode)=>{setSortMode(mode);setSortDirection('asc');};
  const sortByHeader=(mode:ConsoleSortMode)=>{
    setSortDirection(mode!=='priority'&&mode===sortMode&&sortDirection==='asc'?'desc':'asc');
    setSortMode(mode);
  };
  const canRoomRef=useRef(canRoom);canRoomRef.current=canRoom;
  const currentSessionRef=useRef(current?.id);currentSessionRef.current=current?.id;
  const promotionContext=useRef({current,participants,ranks:waitingQueue.ranks});
  promotionContext.current={current,participants,ranks:waitingQueue.ranks};
  const consoleActive=useRef(false);
  useEffect(()=>{consoleActive.current=true;return()=>{consoleActive.current=false;};},[]);
  useEffect(()=>{setAdding(null);setAdditionalItems([]);},[canRoom,current?.id]);
  const{rooms,loading:roomLoading,error:roomError,refresh:refreshRooms,roomCount:syncedRoomCount}=useRoomStates(current?.id,current?.roomCount);
  const roomCount=getRoomCount(syncedRoomCount??current?.roomCount);
  const roomIds=getRoomIds(roomCount);
  const participantSignature=JSON.stringify([...new Set(participants.filter(person=>person.sessionId===current?.id).map(person=>person.id))].sort());
  const examinationScope=JSON.stringify([current?.id,participantSignature]);
  const activeExaminationScope=useRef(examinationScope);activeExaminationScope.current=examinationScope;
  const confirmedScope=useRef<string|null>(null);
  const examinationsReady=confirmedExaminationScope===examinationScope&&confirmedScope.current===examinationScope;
  const examinationRefresh=useRef<(()=>Promise<void>)|null>(null);
  const onErrorRef=useRef(onError);onErrorRef.current=onError;
  useEffect(()=>{
    const sessionId=current?.id;
    const ids=new Set<string>(JSON.parse(participantSignature) as string[]);
    let active=true;let revision=0;
    const deleted=new Set<string>();
    let knownExaminationIds=new Set<string>();
    let lastComplete:Examination[]=[];
    const isCurrent=()=>active&&examinationScope===activeExaminationScope.current;
    const unconfirm=()=>{confirmedScope.current=null;setConfirmedExaminationScope(null);};
    const refresh=createRefreshCoalescer(async()=>{
      const request=revision;
      try{
        let result=await listExaminations([...ids]);
        if(!isCurrent()||request!==revision)return;
        if(result.some(examination=>deleted.has(examination.id))){
          unconfirm();
          result=await listExaminations([...ids]);
          if(!isCurrent()||request!==revision)return;
          if(result.some(examination=>deleted.has(examination.id)))throw new Error('檢查輪次正在同步，請重新讀取。');
        }
        knownExaminationIds=new Set(result.map(examination=>examination.id));
        // An open dialog may reuse its choices only when that person's rounds match.
        const previous=lastComplete;
        lastComplete=result;
        setAdding(person=>{
          if(!person)return null;
          const rounds=(rows:Examination[])=>JSON.stringify(rows.filter(row=>row.participantId===person.id));
          return ids.has(person.id)&&rounds(previous)===rounds(result)?person:null;
        });
        confirmedScope.current=examinationScope;
        setExaminations(result);setConfirmedExaminationScope(examinationScope);
      }catch(error){if(isCurrent()&&request===revision){unconfirm();throw error;}}
    });
    const invalidate=()=>{revision++;unconfirm();};
    const reload=()=>{if(!isCurrent())return Promise.resolve();invalidate();return refresh.refresh(true);};
    examinationRefresh.current=reload;
    const failed=(error:unknown)=>{if(isCurrent())onErrorRef.current(formatError(error));};
    const changed=()=>{if(isCurrent()){invalidate();void refresh.schedule().catch(failed);}};
    const unsubscribe=sessionId&&ids.size?subscribeExaminations({getParticipantIds:()=>ids,getKnownExaminationIds:()=>knownExaminationIds,onDelete:id=>{deleted.add(id);}},changed,status=>{if(status==='SUBSCRIBED')void refresh.schedule(false).catch(failed);}):()=>{};
    const focus=()=>{void refresh.schedule(false).catch(failed);};const visible=()=>{if(document.visibilityState==='visible')focus();};
    window.addEventListener('focus',focus);window.addEventListener('online',focus);document.addEventListener('visibilitychange',visible);
    void refresh.refresh().catch(failed);
    return()=>{active=false;confirmedScope.current=null;unsubscribe();refresh.dispose();if(examinationRefresh.current===reload)examinationRefresh.current=null;window.removeEventListener('focus',focus);window.removeEventListener('online',focus);document.removeEventListener('visibilitychange',visible);};
  },[examinationScope,participantSignature,current?.id]);
  const examinationsByParticipant=useMemo(()=>{const result=new Map<string,Examination[]>();for(const examination of examinationsReady?examinations:[])result.set(examination.participantId,[...(result.get(examination.participantId)??[]),examination]);return result;},[examinations,examinationsReady]);
  const assignedRooms=useMemo(()=>new Map(participants.map(person=>[person.id,getAssignedRoom(person,examinationsByParticipant.get(person.id)??[])])),[participants,examinationsByParticipant]);
  const filteredRows=useMemo(()=>simple?participants:participants.filter(p=>group==='全部'||p.groupCode===group),[participants,group,simple]);
  const waitingQueueUnconfirmed=!simple&&sortMode==='priority'&&waitingQueue.ranks===undefined;
  const sortedRows=useMemo(()=>sortConsoleRows(waitingQueueUnconfirmed?filteredRows.filter(person=>person.status!=='等候中'):filteredRows,{simple,mode:sortMode,direction:sortDirection,assignedRooms,roomCount,standardWaitingRanks:waitingQueue.ranks}),[filteredRows,simple,sortMode,sortDirection,assignedRooms,roomCount,waitingQueue.ranks,waitingQueueUnconfirmed]);
  const query=search.trim().toLowerCase();
  const visibleRows=useMemo(()=>sortedRows.filter(person=>{
    if(statusFilter==='已完成'&&person.status!=='已完成')return false;
    if(statusFilter==='已報到未完成'&&(person.status==='未報到'||person.status==='已完成'))return false;
    if(!query)return true;
    const checkinNumber=simple?getQueueNumber(person)?.toString():person.checkinNo;
    return [person.name,person.employeeNo,checkinNumber==='—'?null:checkinNumber].some(value=>value?.toLowerCase().includes(query));
  }),[sortedRows,simple,statusFilter,query]);
  const emptyMessage=waitingQueueUnconfirmed?'候檢順位尚未確認，請等候載入或重試。'
    :visibleRows.length?null
    :sortedRows.length?'查無符合條件的受檢者'
    :simple?'此場次尚無已報到受檢者。':'此分組尚無今日受檢者。';
  const action=async(id:string,run:()=>Promise<void>,formatFailure:((error:unknown)=>string)=formatError,refreshExaminations=false,refreshQueue=false)=>{const sessionId=current?.id;let completed=false;setBusy(id);try{await run();completed=true;await onChanged();if(refreshExaminations&&sessionId===currentSessionRef.current)await examinationRefresh.current?.();}catch(e){onError(refreshQueue&&completed?`操作已完成，但名單重新載入失敗：${formatError(e)}`:formatFailure(e));}finally{if(refreshQueue&&completed&&sessionId===currentSessionRef.current)await waitingQueue.refresh();setBusy('');}};
  const canChangePromotion=(person:Participant)=>{
    const {current,ranks}=promotionContext.current;
    return current?.status==='active'&&!isSimpleSession(current)&&person.sessionId===current.id&&person.status==='等候中'&&(Boolean(person.promotedAt)||(ranks?.get(person.id)??0)>3);
  };
  const changePromotion=(id:string,sessionId:string)=>{
    if(!consoleActive.current||sessionId!==currentSessionRef.current)return;
    const person=promotionContext.current.participants.find(row=>row.id===id);
    if(!person||!canChangePromotion(person))return;
    return action(person.id,()=>person.promotedAt?cancelPromotedParticipant(person.id):promoteWaitingParticipant(person.id),formatPromotionError,false,true);
  };
  const hasConfirmedExaminations=()=>confirmedScope.current===activeExaminationScope.current&&examinationScope===activeExaminationScope.current;
  const openAdditional=(person:Participant)=>{if(!canRoomRef.current||!hasConfirmedExaminations()||person.sessionId!==currentSessionRef.current)return;const rounds=examinationsByParticipant.get(person.id)??[];setAdding(person);setAdditionalItems(remainingPlannedItemsForParticipant(person.plannedItems,rounds));};
  const toggle=(item:UltrasoundItemName)=>setAdditionalItems(old=>old.includes(item)?old.filter(value=>value!==item):[...old,item]);
  const submitAdditional=async()=>{if(!canRoomRef.current||!hasConfirmedExaminations()||!adding||adding.sessionId!==currentSessionRef.current||!additionalItems.length)return;if(!areValidUltrasoundItems(additionalItems)){onError('追加檢查項目資料異常，請重新選擇。');return;}await action(adding.id,async()=>{await enqueueAdditionalExamination(adding.id,additionalItems);setAdding(null);},formatAdditionalExaminationError,true);};
  return <section><div className="mb-5"><h2 className="text-2xl font-black">超音波控制台</h2><p className="mt-1 text-slate-500">即時顯示目前場次的雲端今日名單、報到與候檢狀態。</p></div>
    {!current?<div className="rounded-2xl bg-white p-10 text-center text-slate-500">請先選擇場次。</div>:<><div className="mb-4 space-y-3 rounded-2xl bg-white p-5 shadow-sm"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div className="min-w-0"><div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:gap-x-4"><b className="max-w-full break-words">{current.companyName}｜{current.sessionDate}</b><div role="group" aria-label="診間狀態" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 lg:gap-x-3">{roomIds.map(roomId=>{const status=roomLoading||roomError?null:rooms.find(room=>room.roomId===roomId)?.status;const label=status?roomStatusLabels[status]:roomLoading?'讀取中':'狀態未確認';return <span key={roomId} role="img" aria-label={`${roomLabel(roomId)}：${label}`} className="inline-flex items-center gap-1 whitespace-nowrap"><span><span className="hidden lg:inline">診間</span>{getRoomNumber(roomId)}</span><span aria-hidden="true" className={`h-2 w-2 rounded-full ${status?roomStatusDotClasses[status]:'bg-slate-400'}`}/>{(status==='away'||!status)&&<span className={status==='away'?'font-bold text-yellow-800':''}>{label}</span>}</span>;})}</div></div>{roomError&&<p role="alert" className="mt-1 text-sm text-red-700">{roomError}<button type="button" className="ml-2 font-bold underline" onClick={()=>void refreshRooms().catch(()=>{})}>重試</button></p>}</div><div className="flex min-w-0 flex-wrap items-center gap-3 sm:flex-1 sm:justify-end">
        {!simple&&<div className="flex max-w-full flex-wrap gap-2">{(['全部','A','B','C','D','E','F','G'] as const).map(code=><button key={code} className={group===code?'primary min-h-10 px-3':'secondary min-h-10 px-3'} onClick={()=>setGroup(code)}>{code}</button>)}</div>}
        <label className="flex items-center gap-2 text-sm font-bold text-slate-600">排序：<select aria-label="排序" className="input min-h-10 w-auto py-1" value={sortMode} onChange={e=>selectSort(e.target.value as ConsoleSortMode)}><option value="priority">現場優先</option><option value="queue">報到號碼</option><option value="room">診間</option></select></label>
      </div></div>
        <SessionProgressSummary session={current} participants={participants} participantsReady={participantsReady}/>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" aria-label="搜尋姓名、工號或報到號碼" placeholder="搜尋姓名、工號或報到號碼" className="input min-h-10 min-w-0 sm:w-64" value={search} onChange={event=>setSearch(event.target.value)}/>
          <label className="flex items-center gap-2 text-sm font-bold text-slate-600">
            狀態<select aria-label="狀態篩選" className="input min-h-10 w-auto py-1" value={statusFilter} onChange={event=>setStatusFilter(event.target.value as StatusFilter)}>
              {statusFilters.map(status=><option key={status}>{status}</option>)}
            </select>
          </label>
          <p className="text-sm text-slate-500">顯示 {visibleRows.length}／{sortedRows.length} 人{waitingQueueUnconfirmed?'（目前可顯示）':''}</p>
        </div>
      </div>
      {!simple&&waitingQueue.error&&<p role="alert" className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{waitingQueue.error}。目前無法確認候檢順序，請重試。<button type="button" className="ml-2 font-bold underline" onClick={()=>void waitingQueue.refresh()}>重試</button></p>}
      {!simple&&waitingQueue.loading&&<p role="status" className="mb-3 text-sm text-slate-500">候檢順位讀取中…</p>}
      <div className="overflow-auto rounded-2xl bg-white shadow-sm"><table><thead><tr>{!simple&&<th>組別</th>}<SortHeader label={simple?'號碼':'報到編號'} mode="queue" activeMode={sortMode} direction={sortDirection} onSort={sortByHeader}/><th>姓名／工號</th>{!simple&&<th>時段</th>}<th>方案／本輪項目</th><SortHeader label="診間" mode="room" activeMode={sortMode} direction={sortDirection} onSort={sortByHeader}/><SortHeader label="狀態" mode="priority" activeMode={sortMode} direction={sortDirection} onSort={sortByHeader}/><th>完成件數</th><th>現場操作</th></tr></thead><tbody>{visibleRows.map(p=>{const rounds=examinationsByParticipant.get(p.id)??[];const active=rounds.find(item=>item.status==='waiting'||item.status==='in_progress');const completed=rounds.filter(item=>item.status==='completed');const assignedRoom=assignedRooms.get(p.id);const room=isRoomEnabled(assignedRoom,roomCount)?p.status==='檢查中'?roomLabel(assignedRoom):normalizeRoomId(assignedRoom!):'—';return <tr key={p.id} className={p.status==='已叫號'?'bg-amber-50':''}>{!simple&&<td className="font-black">{p.groupCode}</td>}<td className="text-xl font-black text-teal-800">{simple?getQueueNumber(p)??'—':p.checkinNo??'—'}</td><td><b>{p.name}</b>{!simple&&p.status==='等候中'&&p.promotedAt&&<span className="ml-2 rounded-full bg-teal-50 px-2 py-1 text-xs font-bold text-teal-800">提早安排</span>}<br/><span className="text-xs text-slate-500">{p.employeeNo}</span></td>{!simple&&<td>{p.slot}</td>}<td>{active?.roundNo&&active.roundNo>1?<><span className="mr-2 rounded-full bg-violet-100 px-2 py-1 text-xs font-black text-violet-800">追加</span>{active.selectedItems.join('、')}</>:p.plannedItems.join('、')||'—'}</td><td>{room}</td><td><span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-bold">{p.status}</span></td><td className="font-black">{!examinationsReady?'未確認':completed.length?`${completed.reduce((sum,item)=>sum+item.itemCount,0)} 件`:'—'}</td><td><div className="flex flex-wrap items-center gap-2">{canChangePromotion(p)&&<button disabled={!!busy} className="secondary min-h-10 whitespace-nowrap px-3" onClick={()=>void changePromotion(p.id,p.sessionId)}>{p.promotedAt?'取消提早安排':'提早安排'}</button>}{p.status==='等候中'&&<button disabled={!!busy} className="primary min-h-10 px-3" onClick={()=>void action(p.id,()=>callParticipant(p.id))}><Bell size={16}/>叫號</button>}{p.checkedInAt&&!['未報到','檢查中','已完成'].includes(p.status)&&<select disabled={!!busy} aria-label={`${p.name} 等候狀態`} className="input min-h-10 w-32 py-0" value={waiting.includes(p.status as typeof waiting[number])?p.status:'等候中'} onChange={e=>void action(p.id,()=>updateWaitingStatus(p.id,e.target.value as typeof waiting[number]))}>{waiting.map(s=><option key={s}>{s}</option>)}</select>}{canRoom&&p.status==='已完成'&&<button disabled={!!busy||!examinationsReady} className="secondary min-h-10 px-3" onClick={()=>openAdditional(p)}><Plus size={16}/>追加檢查</button>}</div></td></tr>})}{emptyMessage&&<tr><td colSpan={simple?7:9} className="py-12 text-left text-slate-400 sm:text-center">{emptyMessage}</td></tr>}</tbody></table></div></>}
    {canRoom&&examinationsReady&&adding&&<AdditionalDialog simple={simple} participant={adding} rounds={examinationsByParticipant.get(adding.id)??[]} selected={additionalItems} toggle={toggle} close={()=>setAdding(null)} submit={()=>void submitAdditional()} busy={Boolean(busy)}/>}</section>;
}
function SortHeader({label,mode,activeMode,direction,onSort}:{label:string;mode:ConsoleSortMode;activeMode:ConsoleSortMode;direction:ConsoleSortDirection;onSort:(mode:ConsoleSortMode)=>void}){
  const active=mode===activeMode;
  const descending=active&&mode!=='priority'&&direction==='desc';
  return <th aria-sort={active?descending?'descending':'ascending':'none'}><button type="button" aria-label={label} title={mode==='priority'?'依現場優先排序':active?`切換${label}${descending?'升冪':'降冪'}排序`:`依${label}升冪排序`} className="inline-flex min-h-10 items-center gap-1 whitespace-nowrap rounded px-1 text-left font-bold hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600" onClick={()=>onSort(mode)}>{label}{active&&<span aria-hidden="true" className="text-teal-700">{descending?'↓':'↑'}</span>}</button></th>;
}
function AdditionalDialog({participant,rounds,selected,toggle,close,submit,busy,simple=false}:{simple?:boolean;participant:Participant;rounds:Examination[];selected:UltrasoundItemName[];toggle:(item:UltrasoundItemName)=>void;close:()=>void;submit:()=>void;busy:boolean}){
  const done=completedItems(rounds);const remaining=remainingPlannedItemsForParticipant(participant.plannedItems,rounds);const other=ultrasoundItemNames.filter(item=>!remaining.includes(item));
  const choices=(items:readonly UltrasoundItemName[],markCompleted=false)=>items.length?<div className="space-y-2">{items.map(item=><label key={item} className="flex min-h-12 items-center gap-3 rounded-xl border p-3 font-bold"><input className="h-5 w-5" type="checkbox" checked={selected.includes(item)} onChange={()=>toggle(item)}/>{item}{markCompleted&&done.includes(item)?'（今日已完成）':''}</label>)}</div>:<p className="text-sm text-slate-500">無</p>;
  return <div className="fixed inset-0 z-50 grid bg-slate-950/60 p-3" role="dialog" aria-modal="true" aria-labelledby="additional-title"><div className="m-auto max-h-[95vh] w-full max-w-xl overflow-auto rounded-2xl bg-white p-6"><div className="flex justify-between gap-3"><div><h3 id="additional-title" className="text-xl font-black">追加檢查</h3><p className="mt-1 text-lg font-bold">{participant.name}｜{simple?getQueueNumber(participant)??'—':participant.checkinNo}</p></div><button className="secondary px-3" onClick={close}><X/></button></div><div className="my-4 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3"><div><b>{simple?'原方案':'原排程'}</b><p>{participant.plannedItems.join('、')||'無'}</p></div><div><b>目前已完成</b><p>{done.map(item=>`✓ ${item}`).join('、')||'無'}</p></div><div><b>尚未完成</b><p>{remaining.map(item=>`○ ${item}`).join('、')||'無'}</p></div></div><h4 className="mb-2 font-black text-teal-800">{simple?'原方案尚未完成':'原排程尚未完成'}</h4>{choices(remaining)}<h4 className="mb-2 mt-5 font-black text-violet-800">其他臨時追加項目</h4>{choices(other,true)}<div className="mt-6 flex justify-end gap-3"><button className="secondary" onClick={close}>取消</button><button disabled={busy||!selected.length} className="primary disabled:opacity-40" onClick={submit}>{busy?'加入中…':'加入等候'}</button></div></div></div>;
}
