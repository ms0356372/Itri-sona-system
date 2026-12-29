import type {Participant,Session} from '../../types';
import {cleanupSummary} from '../cleanup/summary';
import {isSimpleSession} from './mode';

export function SessionProgressSummary({session,participants,participantsReady}:{
  session:Session;participants:Participant[];participantsReady:boolean;
}){
  const summary=participantsReady?cleanupSummary(participants.filter(person=>person.sessionId===session.id)):null;
  const simple=isSimpleSession(session);

  return <div role="group" aria-label="現場進度（全場）" className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
    <b>現場進度（全場）</b>
    {summary?<>
      {!simple&&<span>今日排程 <b>{summary.total}</b> 人</span>}
      <span>已報到 <b>{summary.checkedIn}</b> 人</span>
      {!simple&&<span>未報到 <b>{summary.total-summary.checkedIn}</b> 人</span>}
      <span>已完成超音波 <b>{summary.completed}</b> 人</span>
      <span>已報到未完成 <b>{summary.checkedInIncomplete}</b> 人（其中檢查中 <b>{summary.inProgress}</b> 人）</span>
    </>:<span>現場進度尚未確認</span>}
  </div>;
}
