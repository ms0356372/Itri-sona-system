import {useEffect, useMemo, useState} from 'react';
import type {Session} from '../../types';
import {taiwanToday} from '../../lib/time';
import {getRoomCount} from '../room/status';
import {getWorkflowMode, workflowModeLabels} from '../workflow/mode';
import {groupSessionsByDate, searchSessions, sessionDateGroups, sessionDateLabels, type SessionDateGroup} from './sessionDates';
import {isPastBatchTarget} from './batchDelete';

const statusLabels = {active: '進行中', closing: '關閉處理中', closed: '已關閉'};

export function SessionList({sessions, current, onSelect, onBatch}: {
  sessions: Session[]; current: Session | null; onSelect: (id: string) => void; onBatch: (targets: Session[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SessionDateGroup | 'all'>('today');
  const [batch, setBatch] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [,setDateRevision]=useState(0);
  const today=taiwanToday();
  const groups=useMemo(()=>groupSessionsByDate(sessions,today),[sessions,today]);
  const candidates = filter === 'all' ? sessionDateGroups.flatMap(group => groups[group]) : groups[filter];
  const visible = searchSessions(candidates, query);
  const eligible=useMemo(()=>new Set(batch&&filter==='past'?searchSessions(groups.past,query)
    .filter(session=>isPastBatchTarget(session,today)).map(session=>session.id):[]),[batch,filter,groups,query,today]);
  const selected=visible.filter(session=>eligible.has(session.id)&&checked.has(session.id));
  const allSelected=eligible.size>0&&selected.length===eligible.size;

  useEffect(()=>{
    setChecked(previous=>{
      const remaining=[...previous].filter(id=>eligible.has(id));
      return remaining.length===previous.size?previous:new Set(remaining);
    });
  },[eligible]);

  useEffect(()=>{
    if(!batch)return;
    const midnight=Date.parse(`${today}T00:00:00+08:00`)+24*60*60*1000;
    const refreshDate=()=>setDateRevision(value=>value+1);
    const clearSelection=()=>setChecked(new Set());
    const timer=window.setTimeout(refreshDate,Math.max(0,midnight-Date.now()));
    window.addEventListener('focus',refreshDate);
    window.addEventListener('pagehide',clearSelection);
    return()=>{
      window.clearTimeout(timer);
      window.removeEventListener('focus',refreshDate);
      window.removeEventListener('pagehide',clearSelection);
    };
  },[batch,today]);

  const toggleChecked=(id:string)=>setChecked(previous=>{
    const next=new Set(previous);
    if(next.has(id))next.delete(id);else next.add(id);
    return next;
  });

  return <>
    <h3 className="text-lg font-black">選擇既有場次</h3>
    <input type="search" className="input" aria-label="搜尋公司名稱" placeholder="搜尋公司名稱" value={query} onChange={event=>{
      setQuery(event.target.value);setChecked(new Set());
    }}/>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="場次日期分類">
      {([...sessionDateGroups, 'all'] as const).map(group => <button
        key={group} type="button" aria-pressed={filter === group}
        className={`${filter === group ? 'primary' : 'secondary'} min-w-0 px-2 text-sm`}
        onClick={()=>{if(group!==filter){setFilter(group);setChecked(new Set());setBatch(false);}}}
      >{group === 'all' ? '全部' : sessionDateLabels[group]}（{group === 'all' ? sessions.length : groups[group].length}）</button>)}
    </div>
    {filter==='past'&&<button type="button" className="secondary min-h-11 px-3 text-sm" aria-pressed={batch} onClick={()=>{
      setBatch(!batch);setChecked(new Set());
    }}>{batch?'退出批次管理':'批次管理'}</button>}
    {batch&&<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
        <input type="checkbox" className="h-5 w-5 accent-teal-700" disabled={!eligible.size} checked={allSelected}
          onChange={event=>setChecked(event.target.checked?new Set(eligible):new Set())}/>全選目前搜尋結果
      </label>
      <span role="status" className="text-sm text-slate-600">已選 {selected.length} 場</span>
      <button type="button" className="danger min-h-11 px-3 text-sm disabled:opacity-40" disabled={!selected.length}
        onClick={()=>onBatch(selected.filter(session=>isPastBatchTarget(session,taiwanToday())))}>批次刪除場次</button>
    </div>}
    {visible.length === 0 ? <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">沒有符合條件的場次</p> :
      <ul aria-label="場次列表" className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {visible.map(session => {
          const currentRow=session.id===current?.id;
          const details=<>
            <span className="block break-words font-bold">{session.companyName}</span>
            <span className="block text-sm">{session.sessionDate}｜{workflowModeLabels[getWorkflowMode(session)]}｜超音波診間：{getRoomCount(session.roomCount)}間</span>
            <span className="block text-xs text-slate-600">{statusLabels[session.status]}{currentRow&&'｜目前選取'}{batch&&!eligible.has(session.id)&&'｜無法批次刪除'}</span>
          </>;
          return <li key={session.id}>
            {batch?<label className="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 p-3 has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-teal-700" value={session.id} disabled={!eligible.has(session.id)}
                aria-label={`選取 ${session.companyName} ${session.sessionDate}`} checked={eligible.has(session.id)&&checked.has(session.id)} onChange={()=>toggleChecked(session.id)}/>
              <span className="min-w-0">{details}</span>
            </label>:<button type="button" value={session.id} aria-pressed={currentRow}
              className={`w-full rounded-xl border p-3 text-left focus-visible:outline-teal-700 ${currentRow ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
              onClick={()=>{if(!currentRow)onSelect(session.id);}}
            >{details}</button>}
          </li>;
        })}
      </ul>}
    {current && !visible.some(session => session.id === current.id) &&
      <p role="status" className="text-sm text-slate-600">目前場次不在篩選結果。</p>}
  </>;
}
