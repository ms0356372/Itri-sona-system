import {useState} from 'react';
import type {Session} from '../../types';
import {taiwanToday} from '../../lib/time';
import {getRoomCount} from '../room/status';
import {getWorkflowMode, workflowModeLabels} from '../workflow/mode';
import {groupSessionsByDate, searchSessions, sessionDateGroups, sessionDateLabels, type SessionDateGroup} from './sessionDates';

const statusLabels = {active: '進行中', closing: '關閉處理中', closed: '已關閉'};

export function SessionList({sessions, current, onSelect}: {sessions: Session[]; current: Session | null; onSelect: (id: string) => void}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SessionDateGroup | 'all'>('today');
  const groups = groupSessionsByDate(sessions, taiwanToday());
  const candidates = filter === 'all' ? sessionDateGroups.flatMap(group => groups[group]) : groups[filter];
  const visible = searchSessions(candidates, query);

  return <>
    <h3 className="text-lg font-black">選擇既有場次</h3>
    <input type="search" className="input" aria-label="搜尋公司名稱" placeholder="搜尋公司名稱" value={query} onChange={event => setQuery(event.target.value)}/>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="場次日期分類">
      {([...sessionDateGroups, 'all'] as const).map(group => <button
        key={group} type="button" aria-pressed={filter === group}
        className={`${filter === group ? 'primary' : 'secondary'} min-w-0 px-2 text-sm`}
        onClick={() => setFilter(group)}
      >{group === 'all' ? '全部' : sessionDateLabels[group]}（{group === 'all' ? sessions.length : groups[group].length}）</button>)}
    </div>
    {visible.length === 0 ? <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">沒有符合條件的場次</p> :
      <ul aria-label="場次列表" className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {visible.map(session => {
          const selected = session.id === current?.id;
          return <li key={session.id}>
            <button type="button" value={session.id} aria-pressed={selected}
              className={`w-full rounded-xl border p-3 text-left focus-visible:outline-teal-700 ${selected ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
              onClick={() => { if (!selected) onSelect(session.id); }}
            >
              <span className="block break-words font-bold">{session.companyName}</span>
              <span className="block text-sm">{session.sessionDate}｜{workflowModeLabels[getWorkflowMode(session)]}｜超音波診間：{getRoomCount(session.roomCount)}間</span>
              <span className="block text-xs text-slate-600">{statusLabels[session.status]}{selected && '｜目前選取'}</span>
            </button>
          </li>;
        })}
      </ul>}
    {current && !visible.some(session => session.id === current.id) &&
      <p role="status" className="text-sm text-slate-600">目前場次不在篩選結果。</p>}
  </>;
}
