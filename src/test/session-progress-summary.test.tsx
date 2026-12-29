import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import type {Participant,Session,WorkStatus} from '../types';
import {SessionProgressSummary} from '../features/workflow/SessionProgressSummary';

const session:Session={id:'progress-session',companyName:'虛構公司',sessionDate:'2026-10-08',status:'active'};
const statuses:WorkStatus[]=['未報到','等候中','已叫號','上廁所','心電圖','先做其他','檢查中','已完成'];
const participants:Participant[]=statuses.map((status,index)=>({
  id:String(index),sessionId:session.id,status,sequence:index+1,employeeNo:'001'+index,name:'虛構受檢者',
  gender:'',slot:null,groupCode:null,plannedItems:['腹部超音波','甲狀腺超音波'],checkinNo:null,
  checkedInAt:index===0?'2026-10-08T00:00:00Z':null,calledAt:null,note:'',updatedAt:'2026-10-08T00:00:00Z',
}));
const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
let root:Root;
let container:HTMLDivElement;
const stats=()=>Array.from(container.querySelectorAll('span'),node=>node.textContent);
async function render(rows:Participant[],ready=true,current=session){
  await act(async()=>root.render(<SessionProgressSummary session={current} participants={rows} participantsReady={ready}/>));
}

describe('現場進度唯讀摘要',()=>{
  beforeEach(()=>{
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
    container=document.createElement('div');document.body.append(container);root=createRoot(container);
  });
  afterEach(async()=>{
    await act(async()=>root.unmount());
    container.remove();actEnvironment.IS_REACT_ACT_ENVIRONMENT=false;
  });

  it.each([undefined,'standard'] as const)('模式 %s 的八種狀態、人數及檢查中子集合正確',async workflowMode=>{
    await render([...participants,{...participants[7],id:'foreign',sessionId:'another-session'}],true,{...session,workflowMode});
    expect(stats()).toEqual(['今日排程 8 人','已報到 7 人','未報到 1 人','已完成超音波 1 人','已報到未完成 6 人（其中檢查中 1 人）']);
    expect(container.textContent).not.toMatch(/虛構受檢者|0010|腹部超音波/);
    expect(container.querySelector('button')).toBeNull();
  });

  it('簡易模式只顯示報到及超音波進度，異常未報到列不計入',async()=>{
    await render(participants,true,{...session,workflowMode:'simple'});
    expect(stats()).toEqual(['已報到 7 人','已完成超音波 1 人','已報到未完成 6 人（其中檢查中 1 人）']);
  });

  it('等候、檢查、完成及追加後以同一人目前狀態計數',async()=>{
    for(const [status,complete,incomplete,examining] of [
      ['已完成',1,0,0],['等候中',0,1,0],['檢查中',0,1,1],['已完成',1,0,0],
    ] as const){
      await render([{...participants[7],status}]);
      expect(stats()).toEqual(['今日排程 1 人','已報到 1 人','未報到 0 人',`已完成超音波 ${complete} 人`,`已報到未完成 ${incomplete} 人（其中檢查中 ${examining} 人）`]);
    }
  });

  it('確認空資料才顯示 0，讀取未確認時隱藏保留的資料',async()=>{
    await render([],false);
    expect(stats()).toEqual(['現場進度尚未確認']);
    await render([]);
    expect(stats()).toEqual(['今日排程 0 人','已報到 0 人','未報到 0 人','已完成超音波 0 人','已報到未完成 0 人（其中檢查中 0 人）']);
    await render(participants);
    expect(stats()[0]).toBe('今日排程 8 人');
    await render(participants,false);
    expect(stats()).toEqual(['現場進度尚未確認']);
  });
});
