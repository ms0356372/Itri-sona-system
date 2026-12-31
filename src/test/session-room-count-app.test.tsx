import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import Dexie from 'dexie';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {Participant,Session,WorkflowMode} from '../types';

const remote=vi.hoisted(()=>({
  permissions:{userId:'staff-1',loginEmail:'staff@example.test',displayName:'',canRegistration:true,canConsole:true,canRoom:true,isActive:true},
  sessions:[] as Session[],listeners:new Set<()=>void>(),
  getSession:vi.fn(),onAuthStateChange:vi.fn(),unsubscribeAuth:vi.fn(),
  listSessions:vi.fn(),getSessionForBatchDelete:vi.fn(),listRooms:vi.fn(),createSession:vi.fn(),updateSessionRoomCount:vi.fn(),listParticipants:vi.fn(),
  subscribeParticipants:vi.fn(),subscribeSessions:vi.fn(),unsubscribeSessions:vi.fn(),
}));
vi.mock('../lib/supabase',()=>{
  const client={
    auth:{getSession:remote.getSession,onAuthStateChange:remote.onAuthStateChange},
    channel:()=>{const channel={on:()=>channel,subscribe:()=>channel};return channel;},
    removeChannel:vi.fn(),
  };
  return{isSupabaseConfigured:true,supabase:client,requireSupabase:()=>client};
});
vi.mock('../features/auth/service',()=>({signIn:vi.fn(),signOut:vi.fn()}));
vi.mock('../features/auth/permissions',async importOriginal=>({
  ...await importOriginal<typeof import('../features/auth/permissions')>(),
  getStaffPermissions:async()=>remote.permissions,
}));
// Keep real timers for Realtime/coalesced refreshes; only the business date is fixed.
vi.mock('../lib/time',async importOriginal=>({
  ...await importOriginal<typeof import('../lib/time')>(),
  taiwanToday:vi.fn(),
}));
vi.mock('../features/sessions/service',()=>({listSessions:remote.listSessions,getSessionForBatchDelete:remote.getSessionForBatchDelete,createSession:remote.createSession,updateSessionRoomCount:remote.updateSessionRoomCount}));
vi.mock('../features/schedule/service',()=>({listParticipants:remote.listParticipants}));
vi.mock('../features/sync/realtime',()=>({subscribeParticipants:remote.subscribeParticipants,subscribeSessions:remote.subscribeSessions}));
vi.mock('../features/roster/RosterManager',()=>({RosterManager:()=>null}));
vi.mock('../features/roster/db',()=>({clearPreparedSchedule:vi.fn()}));
vi.mock('../features/checkin/Checkin',()=>({Checkin:({current,participants}:{current:Session|null;participants:Participant[]})=><div data-checkin-session={current?.id??''} data-participant-count={participants.length}>{participants.map(person=><span key={person.id} data-participant-session={person.sessionId}>{person.name}</span>)}</div>}));
vi.mock('../features/console/Console',()=>({UltrasoundConsole:({current}:{current:Session|null})=><output data-current-room-count={current?.roomCount??4}>控制台場次：{current?.id}</output>}));
vi.mock('../features/room/UltrasoundRoom',()=>({UltrasoundRoom:({current}:{current:Session|null})=><output data-current-room-count={current?.roomCount??4}>診間場次：{current?.id}</output>}));
vi.mock('../features/room/useRoomClaims',()=>({useRoomClaims:()=>({roomId:null,claims:[],isOwned:false,claimConfirmed:false,loading:false,busy:false,error:'',warning:'',allOccupied:false,selectRoom:vi.fn(),refresh:vi.fn(),release:async()=>true})}));
vi.mock('../features/room/RoomStatusOverview',()=>({RoomStatusOverview:({sessionId,roomCount}:{sessionId:string;roomCount?:number|null})=><output data-overview-session={sessionId} data-current-room-count={roomCount??4}/> }));
vi.mock('../features/room/service',()=>({listRooms:remote.listRooms}));
vi.mock('../features/sessions/management',()=>({clearSessionSchedule:vi.fn(),deleteSession:vi.fn()}));
vi.mock('../features/examination/service',()=>({listExaminations:vi.fn()}));
vi.mock('../features/export/sessionExport',()=>({downloadCheckinReport:vi.fn(),downloadUltrasoundReport:vi.fn()}));

import App from '../App';
import {taiwanToday} from '../lib/time';
import {signOut} from '../features/auth/service';
import {listExaminations} from '../features/examination/service';
import {clearPreparedSchedule} from '../features/roster/db';
import {clearSessionSchedule,deleteSession} from '../features/sessions/management';

const TEST_TODAY='2026-10-07';
const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
const session=(patch:Partial<Session>={}):Session=>({id:'session-a',companyName:'ITRI',sessionDate:TEST_TODAY,status:'active',roomCount:3,...patch});
const participant=(sessionId:string):Participant=>({id:`person-${sessionId}`,sessionId,sequence:1,employeeNo:'001',name:`${sessionId} 受檢者`,gender:'男',slot:'08:00',groupCode:'A',plannedItems:['腹部超音波'],checkinNo:null,status:'未報到',checkedInAt:null,calledAt:null,note:'',updatedAt:'2026-10-07T00:00:00Z'});
let apps:{root:Root;container:HTMLDivElement}[];

async function mount(){
  const container=document.createElement('div');document.body.append(container);
  const root=createRoot(container);apps.push({root,container});
  await act(async()=>{root.render(<App/>);});
  return container;
}
function button(container:HTMLElement,label:string){
  const result=Array.from(container.querySelectorAll('button')).find(element=>element.textContent===label);
  if(!result)throw new Error(`找不到按鈕：${label}`);
  return result;
}
async function click(container:HTMLElement,label:string){await act(async()=>{button(container,label).click();});}
async function input(element:HTMLInputElement,value:string){
  const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  await act(async()=>{setValue.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));});
}
function creation(container:HTMLElement){
  const heading=Array.from(container.querySelectorAll('h3')).find(element=>element.textContent==='建立今日場次');
  if(!heading?.parentElement)throw new Error('找不到建立場次畫面。');
  return heading.parentElement;
}
function countInput(container:HTMLElement){return creation(container).querySelector<HTMLInputElement>('input[type="number"]')!;}
function creationFields(container:HTMLElement){
  const card=creation(container);
  return {
    company:card.querySelector<HTMLInputElement>('input:not([type])')!,
    date:card.querySelector<HTMLInputElement>('input[type="date"]')!,
    roomCount:countInput(container),
    standard:card.querySelector<HTMLInputElement>('input[value="standard"]')!,
    simple:card.querySelector<HTMLInputElement>('input[value="simple"]')!,
  };
}
function sessionRows(container:HTMLElement){
  return Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="場次列表"] button'));
}
function selectedRow(container:HTMLElement){return sessionRows(container).find(row=>row.getAttribute('aria-pressed')==='true')!;}
async function select(container:HTMLElement,id:string){
  const row=sessionRows(container).find(row=>row.value===id);
  if(!row)throw new Error(`找不到場次 ${id}`);
  await act(async()=>{row.click();});
}
async function manage(container:HTMLElement){await click(container,'場次管理');}
async function settleRefresh(){await act(async()=>{await new Promise(resolve=>setTimeout(resolve,110));});}
async function broadcast(){await act(async()=>{for(const listener of remote.listeners)listener();});await settleRefresh();}
function currentCount(container:HTMLElement){return container.querySelector('[data-current-room-count]')?.getAttribute('data-current-room-count');}
const cleanupActions=[
  {action:'clear',mode:'standard',label:'清除今日排程',phrase:'清除排程',confirm:'確認清除'},
  {action:'clear',mode:'simple',label:'清除本場次報到資料',phrase:'清除報到資料',confirm:'確認清除'},
  {action:'delete',mode:'standard',label:'刪除整個場次',phrase:'刪除場次',confirm:'確認刪除'},
  {action:'delete',mode:'simple',label:'刪除整個場次',phrase:'刪除場次',confirm:'確認刪除'},
] as const;

async function openCleanup(container:HTMLElement,mode:WorkflowMode){
  await manage(container);
  await click(container,mode==='simple'?'清除資料或刪除場次':'清除排程或刪除場次');
  return container.querySelector<HTMLElement>('[aria-label="管理場次"]')!;
}

function getStat(container:HTMLElement,label:string){
  return Array.from(container.querySelectorAll('dt')).find(value=>value.textContent===label)?.nextElementSibling?.textContent;
}

describe('App 場次診間數量建立及跨裝置同步',()=>{
  beforeEach(()=>{
    vi.mocked(taiwanToday).mockReset().mockReturnValue(TEST_TODAY);
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;apps=[];localStorage.clear();remote.listeners.clear();
    remote.permissions={userId:'staff-1',loginEmail:'staff@example.test',displayName:'',canRegistration:true,canConsole:true,canRoom:true,isActive:true};
    for(const value of Object.values(remote))if(typeof value==='function'&&'mockReset' in value)value.mockReset();
    remote.sessions=[session()];
    remote.getSession.mockResolvedValue({data:{session:{user:{id:'staff-1',email:'staff@example.test'}}}});
    remote.onAuthStateChange.mockReturnValue({data:{subscription:{unsubscribe:remote.unsubscribeAuth}}});
    remote.listSessions.mockImplementation(async()=>remote.sessions.map(value=>({...value})));
    remote.listParticipants.mockResolvedValue([]);
    remote.getSessionForBatchDelete.mockImplementation(async(id:string)=>remote.sessions.find(value=>value.id===id)??null);
    remote.listRooms.mockResolvedValue([]);
    vi.mocked(listExaminations).mockReset().mockResolvedValue([]);
    vi.mocked(clearPreparedSchedule).mockReset().mockResolvedValue(0);
    vi.mocked(clearSessionSchedule).mockReset().mockResolvedValue(undefined);
    vi.mocked(deleteSession).mockReset().mockResolvedValue(undefined);
    vi.mocked(signOut).mockReset().mockResolvedValue({error:null});
    remote.subscribeParticipants.mockReturnValue(()=>undefined);
    remote.subscribeSessions.mockImplementation((listener:()=>void)=>{
      remote.listeners.add(listener);
      return()=>{remote.listeners.delete(listener);remote.unsubscribeSessions();};
    });
    remote.createSession.mockImplementation(async(companyName:string,sessionDate:string,_userId:string,roomCount:number,workflowMode:WorkflowMode)=>{
      const value=session({id:'created-session',companyName,sessionDate,roomCount,workflowMode});
      remote.sessions.push(value);return {...value};
    });
    remote.updateSessionRoomCount.mockImplementation(async(id:string,roomCount:number)=>{
      const value=remote.sessions.find(item=>item.id===id)!;value.roomCount=roomCount;return {...value};
    });
  });

  const old=(id:string,day:string,patch:Partial<Session>={})=>session({id,sessionDate:`2026-10-${day}`,...patch});
  async function enterBatch(container:HTMLElement){
    await manage(container);
    const past=Array.from(container.querySelectorAll('button')).find(element=>element.textContent?.startsWith('過去場次（'))!;
    await act(async()=>{past.click();});
    await click(container,'批次管理');
  }
  const searchField=(container:HTMLElement)=>container.querySelector<HTMLInputElement>('[aria-label="搜尋公司名稱"]')!;
  const rowBoxes=(container:HTMLElement)=>Array.from(container.querySelectorAll<HTMLInputElement>('[aria-label="場次列表"] input'));
  const batchDialog=(container:HTMLElement)=>container.querySelector<HTMLDialogElement>('dialog[open]')!;
  const chosen=(container:HTMLElement)=>rowBoxes(container).filter(box=>box.checked).map(box=>box.value);
  const selectAll=async(container:HTMLElement)=>{
    const label=Array.from(container.querySelectorAll('label')).find(element=>element.textContent==='全選目前搜尋結果')!;
    await act(async()=>{label.querySelector('input')!.click();});
  };
  async function confirmBatch(dialog:HTMLElement,label='確認批次刪除'){
    await input(dialog.querySelector('input')!,'刪除場次');
    await click(dialog,label);
  }

  it('批次搜尋不分大小寫，僅全選符合結果的舊場次，取消與改搜尋不刪除',async()=>{
    remote.sessions=[session(),old('itri-most-recent','06'),old('itri-other-date','04',{companyName:'ITRI 北區',workflowMode:'simple'}),old('other','05',{companyName:'OTHER'}),old('closing','03',{status:'closing'}),old('future','09')];
    const container=await mount();
    await enterBatch(container);
    await input(searchField(container),' itri ');
    await selectAll(container);
    expect(chosen(container)).toEqual(['itri-most-recent','itri-other-date']);
    expect(rowBoxes(container).find(box=>box.value==='closing')?.disabled).toBe(true);
    expect(container.querySelector('[aria-label="當前選取場次"]')?.textContent).toContain(TEST_TODAY);
    await act(async()=>{rowBoxes(container)[1].click();});
    await click(container,'批次刪除場次');
    expect(batchDialog(container).querySelectorAll('li')).toHaveLength(1);
    expect(batchDialog(container).textContent).toContain('2026-10-06');
    await click(batchDialog(container),'取消');
    await input(searchField(container),'Tri');
    expect(chosen(container)).toEqual([]);
    await selectAll(container);
    await click(container,'退出批次管理');
    await click(container,'批次管理');
    expect(chosen(container)).toEqual([]);
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('刷新只移除不存在或不符合的選取，新增場次不會自動選取',async()=>{
    const removed=old('removed','06'),keep=old('keep','05'),closing=old('closing','04');
    remote.sessions=[session(),removed,keep,closing];
    const container=await mount();await enterBatch(container);await selectAll(container);
    remote.sessions=[session(),keep,{...closing,status:'closing'},old('new','03')];
    await broadcast();
    expect(chosen(container)).toEqual(['keep']);
    remote.sessions=[...remote.sessions,removed];
    await broadcast();
    expect(chosen(container)).toEqual(['keep']);
    await click(container,'返回報到站');await enterBatch(container);
    expect(chosen(container)).toEqual([]);
  });

  it('固定快照循序刪除，部分成功，失敗重試只處理相同 UUID，原工作場次不切換',async()=>{
    const first=old('first','06'),second=old('second','05'),third=old('third','04'),fourth=old('fourth','03');
    remote.sessions=[session(),first,second,third,fourth];
    remote.listParticipants.mockImplementation(async(id:string)=>id===third.id?[{...participant(id),status:'等候中'}]:[]);
    vi.mocked(deleteSession).mockImplementation(async id=>{
      if(id===second.id)throw {code:'23503',message:'測試雲端拒絕'};
      remote.sessions=remote.sessions.filter(value=>value.id!==id);
    });
    vi.mocked(clearPreparedSchedule).mockRejectedValueOnce(new Error('本機測試錯誤'));
    const container=await mount();await enterBatch(container);await selectAll(container);
    await click(container,'批次刪除場次');const dialog=batchDialog(container);
    const newArrival=old('new','02');remote.sessions.push(newArrival);await broadcast();
    await confirmBatch(dialog);
    expect(vi.mocked(deleteSession).mock.calls).toEqual([['first'],['second'],['fourth']]);
    expect(vi.mocked(clearPreparedSchedule).mock.calls).toEqual([['first'],['fourth']]);
    expect(dialog.textContent).toContain('刪除成功 1 場');
    expect(dialog.textContent).toContain('跳過 1 場');
    expect(dialog.textContent).toContain('雲端刪除失敗 1 場');
    expect(dialog.textContent).toContain('雲端已刪除，本機清除失敗 1 場');
    expect(localStorage.getItem('itri-current-session')).toBe('session-a');
    await click(dialog,'重試本機清除');
    expect(deleteSession).toHaveBeenCalledTimes(3);
    expect(clearPreparedSchedule).toHaveBeenLastCalledWith(first.id);
    vi.mocked(deleteSession).mockImplementation(async id=>{remote.sessions=remote.sessions.filter(value=>value.id!==id);});
    await confirmBatch(dialog,'確認重試');
    expect(deleteSession).toHaveBeenLastCalledWith(second.id);
    expect(dialog.textContent).toContain('刪除成功 3 場');
    expect(remote.sessions.map(value=>value.id)).toEqual(['session-a','third','new']);
  });

  it('回覆丟失停止後續派送，重新確認只重試未處理的場次',async()=>{
    remote.sessions=[session(),old('unknown','06'),old('pending','05')];
    vi.mocked(deleteSession).mockRejectedValueOnce(new Error('Failed to fetch'));
    const container=await mount();await enterBatch(container);await selectAll(container);
    await click(container,'批次刪除場次');const dialog=batchDialog(container);
    await confirmBatch(dialog);
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith('unknown');
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('雲端結果未確認 1 場');
    expect(dialog.textContent).toContain('尚未處理 1 場');
    await confirmBatch(dialog,'確認重試');
    expect(vi.mocked(deleteSession).mock.calls).toEqual([['unknown'],['pending']]);
    expect(clearPreparedSchedule).toHaveBeenCalledExactlyOnceWith('pending');
  });

  it('刪除目前選取的過去場次後，移除相符記憶並沿用原今日恢復規則',async()=>{
    remote.sessions=[session(),old('current-old','06'),old('remain','05')];
    localStorage.setItem('itri-current-session','current-old');
    vi.mocked(deleteSession).mockImplementation(async id=>{remote.sessions=remote.sessions.filter(value=>value.id!==id);});
    const container=await mount();await enterBatch(container);
    await act(async()=>{rowBoxes(container)[0].click();});
    await click(container,'批次刪除場次');const dialog=batchDialog(container);
    await confirmBatch(dialog);
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith('current-old');
    expect(localStorage.getItem('itri-current-session')).toBe('session-a');
    expect(container.querySelector('[aria-label="當前選取場次"]')?.textContent).toContain(TEST_TODAY);
  });

  it('已成功的場次在列表刷新失敗時仍顯示成功，並移除失效選取',async()=>{
    remote.sessions=[old('current-old','06')];
    localStorage.setItem('itri-current-session','current-old');
    const container=await mount();await enterBatch(container);await selectAll(container);
    await click(container,'批次刪除場次');const dialog=batchDialog(container);
    remote.listSessions.mockRejectedValueOnce(new Error('無法刷新'));
    await confirmBatch(dialog);
    expect(dialog.textContent).toContain('刪除成功 1 場');
    expect(dialog.textContent).toContain('場次列表刷新失敗');
    expect(localStorage.getItem('itri-current-session')).toBeNull();
    expect(container.querySelector('[aria-label="當前選取場次"]')).toBeNull();
  });

  it.each(['logout','switch','leave','revocation'])('批次刪除在 %s 後不再派送下一筆',async change=>{
    remote.sessions=[session(),old('in-flight','06'),old('untouched','05')];
    let finish!:()=>void;
    vi.mocked(deleteSession).mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const container=await mount();await enterBatch(container);await selectAll(container);
    await click(container,'批次刪除場次');const dialog=batchDialog(container);
    await confirmBatch(dialog);
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith('in-flight');
    expect(button(dialog,'關閉').disabled).toBe(true);
    const authCallback=remote.onAuthStateChange.mock.calls[0][0];
    if(change==='logout'){
      vi.mocked(signOut).mockImplementationOnce(async()=>{authCallback('SIGNED_OUT',null);return {error:null};});
      await click(container,'登出');
    }else if(change==='switch'){
      remote.permissions={...remote.permissions,userId:'different-user'};
      await act(async()=>{authCallback('SIGNED_IN',{user:{id:'different-user',email:'next@example.test'}});});
    }else if(change==='leave'){
      await act(async()=>{window.dispatchEvent(new PageTransitionEvent('pagehide'));});
    }else{
      remote.permissions={...remote.permissions,canRegistration:false};
    }
    await act(async()=>{finish();});
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith('in-flight');
    expect(clearPreparedSchedule).toHaveBeenCalledExactlyOnceWith('in-flight');
    if(change==='revocation')expect(dialog.textContent).toContain('無法確認報到站權限');
    if(change==='logout'||change==='switch')expect(batchDialog(container)).toBeNull();
  });
  afterEach(async()=>{
    await act(async()=>{for(const app of apps)app.root.unmount();});
    for(const app of apps)app.container.remove();
    localStorage.clear();actEnvironment.IS_REACT_ACT_ENVIRONMENT=false;
    vi.mocked(taiwanToday).mockReset();
  });

  it.each([4,2,8])('新增場次設定 %i 間，透過既有建立流程儲存且選擇新場次',async roomCount=>{
    remote.sessions=[];
    const container=await mount();await manage(container);
    const card=creation(container);
    expect(countInput(container).value).toBe('4');
    expect(countInput(container).min).toBe('1');expect(countInput(container).max).toBe('8');
    await input(card.querySelector<HTMLInputElement>('input:not([type])')!,'測試公司');
    await input(countInput(container),String(roomCount));
    expect(Array.from(card.querySelectorAll('li')).map(element=>element.textContent)).toEqual(Array.from({length:roomCount},(_,index)=>`診間${index+1}`));
    await click(container,'建立場次');
    expect(remote.createSession).toHaveBeenCalledExactlyOnceWith('測試公司',expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),'staff-1',roomCount,'standard');
    expect(selectedRow(container).value).toBe('created-session');
    expect(selectedRow(container).textContent).toContain(`超音波診間：${roomCount}間`);
    expect(countInput(container).value).toBe('4');
    expect(container.textContent).toContain('場次建立成功。');
  });

  it.each([0,9])('新增場次輸入 %i 間不可儲存，也不呼叫雲端建立',async roomCount=>{
    remote.sessions=[];const container=await mount();await manage(container);
    await input(creation(container).querySelector<HTMLInputElement>('input:not([type])')!,'測試公司');
    await input(countInput(container),String(roomCount));
    expect(countInput(container).getAttribute('aria-invalid')).toBe('true');
    expect(button(container,'建立場次').disabled).toBe(true);
    expect(creation(container).textContent).toContain('請輸入 1～8 的整數診間數量。');
    await click(container,'建立場次');expect(remote.createSession).not.toHaveBeenCalled();
  });

  it('場次列表顯示各自診間數量，切換場次與工作站都使用選擇的設定',async()=>{
    remote.sessions=[session(),session({id:'session-b',companyName:'另一公司',roomCount:8}),session({id:'legacy',companyName:'舊場次',roomCount:null})];
    localStorage.setItem('itri-current-session','session-a');
    const container=await mount();expect(currentCount(container)).toBe('3');await manage(container);
    expect(sessionRows(container).map(row=>row.textContent)).toEqual([
      'ITRI2026-10-07｜標準模式｜超音波診間：3間進行中｜目前選取','另一公司2026-10-07｜標準模式｜超音波診間：8間進行中','舊場次2026-10-07｜標準模式｜超音波診間：4間進行中',
    ]);
    await select(container,'session-b');
    expect(container.querySelector<HTMLFormElement>('form')?.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('8');
    await click(container,'返回報到站');expect(currentCount(container)).toBe('8');
    await click(container,'超音波控制台');expect(currentCount(container)).toBe('8');
    await click(container,'超音波診間');expect(currentCount(container)).toBe('8');
    await click(container,'健檢報到站');await manage(container);await select(container,'legacy');
    await click(container,'返回報到站');expect(currentCount(container)).toBe('4');
  });

  it('150 筆場次的搜尋與日期分類只改列表，篩選外的選取仍可管理',async()=>{
    remote.sessions=[
      session({id:'future',companyName:'甲公司 ACME',sessionDate:'2026-10-09',workflowMode:'simple',roomCount:5}),
      session({companyName:'甲公司 ACME'}),
      session({id:'past',companyName:'甲公司 ACME',sessionDate:'2026-10-06',status:'closing'}),
      ...Array.from({length:147},(_,i)=>session({id:`other-${i}`,companyName:`測試公司 ${i}`,sessionDate:'2026-10-08'})),
    ];
    localStorage.setItem('itri-current-session','future');
    const container=await mount();await manage(container);
    const search=container.querySelector<HTMLInputElement>('[placeholder="搜尋公司名稱"]')!;
    const details=container.querySelector('[aria-label="當前選取場次"]')!;
    const ids=()=>sessionRows(container).map(row=>row.value);
    expect(button(container,'今日場次（1）').getAttribute('aria-pressed')).toBe('true');
    expect(ids()).toEqual(['session-a']);
    expect(container.textContent).toContain('目前場次不在篩選結果');
    expect(details.textContent).toContain('2026-10-09');
    expect(details.textContent).toContain('簡易模式');
    expect(details.textContent).toContain('超音波診間：5間');
    expect(details.textContent).toContain('匯出今日超音波狀況');
    expect(details.textContent).toContain('清除資料或刪除場次');
    await click(container,'全部（150）');
    await input(search,'  acMe  ');
    expect(ids()).toEqual(['session-a','future','past']);
    await click(container,'未來場次（148）');
    expect(ids()).toEqual(['future']);
    await select(container,'future');
    await click(container,'過去場次（1）');
    expect(ids()).toEqual(['past']);
    expect(sessionRows(container)[0].textContent).toContain('關閉處理中');
    await input(search,'不存在');
    expect(container.textContent).toContain('沒有符合條件的場次');
    expect(details.textContent).toContain('2026-10-09');
    expect(localStorage.getItem('itri-current-session')).toBe('future');
    expect(remote.listSessions).toHaveBeenCalledOnce();
    expect(remote.listParticipants).toHaveBeenCalledExactlyOnceWith('future');
    expect(remote.subscribeParticipants).toHaveBeenCalledTimes(1);
    expect(remote.subscribeSessions).toHaveBeenCalledTimes(1);
    await input(search,'');
    await select(container,'past');
    expect(remote.listParticipants).toHaveBeenLastCalledWith('past');
    expect(selectedRow(container).value).toBe('past');
    await click(container,'返回報到站');await manage(container);
    expect(ids()).toEqual(['session-a']);
    expect(container.querySelector('[aria-label="當前選取場次"]')?.textContent).toContain('2026-10-06');
  });

  it('工作場次依今日、未來、過去分組，唯一今日進行中優先於首筆未來場次',async()=>{
    remote.sessions=[
      session({id:'future',sessionDate:'2026-10-09'}),
      session({id:'near',sessionDate:'2026-10-08'}),
      session({id:'closing',status:'closing'}), session(),
      session({id:'past',sessionDate:'2026-10-06'}),
    ];
    localStorage.setItem('itri-current-session','已不存在');
    const container=await mount();
    expect(remote.listParticipants).toHaveBeenCalledExactlyOnceWith('session-a');
    await click(container,'超音波控制台');
    const work=container.querySelector<HTMLSelectElement>('[aria-label="工作場次"]')!;
    expect(Array.from(work.querySelectorAll('optgroup'),group=>[group.label,Array.from(group.children,option=>(option as HTMLOptionElement).value)])).toEqual([
      ['今日場次',['closing','session-a']],['未來場次',['near','future']],['過去場次',['past']],
    ]);
    for(const id of ['future','past','session-a']){
      await act(async()=>{work.value=id;work.dispatchEvent(new Event('change',{bubbles:true}));});
      expect(remote.listParticipants).toHaveBeenLastCalledWith(id);
    }
    remote.sessions.unshift(session({id:'new-today'}));
    vi.mocked(taiwanToday).mockReturnValue('2026-10-08');
    localStorage.setItem('itri-current-session','near');
    await broadcast();
    expect(work.value).toBe('session-a');
    expect(remote.listParticipants).toHaveBeenCalledTimes(4);
  });

  it.each([false,true])('無今日進行中或有多個今日進行中（%s）時保持未選擇',async multiple=>{
    remote.sessions=[session({id:'future',sessionDate:'2026-10-09'}),session({id:'closing',status:'closing'}),session({id:'past',sessionDate:'2026-10-06'})];
    if(multiple)remote.sessions.push(session(),session({id:'another'}));
    const container=await mount();
    expect(container.textContent).toContain('請選擇工作場次');
    expect(remote.listParticipants).not.toHaveBeenCalled();
    expect(localStorage.getItem('itri-current-session')).toBeNull();
    await manage(container);
    expect(selectedRow(container)).toBeUndefined();
    expect(container.querySelector('[aria-label="當前選取場次"]')).toBeNull();
  });

  it('主動建立未來場次後仍選取新場次，可在詳細區取消選取',async()=>{
    const container=await mount();await manage(container);
    const card=creation(container);
    await input(card.querySelector<HTMLInputElement>('input:not([type])')!,'未來測試公司');
    await input(card.querySelector<HTMLInputElement>('input[type="date"]')!,'2026-10-20');
    await click(container,'建立場次');
    expect(remote.createSession).toHaveBeenCalledExactlyOnceWith('未來測試公司','2026-10-20','staff-1',4,'standard');
    expect(remote.listParticipants).toHaveBeenLastCalledWith('created-session');
    expect(container.querySelector('[aria-label="當前選取場次"]')?.textContent).toContain('未來測試公司');
    expect(container.textContent).toContain('目前場次不在篩選結果');
    await click(container,'取消選取場次');
    await click(container,'未來場次（1）');
    expect(container.querySelector('[aria-label="當前選取場次"]')).toBeNull();
    expect(remote.listParticipants).toHaveBeenCalledTimes(2);
  });

  it('複製篩選外已完成檢查的標準場次只填表，選好日期後建立並選取獨立空白場次',async()=>{
    const source=session({id:'source',companyName:'晨光測試公司',sessionDate:'2026-10-06',workflowMode:'standard',roomCount:6,status:'closing'});
    const examined:Participant={...participant(source.id),status:'已完成',checkinNo:'A1',checkedInAt:'2026-10-06T00:00:00Z'};
    remote.sessions=[session({companyName:'篩選結果公司',workflowMode:'simple'}),source];
    remote.listParticipants.mockImplementation(async(id:string)=>id===source.id?[examined]:[]);
    localStorage.setItem('itri-current-session',source.id);
    const container=await mount();
    expect(container.textContent).toContain(examined.name);
    await manage(container);
    expect(sessionRows(container).map(row=>row.value)).toEqual(['session-a']);
    expect(container.textContent).toContain('目前場次不在篩選結果');

    const fields=creationFields(container);
    expect(fields.date.value).toBe(TEST_TODAY);
    const writeStorage=vi.spyOn(Storage.prototype,'setItem');
    try{
      await click(container,'複製場次');
      expect(writeStorage).not.toHaveBeenCalled();
    }finally{writeStorage.mockRestore();}
    expect(fields.company.value).toBe(source.companyName);
    expect(fields.standard.checked).toBe(true);
    expect(fields.roomCount.value).toBe('6');
    expect(fields.date.value).toBe('');
    expect(document.activeElement).toBe(fields.date);
    expect(button(container,'建立場次').disabled).toBe(true);
    await click(container,'建立場次');
    expect(remote.createSession).not.toHaveBeenCalled();
    expect(remote.listSessions).toHaveBeenCalledOnce();
    expect(remote.listParticipants).toHaveBeenCalledExactlyOnceWith(source.id);
    expect(remote.subscribeParticipants).toHaveBeenCalledTimes(1);
    expect(remote.updateSessionRoomCount).not.toHaveBeenCalled();
    expect(listExaminations).not.toHaveBeenCalled();
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
    expect(localStorage.getItem('itri-current-session')).toBe(source.id);
    expect(container.querySelector('[aria-label="當前選取場次"]')?.textContent).toContain(source.sessionDate);
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    const newDate='2026-10-20';
    await input(fields.date,newDate);
    await click(container,'建立場次');
    expect(remote.createSession).toHaveBeenCalledExactlyOnceWith(source.companyName,newDate,'staff-1',6,'standard');
    expect(remote.listSessions).toHaveBeenCalledTimes(2);
    expect(remote.listParticipants.mock.calls).toEqual([[source.id],['created-session']]);
    expect(localStorage.getItem('itri-current-session')).toBe('created-session');
    expect(container.textContent).toContain('場次建立成功。');
    expect(fields.company.value).toBe('');
    expect(fields.roomCount.value).toBe('4');
    expect(fields.standard.checked).toBe(true);
    await click(container,'返回報到站');
    expect(container.querySelector('[data-checkin-session="created-session"]')?.getAttribute('data-participant-count')).toBe('0');
    expect(container.textContent).not.toContain(examined.name);

    expect(remote.sessions.find(value=>value.id===source.id)).toEqual(source);
    await manage(container);
    await click(container,'過去場次（1）');
    await select(container,source.id);
    await click(container,'返回報到站');
    expect(container.querySelector('[data-checkin-session="source"]')?.getAttribute('data-participant-count')).toBe('1');
    expect(container.textContent).toContain(examined.name);
  });

  it.each([
    {mode:'simple',roomCount:2,expectedMode:'simple',expectedRoomCount:'2'},
    {mode:undefined,roomCount:null,expectedMode:'standard',expectedRoomCount:'4'},
  ] as const)('複製場次模式 $mode 與診間數 $roomCount 時沿用既有預設',async({mode,roomCount,expectedMode,expectedRoomCount})=>{
    remote.sessions=[session({workflowMode:mode,roomCount})];
    const container=await mount();await manage(container);
    const fields=creationFields(container);
    await act(async()=>{(expectedMode==='simple'?fields.standard:fields.simple).click();});
    await input(fields.roomCount,'8');
    await click(container,'複製場次');
    expect(fields.company.value).toBe('ITRI');
    expect(fields[expectedMode].checked).toBe(true);
    expect(fields.roomCount.value).toBe(expectedRoomCount);
    expect(fields.date.value).toBe('');
    expect(remote.createSession).not.toHaveBeenCalled();
  });

  it('未選場次時沒有複製入口，複製後可改用表單值，建立中不可再複製或送出',async()=>{
    const source=session({workflowMode:'simple',roomCount:2});
    remote.sessions=[source,session({id:'another',companyName:'另一家測試公司'})];
    let finishCreation!:(value:Session)=>void;
    remote.createSession.mockImplementation(()=>new Promise<Session>(resolve=>{finishCreation=resolve;}));
    const container=await mount();await manage(container);
    expect(container.querySelector('[aria-label="當前選取場次"]')).toBeNull();
    expect(container.textContent).not.toContain('複製場次');
    await select(container,source.id);
    await click(container,'複製場次');

    const fields=creationFields(container);
    await input(fields.company,'另一家測試公司');
    await input(fields.date,'2026-10-21');
    await input(fields.roomCount,'7');
    await act(async()=>fields.standard.click());
    await click(container,'建立場次');
    expect(button(container,'複製場次').disabled).toBe(true);
    expect(button(container,'建立場次').disabled).toBe(true);
    await click(container,'複製場次');
    await click(container,'建立場次');
    expect(fields.company.value).toBe('另一家測試公司');
    expect(fields.date.value).toBe('2026-10-21');
    expect(remote.createSession).toHaveBeenCalledExactlyOnceWith('另一家測試公司','2026-10-21','staff-1',7,'standard');

    const created=session({id:'created-session',companyName:'另一家測試公司',sessionDate:'2026-10-21',roomCount:7,workflowMode:'standard'});
    remote.sessions.push(created);
    await act(async()=>finishCreation(created));
    expect(button(container,'複製場次').disabled).toBe(false);
    expect(remote.listParticipants).toHaveBeenLastCalledWith(created.id);
  });

  it.each([
    ['同一公司與日期的場次已存在，請從既有場次選擇。','同一公司與日期的場次已存在，請從既有場次選擇。',TEST_TODAY],
    ['Failed to fetch','無法連線至雲端，請檢查網路後重試。','2026-10-08'],
  ])('複製後遇到 %s 時維持原場次及已填表單',async(error,message,date)=>{
    const source=session({workflowMode:'simple',roomCount:2});
    remote.sessions=[source];
    remote.createSession.mockRejectedValueOnce(new Error(error));
    const container=await mount();await manage(container);
    await click(container,'複製場次');
    const fields=creationFields(container);
    await input(fields.date,date);
    await click(container,'建立場次');
    expect(remote.createSession).toHaveBeenCalledExactlyOnceWith(source.companyName,date,'staff-1',2,'simple');
    expect(container.textContent).toContain(message);
    expect(container.textContent).not.toContain('場次建立成功。');
    expect(selectedRow(container).value).toBe(source.id);
    expect(remote.sessions).toEqual([source]);
    expect(remote.listSessions).toHaveBeenCalledOnce();
    expect(remote.listParticipants).toHaveBeenCalledExactlyOnceWith(source.id);
    expect(remote.updateSessionRoomCount).not.toHaveBeenCalled();
    expect(fields.company.value).toBe(source.companyName);
    expect(fields.date.value).toBe(date);
    expect(fields.roomCount.value).toBe('2');
    expect(fields.simple.checked).toBe(true);
    expect(button(container,'建立場次').disabled).toBe(false);
  });

  it.each(['clear','delete'] as const)('篩選外的目前場次仍依原確認字串執行 %s，目標為原場次',async action=>{
    remote.sessions=[session(),session({id:'past',companyName:'過去測試公司',sessionDate:'2026-10-06'})];
    localStorage.setItem('itri-current-session','past');
    vi.mocked(clearSessionSchedule).mockReset().mockResolvedValue(undefined);
    vi.mocked(deleteSession).mockReset().mockImplementation(async id=>{
      remote.sessions=remote.sessions.filter(row=>row.id!==id);
    });
    const container=await mount();await manage(container);
    expect(container.textContent).toContain('目前場次不在篩選結果');
    await click(container,'清除排程或刪除場次');
    const dialog=container.querySelector<HTMLElement>('[aria-label="管理場次"]')!;
    const deleting=action==='delete';
    const phrase=deleting?'刪除場次':'清除排程';
    const confirm=deleting?'確認刪除':'確認清除';
    await click(dialog,deleting?'刪除整個場次':'清除今日排程');
    expect(dialog.textContent).toContain('公司：過去測試公司');
    expect(dialog.textContent).toContain('日期：2026-10-06');
    expect(dialog.textContent).toContain(`請輸入「${phrase}」以確認`);
    expect(button(dialog,confirm).disabled).toBe(true);
    await input(dialog.querySelector('input')!,phrase);
    await click(dialog,confirm);
    expect(deleting?deleteSession:clearSessionSchedule).toHaveBeenCalledExactlyOnceWith('past');
    expect(deleting?clearSessionSchedule:deleteSession).not.toHaveBeenCalled();
  });

  it.each(cleanupActions)('$mode $action 保留確認流程，顯示範圍與匯出提醒，未完成者只提示',async({action,mode,label,phrase,confirm})=>{
    const source=session({companyName:'原場次測試公司',workflowMode:mode});
    const next=session({id:'session-b',companyName:'另一測試公司'});
    remote.sessions=[source,next];
    localStorage.setItem('itri-current-session',source.id);
    const people:Participant['status'][]=mode==='standard'?['未報到','等候中','檢查中','已完成']:['等候中','檢查中','已完成'];
    remote.listParticipants.mockResolvedValue(people.map((status,i)=>({...participant(source.id),id:String(i),status})));
    vi.mocked(deleteSession).mockImplementation(async()=>{remote.sessions=[next];});
    const cloud=action==='delete'?deleteSession:clearSessionSchedule;
    const container=await mount();
    const dialog=await openCleanup(container,mode);
    const details=container.querySelector<HTMLElement>('[aria-label="當前選取場次"]')!;
    for(const scope of [dialog,details]){
      expect(getStat(scope,'已報到未完成')).toBe('2 人');
      expect(getStat(scope,'檢查中')).toBe('1 人');
    }
    expect(getStat(dialog,'未報到')).toBe(mode==='simple'?undefined:'1 人');
    await click(dialog,label);
    expect(dialog.textContent).toContain('公司：原場次測試公司');
    expect(dialog.textContent).toContain('日期：2026-10-07');
    expect(dialog.textContent).toContain(action==='delete'?'刪除本場次及相關雲端作業資料':'場次設定仍保留，可繼續使用');
    expect(dialog.textContent).toContain('目前瀏覽器的本場次整理排程及上傳狀態');
    expect(dialog.textContent).toContain('公司本機大名單、歷年超音波資料、其他場次與已下載的 Excel 均保留');
    expect(dialog.textContent).toContain('如需保留本場次報到及超音波檢查紀錄，請先完成 Excel 匯出。');
    expect(dialog.textContent).toContain('目前仍有 2 位已報到受檢者尚未完成檢查，其中 1 位正在檢查中');
    await input(dialog.querySelector('input')!,'錯誤文字');
    await click(dialog,confirm);
    await click(dialog,'取消');
    expect(cloud).not.toHaveBeenCalled();
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
    await click(dialog,label);
    expect(dialog.querySelector('input')?.value).toBe('');
    expect(button(dialog,confirm).disabled).toBe(true);
    await input(dialog.querySelector('input')!,phrase);
    await click(dialog,confirm);
    expect(cloud).toHaveBeenCalledExactlyOnceWith(source.id);
    expect(clearPreparedSchedule).toHaveBeenCalledExactlyOnceWith(source.id);
    expect(vi.mocked(cloud).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(clearPreparedSchedule).mock.invocationCallOrder[0]);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain(action==='delete'?'場次及其雲端作業資料已刪除':'相關作業資料已清除；場次與公司大名單仍保留');
    expect(localStorage.getItem('itri-current-session')).toBe(action==='delete'?next.id:source.id);
  });

  it.each(['切換','遠端移除'] as const)('首次送出前%s來源，舊確認失效且不顯示後續場次的統計',async change=>{
    const source=session({companyName:'原場次測試公司'});
    const next=session({id:'session-b',companyName:'另一測試公司'});
    remote.sessions=[source,next];
    localStorage.setItem('itri-current-session',source.id);
    remote.listParticipants.mockImplementation(async(id:string)=>id===next.id?[{...participant(next.id),status:'檢查中'}]:[]);
    const container=await mount();
    const dialog=await openCleanup(container,'standard');
    await click(dialog,'清除今日排程');
    await input(dialog.querySelector('input')!,'清除排程');
    const oldSubmit=button(dialog,'確認清除');
    if(change==='切換')await select(container,next.id);
    else{remote.sessions=[next];await broadcast();}
    expect(getStat(dialog,'公司名稱')).toBe(source.companyName);
    expect(getStat(dialog,'檢查中')).toBe('尚未確認');
    expect(dialog.textContent).toContain('請關閉視窗，再開啟要管理的場次');
    await act(async()=>oldSubmit.click());
    if(change==='切換'){
      await select(container,source.id);
      expect(dialog.textContent).toContain('請關閉視窗，再開啟要管理的場次');
      expect(dialog.querySelector('input')).toBeNull();
    }
    expect(clearSessionSchedule).not.toHaveBeenCalled();
    expect(deleteSession).not.toHaveBeenCalled();
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
  });

  it('同步讀取尚未完成或失敗時不宣稱零人，仍保留原確認條件',async()=>{
    let failRead!:(error:Error)=>void;
    remote.listParticipants.mockImplementation(()=>new Promise<Participant[]>((_resolve,reject)=>{failRead=reject;}));
    const container=await mount();
    const dialog=await openCleanup(container,'standard');
    expect(getStat(dialog,'已報到未完成')).toBe('尚未確認');
    await click(dialog,'清除今日排程');
    await act(async()=>failRead(new Error('測試讀取失敗')));
    expect(getStat(dialog,'檢查中')).toBe('尚未確認');
    expect(dialog.textContent).toContain('尚未確認此場次的最新人數');
    expect(dialog.textContent).not.toContain('0 人');
    await input(dialog.querySelector('input')!,'清除排程');
    expect(button(dialog,'確認清除').disabled).toBe(false);
  });

  it.each([
    {action:'clear',next:true,label:'清除今日排程',phrase:'清除排程',confirm:'確認清除'},
    {action:'delete',next:true,label:'刪除整個場次',phrase:'刪除場次',confirm:'確認刪除'},
    {action:'delete',next:false,label:'刪除整個場次',phrase:'刪除場次',confirm:'確認刪除'},
  ] as const)('$action 雲端請求中來源移除（另有場次 $next），本機失敗後只重試原 UUID',async({action,next,label,phrase,confirm})=>{
    let finishCloud!:()=>void;
    let finishLocal!:(count:number)=>void;
    const cloud=vi.mocked(action==='delete'?deleteSession:clearSessionSchedule);
    const opposite=action==='delete'?clearSessionSchedule:deleteSession;
    cloud.mockImplementation(()=>new Promise<void>(resolve=>{finishCloud=resolve;}));
    vi.mocked(clearPreparedSchedule).mockRejectedValueOnce(new Error('測試本機交易失敗'))
      .mockRejectedValueOnce(new Error('測試重試失敗'))
      .mockImplementationOnce(()=>new Dexie.Promise<number>(resolve=>{finishLocal=resolve;}));
    const container=await mount();
    const dialog=await openCleanup(container,'standard');
    await click(dialog,label);
    expect(getStat(dialog,'檢查中')).toBe('0 人');
    expect(dialog.textContent).not.toContain('尚未完成檢查');
    await input(dialog.querySelector('input')!,phrase);
    const submit=button(dialog,confirm);
    await act(async()=>{submit.click();submit.click();});
    expect(cloud).toHaveBeenCalledExactlyOnceWith('session-a');
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
    remote.sessions=next?[session({id:'session-b',companyName:'另一測試公司'})]:[];
    await broadcast();
    expect(next?selectedRow(container).value:sessionRows(container).length).toBe(next?'session-b':0);
    expect(getStat(dialog,'公司名稱')).toBe('ITRI');
    await act(async()=>finishCloud());
    expect(dialog.textContent).toContain('雲端已完成，但目前裝置的本機排程資料清除失敗');
    expect(clearPreparedSchedule).toHaveBeenCalledExactlyOnceWith('session-a');
    expect(container.textContent).not.toContain('公司大名單未受影響');
    expect(dialog.querySelector('input')).toBeNull();
    await click(dialog,'重試本機清除');
    expect(dialog.textContent).toContain('測試重試失敗');
    expect(cloud).toHaveBeenCalledOnce();
    const retry=button(dialog,'重試本機清除');
    await act(async()=>{retry.click();retry.click();});
    expect(vi.mocked(clearPreparedSchedule).mock.calls).toEqual([['session-a'],['session-a'],['session-a']]);
    await act(async()=>finishLocal(0));
    expect(cloud).toHaveBeenCalledOnce();
    expect(opposite).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain(action==='delete'?'場次及其雲端作業資料已刪除':'今日排程與相關作業資料已清除');
    expect(localStorage.getItem('itri-current-session')).toBe(next?'session-b':action==='delete'?null:'session-a');
  });

  it('雲端失敗時不清除本機，後續成功但同步失敗時據實提示',async()=>{
    vi.mocked(clearSessionSchedule).mockRejectedValueOnce(new Error('測試雲端失敗'));
    const container=await mount();
    const dialog=await openCleanup(container,'standard');
    await click(dialog,'清除今日排程');
    await input(dialog.querySelector('input')!,'清除排程');
    await click(dialog,'確認清除');
    expect(dialog.textContent).toContain('雲端操作失敗，未變更本機資料');
    expect(clearPreparedSchedule).not.toHaveBeenCalled();
    remote.listSessions.mockRejectedValueOnce(new Error('測試刷新失敗'));
    await click(dialog,'確認清除');
    expect(container.textContent).toContain('今日排程與相關作業資料已清除');
    expect(container.textContent).toContain('畫面同步失敗，請重新整理');
    expect(container.textContent).not.toContain('雲端操作失敗');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(clearSessionSchedule).toHaveBeenCalledTimes(2);
    expect(clearPreparedSchedule).toHaveBeenCalledExactlyOnceWith('session-a');
  });

  it.each(['關閉視窗','切換工作站'])('%s 離開本機重試時提示尚未清除，不宣告完整成功',async exit=>{
    vi.mocked(clearPreparedSchedule).mockRejectedValueOnce(new Error('測試本機交易失敗'));
    const container=await mount();
    const dialog=await openCleanup(container,'standard');
    await click(dialog,'清除今日排程');
    await input(dialog.querySelector('input')!,'清除排程');
    await click(dialog,'確認清除');
    if(exit==='關閉視窗')await act(async()=>dialog.querySelector<HTMLButtonElement>('[aria-label="關閉"]')!.click());
    else await click(container,'超音波控制台');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('ITRI（2026-10-07）雲端操作已完成，此瀏覽器的本機排程資料尚未清除');
    expect(container.textContent).not.toContain('今日排程與相關作業資料已清除');
  });

  it('儲存編輯後重新載入場次，報到站取得已儲存數量',async()=>{
    remote.sessions=[session({sessionDate:taiwanToday()})];
    expect(remote.sessions[0].sessionDate).toBe(TEST_TODAY);
    expect(remote.sessions[0].roomCount).toBe(3);
    const container=await mount();await manage(container);
    const editor=container.querySelector<HTMLFormElement>('form')!;
    expect(button(container,'儲存診間數量').disabled).toBe(false);
    await input(editor.querySelector<HTMLInputElement>('input[type="number"]')!,'6');
    await act(async()=>{editor.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
    expect(remote.updateSessionRoomCount).toHaveBeenCalledExactlyOnceWith('session-a',6);
    expect(selectedRow(container).textContent).toContain('超音波診間：6間');
    expect(container.textContent).toContain('超音波診間數量已更新為 6 間。');
    await click(container,'返回報到站');expect(currentCount(container)).toBe('6');
  });

  it('歷史日期的 active 場次診間數量唯讀，禁止儲存或直接提交',async()=>{
    remote.sessions=[session({sessionDate:'2026-10-06',roomCount:6})];
    expect(taiwanToday()).toBe(TEST_TODAY);
    localStorage.setItem('itri-current-session','session-a');
    const container=await mount();await manage(container);
    const editor=container.querySelector<HTMLFormElement>('form')!;
    const count=editor.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(count.value).toBe('6');expect(count.disabled).toBe(true);
    expect(button(container,'儲存診間數量').disabled).toBe(true);
    await click(container,'儲存診間數量');
    await act(async()=>{editor.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
    expect(remote.updateSessionRoomCount).not.toHaveBeenCalled();
    expect(remote.sessions[0].roomCount).toBe(6);
  });

  it('場次 Realtime 事件重新載入目前場次，兩個 App 同步讀取同一雲端數量',async()=>{
    const first=await mount();const second=await mount();
    expect(remote.listeners.size).toBe(2);expect(currentCount(first)).toBe('3');expect(currentCount(second)).toBe('3');
    await click(first,'超音波控制台');await manage(second);
    remote.sessions[0].roomCount=6;await broadcast();
    expect(currentCount(first)).toBe('6');
    expect(selectedRow(second).textContent).toContain('超音波診間：6間');
    expect(second.querySelector<HTMLFormElement>('form')?.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('6');
    await click(second,'返回報到站');expect(currentCount(second)).toBe('6');
    remote.sessions[0].roomCount=2;await broadcast();
    expect(currentCount(first)).toBe('2');expect(currentCount(second)).toBe('2');
  });

  it('Realtime 在場次查詢中到達時不並行重讀，完成後追讀最新診間數量',async()=>{
    const container=await mount();expect(currentCount(container)).toBe('3');
    let resolveEarlier!:(values:Session[])=>void;
    const earlierSnapshot=remote.sessions.map(value=>({...value}));
    remote.listSessions.mockImplementationOnce(()=>new Promise<Session[]>(resolve=>{resolveEarlier=resolve;}));
    await broadcast();
    expect(remote.listSessions).toHaveBeenCalledTimes(2);
    remote.sessions[0].roomCount=6;
    await broadcast();
    expect(remote.listSessions).toHaveBeenCalledTimes(2);
    expect(currentCount(container)).toBe('3');
    await act(async()=>{resolveEarlier(earlierSnapshot);});
    expect(currentCount(container)).toBe('6');
    await manage(container);
    expect(selectedRow(container).textContent).toContain('超音波診間：6間');
    expect(container.querySelector<HTMLFormElement>('form')?.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('6');
    expect(remote.listSessions).toHaveBeenCalledTimes(3);
  });

  it('切換場次後，舊場次受檢者查詢延遲回覆不會污染新場次名單',async()=>{
    remote.sessions=[session(),session({id:'session-b',companyName:'另一公司',roomCount:6})];
    localStorage.setItem('itri-current-session','session-a');
    let resolveEarlier!:(values:Participant[])=>void;
    remote.listParticipants.mockImplementation((id:string)=>id==='session-a'?new Promise<Participant[]>(resolve=>{resolveEarlier=resolve;}):Promise.resolve([participant('session-b')]));
    const container=await mount();
    expect(remote.listParticipants).toHaveBeenCalledExactlyOnceWith('session-a');
    await manage(container);await select(container,'session-b');await click(container,'返回報到站');
    expect(container.querySelector('[data-checkin-session]')?.getAttribute('data-checkin-session')).toBe('session-b');
    expect(container.textContent).toContain('session-b 受檢者');
    await act(async()=>{resolveEarlier([participant('session-a')]);});
    expect(container.textContent).toContain('session-b 受檢者');
    expect(container.textContent).not.toContain('session-a 受檢者');
    expect(container.querySelector('[data-participant-count]')?.getAttribute('data-participant-count')).toBe('1');
    expect(currentCount(container)).toBe('6');
  });

  it('其他平板刪除目前場次後，自動切到另一場次且讀取中不顯示舊受檢者',async()=>{
    remote.sessions=[session(),session({id:'session-b',companyName:'另一公司',roomCount:2})];
    localStorage.setItem('itri-current-session','session-a');
    let resolveNext!:(values:Participant[])=>void;
    remote.listParticipants.mockImplementation((id:string)=>id==='session-a'?Promise.resolve([participant('session-a')]):new Promise<Participant[]>(resolve=>{resolveNext=resolve;}));
    const container=await mount();expect(container.textContent).toContain('session-a 受檢者');
    remote.sessions=remote.sessions.filter(value=>value.id!=='session-a');
    await broadcast();
    expect(remote.listParticipants).toHaveBeenLastCalledWith('session-b');
    expect(container.querySelector('[data-checkin-session]')?.getAttribute('data-checkin-session')).toBe('session-b');
    expect(container.querySelector('[data-participant-count]')?.getAttribute('data-participant-count')).toBe('0');
    expect(container.textContent).not.toContain('session-a 受檢者');
    expect(container.textContent).toContain('現場進度尚未確認');
    expect(container.querySelector('[aria-label="現場進度（全場）"]')?.textContent).not.toContain('今日排程 0 人');
    expect(currentCount(container)).toBe('2');
    await act(async()=>{resolveNext([participant('session-b')]);});
    expect(container.querySelector('[aria-label="現場進度（全場）"]')?.textContent).toContain('今日排程 1 人');
    expect(container.textContent).toContain('session-b 受檢者');
    expect(container.textContent).not.toContain('session-a 受檢者');
    expect(container.querySelector('[data-participant-count]')?.getAttribute('data-participant-count')).toBe('1');
  });

  it('重新掛載會重讀雲端並恢復所選場次，不套用建立場次的預設值',async()=>{
    remote.sessions=[session(),session({id:'session-b',companyName:'另一公司',roomCount:7})];
    const container=await mount();await manage(container);await select(container,'session-b');
    expect(localStorage.getItem('itri-current-session')).toBe('session-b');
    const oldApp=apps.shift()!;await act(async()=>{oldApp.root.unmount();});oldApp.container.remove();
    expect(remote.unsubscribeSessions).toHaveBeenCalledOnce();
    const refreshed=await mount();expect(currentCount(refreshed)).toBe('7');
    expect(refreshed.querySelector('[data-overview-session]')?.getAttribute('data-overview-session')).toBe('session-b');
    expect(remote.listSessions).toHaveBeenCalledTimes(2);
  });

  it('focus背景確認保留管理畫面，場次Realtime更新歷史數量且維持唯讀',async()=>{
    remote.sessions=[session({id:'historical-session',status:'closed',roomCount:2})];
    localStorage.setItem('itri-current-session','historical-session');
    const container=await mount();await manage(container);
    expect(selectedRow(container).textContent).toContain('超音波診間：2間');
    const editor=container.querySelector<HTMLFormElement>('form')!;
    expect(editor.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('2');
    expect(editor.querySelector<HTMLInputElement>('input[type="number"]')?.disabled).toBe(true);
    expect(button(container,'儲存診間數量').disabled).toBe(true);
    expect(remote.updateSessionRoomCount).not.toHaveBeenCalled();
    remote.sessions[0].roomCount=3;
    await act(async()=>{window.dispatchEvent(new Event('focus'));});
    await settleRefresh();
    expect(editor.isConnected).toBe(true);
    expect(selectedRow(container).textContent).toContain('超音波診間：2間');
    expect(button(container,'儲存診間數量').disabled).toBe(true);
    await broadcast();
    expect(selectedRow(container).textContent).toContain('超音波診間：3間');
    expect(editor.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('3');
    expect(container.querySelector<HTMLFormElement>('form')?.querySelector<HTMLInputElement>('input[type="number"]')?.disabled).toBe(true);
    await click(container,'返回報到站');expect(currentCount(container)).toBe('3');
  });
});
