import {act,useReducer} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {UltrasoundRoom} from '../features/room/UltrasoundRoom';
import {downloadImportTemplate} from '../features/import-help/templates';
import {parseHistoryFile} from '../features/history/import';
import {clearHistory,importHistory} from '../features/history/db';
import type {Examination,HistoricalRecord,Participant,RoomState,Session} from '../types';
import type {RoomClaimState} from '../features/room/useRoomClaims';

type CloudPayload={eventType:string;new:Record<string,unknown>;old:Record<string,unknown>};
const realtime=vi.hoisted(()=>({handlers:[] as Array<(payload:CloudPayload)=>void>}));
vi.mock('../lib/supabase',()=>({requireSupabase:()=>({channel:()=>{const channel={on:(_event:string,_filter:unknown,handler:(payload:CloudPayload)=>void)=>{realtime.handlers.push(handler);return channel;},subscribe:()=>channel};return channel;},removeChannel:vi.fn()})}));
type StoredRoom=RoomState;
const remote=vi.hoisted(()=>({
  rooms:[] as StoredRoom[],roomCount:undefined as number|undefined,loading:false,error:'',refresh:vi.fn(),acceptRoom:vi.fn(),setAway:vi.fn(),
  roomExamination:vi.fn(),examinations:vi.fn(),examination:vi.fn(),restoreDraft:vi.fn(),saveDraft:vi.fn(),start:vi.fn(),complete:vi.fn(),clock:vi.fn(),
  historyById:vi.fn(),historyByEmployee:vi.fn(),stats:vi.fn(),
  queueParticipants:[] as Participant[],
  claimSession:null as string|null,claimRoom:null as string|null,claimOwned:true,claimConfirmed:true,claimLoading:false,claimBusy:false,claimError:'',claimWarning:'',otherClaims:[] as string[],claimSelect:vi.fn(),claimRefresh:vi.fn(),claimRelease:vi.fn(),claimRevoke:vi.fn(),claimInputs:vi.fn(),
}));
vi.mock('../features/workflow/service',()=>({getStandardWaitingQueue:vi.fn(async(sessionId:string)=>new Map(remote.queueParticipants.filter(person=>person.sessionId===sessionId&&person.status==='等候中').map((person,index)=>[person.id,index+1])))}));
vi.mock('../features/room/useRoomStates',()=>({useRoomStates:()=>({rooms:remote.rooms,roomCount:remote.roomCount,loading:remote.loading,error:remote.error,refresh:remote.refresh,acceptRoom:remote.acceptRoom})}));
vi.mock('../features/room/service',async importOriginal=>({...await importOriginal<typeof import('../features/room/service')>(),setRoomAway:remote.setAway}));
vi.mock('../features/examination/service',()=>({getRoomExamination:remote.roomExamination,listExaminations:remote.examinations,getExamination:remote.examination,restoreDraft:remote.restoreDraft,saveExaminationDraft:remote.saveDraft,startExamination:remote.start,completeExamination:remote.complete,cloudNow:remote.clock}));
vi.mock('../features/history/db',()=>({findHistoryByNationalId:remote.historyById,findHistoryByEmployeeNo:remote.historyByEmployee,historyStats:remote.stats,clearHistory:vi.fn(),importHistory:vi.fn()}));
vi.mock('../features/history/import',()=>({parseHistoryFile:vi.fn()}));
vi.mock('../features/import-help/templates',async importOriginal=>({...await importOriginal<typeof import('../features/import-help/templates')>(),downloadImportTemplate:vi.fn()}));
vi.mock('../features/room/useRoomClaims',()=>({useRoomClaims:function useRoomClaims(sessionId:string|null,roomCount=4,preferred='診間 1'){
  const[,redraw]=useReducer(value=>value+1,0);
  remote.claimInputs(sessionId,roomCount,preferred);
  const roomIds=Array.from({length:roomCount},(_,index)=>`診間 ${index+1}`);
  if(remote.claimSession!==sessionId){remote.claimSession=sessionId;remote.claimRoom=sessionId?(roomIds.includes(preferred)?preferred:roomIds[0]):null;}
  if(remote.claimRoom&&!roomIds.includes(remote.claimRoom))remote.claimRoom=roomIds[0];
  return{roomId:remote.claimRoom,isOwned:remote.claimOwned&&Boolean(sessionId),claimConfirmed:remote.claimConfirmed&&Boolean(sessionId),loading:remote.claimLoading,busy:remote.claimBusy,error:remote.claimError,warning:remote.claimWarning,
    allOccupied:!remote.claimOwned&&roomIds.every(roomId=>remote.otherClaims.includes(roomId)),
    claims:roomIds.map(roomId=>({sessionId:sessionId??'',roomId,isMine:remote.claimOwned&&remote.claimRoom===roomId,isClaimed:(remote.claimOwned&&remote.claimRoom===roomId)||remote.otherClaims.includes(roomId),claimedAt:null,claimExpiresAt:null,serverNow:'2026-10-07T00:00:00Z'})),
    selectRoom:async(roomId:string)=>{const result=await remote.claimSelect(roomId);redraw();return result;},refresh:remote.claimRefresh,release:remote.claimRelease,revoke:()=>{remote.claimRevoke();redraw();}};
}}));

const session:Session={id:'room-session',companyName:'ITRI',sessionDate:'2026-10-07',status:'active'};
const participant=(patch:Partial<Participant>={}):Participant=>({id:'person-1',sessionId:session.id,sequence:8,employeeNo:'00125',name:'王小明',gender:'男',slot:'08:30~09:00',groupCode:'C',plannedItems:['腹部超音波','甲狀腺超音波'],checkinNo:'C8',status:'等候中',checkedInAt:'2026-10-07T00:01:00Z',calledAt:null,note:'',updatedAt:'2026-10-07T00:01:00Z',...patch});
const history=(patch:Partial<HistoricalRecord>={}):HistoricalRecord=>({fingerprint:'history-1',nationalId:'A123456789',employeeNo:'00125',name:'王小明',year:2025,date:'2025-09-10',type:'腹部超音波',values:{整體結果:'既往腹部結果',肝臟:'既往肝臟結果'},sourceFile:'local.xlsx',...patch});
const examination=(patch:Partial<Examination>={}):Examination=>({id:'exam-1',participantId:'person-1',roundNo:1,roomId:'診間 1',startedAt:'2026-10-07T00:02:00Z',completedAt:null,durationSeconds:null,selectedItems:['腹部超音波','甲狀腺超音波'],actualItems:[],itemCount:0,status:'in_progress',...patch});
const roomState=(roomId='診間 1',status:StoredRoom['status']='idle'):StoredRoom=>({sessionId:session.id,roomId,status,updatedAt:'2026-10-07T00:01:00Z'});
const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
let root:Root;
let container:HTMLDivElement;
let changed:ReturnType<typeof vi.fn>;

function button(label:string){
  const element=Array.from(container.querySelectorAll('button')).find(value=>value.textContent===label);
  if(!element)throw new Error(`找不到按鈕：${label}`);
  return element;
}
const dialog=()=>container.querySelector<HTMLElement>('[role="dialog"]');
function roomSelector(){
  const element=Array.from(container.querySelectorAll('select')).find(value=>Array.from(value.options).some(option=>option.value==='診間 1'));
  if(!element)throw new Error('找不到診間選擇。');
  return element;
}
function queryInput(){
  const element=container.querySelector<HTMLInputElement>('input[placeholder="請掃描或輸入身分證"],input[placeholder="請輸入工號"]');
  if(!element)throw new Error('找不到受檢者查詢欄位。');
  return element;
}
async function click(element:HTMLElement){await act(async()=>{element.click();});}
async function emitExamination(participantId:string,id='exam-1',eventType='UPDATE'){
  await act(async()=>{for(const handler of realtime.handlers)handler({eventType,new:eventType==='DELETE'?{}:{id,participant_id:participantId},old:eventType==='DELETE'?{id}:{} });});
}
async function flushRealtime(){await act(async()=>{await new Promise(resolve=>setTimeout(resolve,125));});}
function clickHandler(element:HTMLElement){
  const property=Object.keys(element).find(key=>key.startsWith('__reactProps$'));
  if(!property)throw new Error('找不到已註冊的操作。');
  return(element as unknown as Record<string,{onClick:()=>void}>)[property].onClick;
}
async function input(element:HTMLInputElement,value:string){
  const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  await act(async()=>{setValue.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));});
}
async function render(participants:Participant[]=[participant()],current:Session|null=session){
  remote.queueParticipants=participants;
  await act(async()=>{root.render(<UltrasoundRoom current={current} participants={participants} onChanged={changed}/>);});
}
async function switchRoom(roomId:string){
  const selector=roomSelector();
  await act(async()=>{selector.value=roomId;selector.dispatchEvent(new Event('change',{bubbles:true}));});
}
async function loadPerson(){
  await render();
  await input(queryInput(),'A123456789');
  expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
  await click(button('腹部超音波'));
  expect(container.querySelector('.room-history')?.textContent).toContain('既往腹部結果');
}
async function selectSimplePerson(id='person-1'){
  await click(button('今日名單'));
  const selector=container.querySelector<HTMLSelectElement>('[aria-label="今日受檢者"]')!;
  await act(async()=>{selector.value=id;selector.dispatchEvent(new Event('change',{bubbles:true}));});
}
function expectPatientAndHistory(){
  expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
  expect(container.querySelector('.room-patient-details')?.textContent).toContain('00125');
  expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.room-history')?.textContent).toContain('2025-09-10');
  expect(container.querySelector('.room-history')?.textContent).toContain('既往腹部結果');
}
function updateRoom(roomId:string,status:StoredRoom['status']){
  remote.rooms=remote.rooms.map(value=>value.roomId===roomId?{...value,status}:value);
}

describe('超音波診間暫時離開',()=>{
  beforeEach(()=>{
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
    realtime.handlers=[];
    localStorage.clear();
    vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
    remote.rooms=[1,2,3,4].map(value=>roomState(`診間 ${value}`));
    remote.loading=false;remote.error='';remote.roomCount=undefined;
    remote.claimSession=null;remote.claimRoom=null;remote.claimOwned=true;remote.claimConfirmed=true;remote.claimLoading=false;remote.claimBusy=false;remote.claimError='';remote.claimWarning='';remote.otherClaims=[];
    for(const mock of [remote.claimSelect,remote.claimRefresh,remote.claimRelease,remote.claimRevoke,remote.claimInputs])mock.mockReset();
    remote.claimSelect.mockImplementation(async(roomId:string)=>{if(remote.otherClaims.includes(roomId)){remote.claimError=`${roomId}目前正在其他設備使用中。`;return false;}remote.claimRoom=roomId;remote.claimOwned=true;remote.claimConfirmed=true;return true;});
    remote.claimRefresh.mockResolvedValue(undefined);remote.claimRelease.mockResolvedValue(true);
    remote.claimRevoke.mockImplementation(()=>{remote.claimRoom=null;remote.claimOwned=false;remote.claimConfirmed=false;remote.claimError='本機已失去此診間的使用權，請重新選擇診間。';});
    for(const mock of [remote.refresh,remote.acceptRoom,remote.setAway,remote.roomExamination,remote.examinations,remote.examination,remote.restoreDraft,remote.saveDraft,remote.start,remote.complete,remote.clock,remote.historyById,remote.historyByEmployee,remote.stats])mock.mockReset();
    remote.refresh.mockResolvedValue(undefined);
    remote.acceptRoom.mockImplementation((room:StoredRoom)=>{remote.rooms=remote.rooms.map(value=>value.sessionId===room.sessionId&&value.roomId===room.roomId?room:value);});
    remote.setAway.mockImplementation(async(_sessionId:string,roomId:string,away:boolean)=>{
      updateRoom(roomId,away?'away':'idle');
      return remote.rooms.find(value=>value.roomId===roomId)!;
    });
    remote.roomExamination.mockResolvedValue(null);
    remote.examinations.mockResolvedValue([]);
    remote.examination.mockResolvedValue(null);
    remote.restoreDraft.mockResolvedValue(null);
    remote.saveDraft.mockResolvedValue(undefined);
    remote.start.mockResolvedValue(examination({selectedItems:['腹部超音波']}));
    remote.complete.mockResolvedValue(examination({status:'completed',completedAt:'2026-10-07T00:03:05Z',durationSeconds:65,actualItems:['腹部超音波'],itemCount:1}));
    remote.clock.mockResolvedValue({iso:'2026-10-07T00:02:00Z',offsetMs:0});
    remote.historyById.mockResolvedValue([history()]);
    remote.historyByEmployee.mockResolvedValue([history()]);
    remote.stats.mockResolvedValue({recordCount:1,fileCount:1,years:[2025],lastImportAt:'2026-10-07T00:00:00Z',pending:0});
    changed=vi.fn(async()=>{});
    container=document.createElement('div');document.body.append(container);root=createRoot(container);
  });
  afterEach(async()=>{
    await act(async()=>{root.unmount();});
    container.remove();
    vi.restoreAllMocks();vi.unstubAllGlobals();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=false;
  });

  it('歷年資料管理在多選 Excel 前提示格式，下載只產生空白範本',async()=>{
    vi.mocked(downloadImportTemplate).mockReset().mockResolvedValue(undefined);
    await render();
    await click(button('歷年資料'));
    const template=button('下載空白 Excel 範本');
    const input=container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe('.xlsx,.xls');
    expect(template.compareDocumentPosition(input)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const help=template.parentElement!;
    expect(help.textContent).toContain('姓名、工號、身分證號碼、開單日');
    expect(help.textContent).toContain('工號及身分證號碼欄位皆須存在，每筆至少填寫其中一個');
    expect(help.textContent).toContain('檔案至少需有一個可辨識的超音波結果欄位');
    const details=help.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('婦產科超音波評語');
    expect(details.textContent).toContain('HBsAg、Anti-HBs、Anti-HCV為腹部資料的選填補充欄位，不能單獨作為超音波結果');
    const statsReads=remote.stats.mock.calls.length;
    await click(template);
    expect(downloadImportTemplate).toHaveBeenCalledExactlyOnceWith('history');
    expect(parseHistoryFile).not.toHaveBeenCalled();
    expect(importHistory).not.toHaveBeenCalled();
    expect(remote.stats).toHaveBeenCalledTimes(statsReads);
    expect(changed).not.toHaveBeenCalled();
    expect(input.disabled).toBe(false);
    expect(container.textContent).toContain('身分證與歷年結果不會上傳 Supabase');
  });

  it('歷年拖放多份以原順序處理，忙碌時擋住原生選檔，移場不處理舊事件',async()=>{
    await render();await click(button('歷年資料'));
    const input=container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const first=new File(['workbook'],'first.XLS');
    const second=new File(['workbook'],'second.xlsx');
    const parsed={sheetName:'合成',headers:[],missing:[],records:[],sourceRows:0,failed:0,rowErrors:[]};
    let finish!:(value:typeof parsed)=>void;
    vi.mocked(parseHistoryFile).mockReset().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue(parsed);
    vi.mocked(importHistory).mockReset().mockResolvedValue({inserted:0,skipped:0,pending:0,failed:0});
    const drop=(target:HTMLInputElement,files:File[])=>{
      const event=new Event('drop',{bubbles:true,cancelable:true});
      Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files}});
      target.parentElement!.dispatchEvent(event);
    };
    await act(async()=>{
      drop(input,[first,second]);
      Object.defineProperty(input,'files',{value:[second],configurable:true});
      input.dispatchEvent(new Event('change',{bubbles:true}));
    });
    expect(parseHistoryFile).toHaveBeenCalledExactlyOnceWith(first,expect.any(Function));
    expect(input.disabled).toBe(true);
    await act(async()=>{finish(parsed);});
    expect(vi.mocked(parseHistoryFile).mock.calls.map(([current])=>current)).toEqual([first,second]);
    expect(importHistory).toHaveBeenCalledTimes(2);
    expect(input.disabled).toBe(false);

    vi.mocked(parseHistoryFile).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await act(async()=>{drop(input,[first,second]);});
    await render([],{...session,id:'new-history-session'});
    await act(async()=>{finish(parsed);});
    expect(importHistory).toHaveBeenCalledTimes(2);
    expect(vi.mocked(parseHistoryFile).mock.calls.map(([current])=>current)).toEqual([first,second,first]);
    expect(container.textContent).not.toContain('first.XLS');
  });

  it('第一批已提交時切場與重開，等資料庫完成才可用 UI 清除及匯入新公司',async()=>{
    const store=await vi.importActual<typeof import('../features/history/db')>('../features/history/db');
    await store.clearHistory();
    const rows=Array.from({length:601},(_,index)=>history({employeeNo:String(index).padStart(5,'0'),name:'合成甲',nationalId:''}));
    const parsed={sheetName:'合成',headers:[],missing:[],records:rows,sourceRows:rows.length,failed:0,rowErrors:[]};
    const next=history({employeeNo:'00000',name:'合成乙',nationalId:'',date:'2026-01-01',sourceFile:'next.xlsx'});
    vi.mocked(parseHistoryFile).mockReset().mockResolvedValueOnce(parsed).mockResolvedValue({...parsed,records:[next],sourceRows:1});
    vi.mocked(importHistory).mockReset().mockImplementation(store.importHistory);
    vi.mocked(clearHistory).mockReset().mockImplementation(store.clearHistory);
    remote.stats.mockImplementation(store.historyStats);
    vi.spyOn(window,'confirm').mockReturnValue(true);
    const transaction=store.db.transaction.bind(store.db);
    let unblock!:()=>void;
    const barrier=new Promise<void>(resolve=>{unblock=resolve;});
    let held=false;
    const spy=vi.spyOn(store.db,'transaction').mockImplementation((async (...args:Parameters<typeof transaction>)=>{
      const value=await transaction(...args);
      if(!held&&args[0]==='rw'){held=true;await barrier;}
      return value;
    }) as typeof store.db.transaction);
    const select=async(names:string[],drop=false)=>{
      const input=container.querySelector<HTMLInputElement>('input[type=file]')!;
      const files=names.map(name=>new File(['合成'],name));
      const event=new Event(drop?'drop':'change',{bubbles:true,cancelable:true});
      if(drop)Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files}});
      else Object.defineProperty(input,'files',{value:files,configurable:true});
      await act(async()=>{(drop?input.parentElement!:input).dispatchEvent(event);});
    };
    const until=async(test:()=>boolean)=>{
      for(let attempt=0;attempt<150;attempt++){
        if(test())return;
        await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
      }
      expect(test()).toBe(true);
    };
    try{
      await render();await click(button('歷年資料'));
      await select(['a.xlsx','不應開始.xlsx']);
      await until(()=>held);
      expect(await store.db.history.count()).toBe(300);
      expect(await store.db.historyImports.count()).toBe(0);
      await render([],{...session,id:'history-second-session',companyName:'合成乙公司'});
      await click(button('返回超音波診間'));await click(button('歷年資料'));
      expect(container.textContent).toContain('匯入尚未完成');
      expect(button('清除本機歷年資料').disabled).toBe(true);
      await select(['next.xlsx'],true);await select(['next.xlsx']);
      await click(button('清除本機歷年資料'));
      expect(clearHistory).not.toHaveBeenCalled();
      expect(parseHistoryFile).toHaveBeenCalledTimes(1);
      await act(async()=>{unblock();});
      await until(()=>!button('清除本機歷年資料').disabled);
      expect(container.textContent).toContain('601 筆');
      expect(container.textContent).not.toContain('a.xlsx');
      expect((await store.db.historyImports.toArray()).map(row=>row.fileName)).toEqual(['a.xlsx']);
      await click(button('清除本機歷年資料'));
      await until(()=>container.textContent?.includes('本機歷年資料已清除。')??false);
      await select(['next.xlsx'],true);
      await until(()=>container.textContent?.includes('next.xlsx')??false);
      await until(()=>!container.querySelector<HTMLInputElement>('input[type=file]')!.disabled);
      expect((await store.findHistoryByEmployeeNo('00000')).map(row=>row.name)).toEqual(['合成乙']);
      expect(await store.db.pendingHistory.count()).toBe(0);
      expect((await store.db.historyImports.toArray()).map(row=>row.fileName)).toEqual(['next.xlsx']);
    }finally{
      unblock();spy.mockRestore();await store.clearHistory();
    }
  });

  it('localStorage只提供偏好，取得雲端確認前不還原病人或允許診間操作',async()=>{
    localStorage.setItem('itri-ultrasound-room','診間 1');
    remote.claimOwned=false;remote.claimConfirmed=false;remote.claimLoading=true;
    remote.roomExamination.mockResolvedValue(examination({roomId:'診間 3'}));
    await render();
    expect(roomSelector().value).toBe('');
    expect(button('開始檢查').disabled).toBe(true);expect(button('暫時離開').disabled).toBe(true);expect(queryInput().disabled).toBe(true);
    expect(remote.roomExamination).not.toHaveBeenCalled();expect(remote.historyByEmployee).not.toHaveBeenCalled();
    expect(container.querySelector('.room-patient')).toBeNull();
    remote.claimRoom='診間 3';remote.claimOwned=true;remote.claimConfirmed=true;remote.claimLoading=false;
    await render();
    expect(roomSelector().value).toBe('診間 3');
    expect(remote.roomExamination).toHaveBeenCalledWith(session.id,'診間 3');
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
    expect(localStorage.getItem('itri-ultrasound-room')).toBe('診間 3');
  });

  it('App提供claim controller時停用內部claim，其他場次的舊claim不可授權目前場次',async()=>{
    const claimState:RoomClaimState={roomId:'診間 2',isOwned:true,claimConfirmed:true,loading:false,busy:false,error:'',warning:'',allOccupied:false,
      claims:[{sessionId:session.id,roomId:'診間 2',isMine:true,isClaimed:true,claimedAt:'2026-10-07T00:00:00Z',claimExpiresAt:'2026-10-07T00:03:00Z',serverNow:'2026-10-07T00:00:00Z'}],
      selectRoom:vi.fn(async()=>true),refresh:vi.fn(async()=>{}),release:vi.fn(async()=>true),revoke:vi.fn()};
    await act(async()=>{root.render(<UltrasoundRoom current={session} participants={[]} claimState={claimState}/>);});
    expect(remote.claimInputs).toHaveBeenLastCalledWith(null,4,'診間 1');
    expect(roomSelector().value).toBe('診間 2');expect(remote.roomExamination).toHaveBeenCalledWith(session.id,'診間 2');
    remote.roomExamination.mockClear();
    await act(async()=>{root.render(<UltrasoundRoom current={{...session,id:'different-session'}} participants={[]} claimState={claimState}/>);});
    expect(roomSelector().value).toBe('');expect(button('暫時離開').disabled).toBe(true);expect(remote.roomExamination).not.toHaveBeenCalled();
  });

  it.each(['切場','租約失效'] as const)('恢復查詢晚回覆時 %s 不會載入原診間受檢者',async change=>{
    let resolveOld!:(value:Examination|null)=>void;
    remote.roomExamination.mockImplementationOnce(()=>new Promise<Examination|null>(resolve=>{resolveOld=resolve;}));
    await render();
    expect(remote.roomExamination).toHaveBeenCalledExactlyOnceWith(session.id,'診間 1');
    if(change==='切場')await render([],{...session,id:'different-session'});
    else{
      remote.claimOwned=false;remote.claimConfirmed=false;
      await render();
    }
    await act(async()=>{resolveOld(examination());});
    expect(container.querySelector('.room-patient')).toBeNull();
    expect(container.textContent).not.toContain('完成檢查');
    expect(remote.historyByEmployee).not.toHaveBeenCalled();
    expect(remote.complete).not.toHaveBeenCalled();
  });

  it('診間選擇器標示本機與其他設備，其他設備釋放後即可選擇且不顯示設備或帳號識別',async()=>{
    remote.otherClaims=['診間 2','診間 4'];
    await render([]);
    const selector=roomSelector();
    expect(selector.options[0].textContent).toBe('診間 1（本機）');
    expect(selector.options[1].textContent).toBe('診間 2（其他設備使用中）');
    expect(selector.options[1].disabled).toBe(true);expect(selector.options[2].disabled).toBe(false);
    expect(container.textContent).not.toMatch(/device_id|user_id|@itri/);
    remote.otherClaims=[];await render([]);
    expect(roomSelector().options[1].textContent).toBe('診間 2');expect(roomSelector().options[1].disabled).toBe(false);
    await switchRoom('診間 2');
    expect(roomSelector().value).toBe('診間 2');
    expect(roomSelector().options[1].textContent).toBe('診間 2（本機）');
    expect(remote.claimSelect).toHaveBeenCalledWith('診間 2');
    expect(remote.claimRelease).not.toHaveBeenCalled();
  });

  it('切換遭其他設備搶先占用時保留原診間及已載入受檢者',async()=>{
    await loadPerson();
    remote.claimSelect.mockImplementationOnce(async()=>{remote.claimError='診間 2目前正在其他設備使用中。';return false;});
    await switchRoom('診間 2');
    expect(roomSelector().value).toBe('診間 1');expectPatientAndHistory();
    expect(container.textContent).toContain('診間 2目前正在其他設備使用中。');
    expect(button('開始檢查').disabled).toBe(false);
    expect(remote.claimRelease).not.toHaveBeenCalled();
  });

  it('全部診間被其他設備占用時禁止查詢、選人、開始、離開與返回',async()=>{
    remote.claimOwned=false;remote.claimConfirmed=false;remote.otherClaims=['診間 1','診間 2','診間 3','診間 4'];
    await render();
    expect(container.textContent).toContain('目前所有診間都正在其他設備使用中。');
    expect(roomSelector().value).toBe('');expect(Array.from(roomSelector().options).filter(option=>option.value).every(option=>option.disabled)).toBe(true);
    for(const label of ['開始檢查','暫時離開','查詢','身分證','工號','今日排程','展示'])expect(button(label).disabled).toBe(true);
    await input(queryInput(),'A123456789');await click(button('暫時離開'));await click(button('開始檢查'));
    expect(remote.historyById).not.toHaveBeenCalled();expect(remote.roomExamination).not.toHaveBeenCalled();expect(remote.start).not.toHaveBeenCalled();expect(remote.setAway).not.toHaveBeenCalled();
  });

  it('已確認租約遇到單次心跳網路警告時仍保留病人與診間使用權',async()=>{
    await loadPerson();remote.claimWarning='診間連線暫時異常，系統將自動重試。';await render();
    expect(container.textContent).toContain('診間連線暫時異常，系統將自動重試。');
    expect(roomSelector().value).toBe('診間 1');expectPatientAndHistory();
    expect(button('開始檢查').disabled).toBe(false);expect(button('暫時離開').disabled).toBe(false);
  });

  it('租約真的失去時清除檢查確認畫面與病人資料，舊事件不能完成或更改房態',async()=>{
    remote.examination.mockResolvedValue(examination());
    await render();await input(queryInput(),'A123456789');await click(button('完成檢查'));
    const staleComplete=clickHandler(button('確認完成並同步雲端'));const staleAway=clickHandler(button('暫時離開'));
    remote.claimRoom=null;remote.claimOwned=false;remote.claimConfirmed=false;remote.claimError='本機已失去此診間的使用權，請重新選擇診間。';await render();
    expect(container.textContent).toContain('本機已失去此診間的使用權，請重新選擇診間。');
    expect(container.querySelector('.room-patient')).toBeNull();expect(dialog()).toBeNull();expect(queryInput().value).toBe('');
    expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('false');expect(button('開始檢查').disabled).toBe(true);expect(button('暫時離開').disabled).toBe(true);
    await act(async()=>{staleComplete();staleAway();});
    expect(remote.complete).not.toHaveBeenCalled();expect(remote.setAway).not.toHaveBeenCalled();
  });

  it('雲端操作明確回報claim_lost時立即撤銷使用權，不依賴下一次網路同步',async()=>{
    remote.start.mockRejectedValueOnce({message:'room_claim_lost'});remote.claimRefresh.mockRejectedValueOnce(new Error('network failure'));
    await loadPerson();await click(button('開始檢查'));
    expect(remote.claimRevoke).toHaveBeenCalledTimes(1);expect(roomSelector().value).toBe('');
    expect(container.querySelector('.room-patient')).toBeNull();expect(button('暫時離開').disabled).toBe(true);
    expect(container.textContent).toContain('本機已失去此診間的使用權，請重新選擇診間。');
  });

  it('檢查中不能切換診間或透過展示模式釋放正式租約',async()=>{
    remote.examination.mockResolvedValue(examination());
    await render();await input(queryInput(),'A123456789');
    expect(roomSelector().disabled).toBe(true);expect(button('展示').disabled).toBe(true);
    await switchRoom('診間 2');await click(button('展示'));
    expect(roomSelector().value).toBe('診間 1');expect(remote.claimSelect).not.toHaveBeenCalled();expect(remote.claimRelease).not.toHaveBeenCalled();
  });

  it('暫時離開與返回維持同一雲端claim，展示模式也不更改正式claim controller的場次',async()=>{
    await loadPerson();await click(button('暫時離開'));
    expect(roomSelector().options[0].textContent).toBe('診間 1（本機）');expect(remote.claimRelease).not.toHaveBeenCalled();
    await click(button('返回診間'));
    expect(roomSelector().value).toBe('診間 1');expect(remote.claimRelease).not.toHaveBeenCalled();
    await click(button('展示'));
    expect(remote.claimInputs.mock.calls.every(([sessionId])=>sessionId===session.id)).toBe(true);
    expect(remote.claimRelease).not.toHaveBeenCalled();
  });

  it('初次還原workspace只讀一次診間檢查，不因載入完成再做相同query',async()=>{
    await render([]);await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);expect(remote.examinations).not.toHaveBeenCalled();
  });

  it('房內進行中檢查先於participants抵達時，名單到齊後補上同病人的本機歷年資料',async()=>{
    remote.roomExamination.mockResolvedValue(examination());
    await render([]);
    expect(remote.historyByEmployee).not.toHaveBeenCalled();
    await render([participant({status:'檢查中'})]);await flushRealtime();
    expect(remote.historyByEmployee).toHaveBeenCalledTimes(1);expect(remote.historyByEmployee).toHaveBeenCalledWith('00125');
    await click(button('腹部超音波｜最近三次'));
    expect(container.querySelector('.room-history')?.textContent).toContain('既往腹部結果');
    expect(button('完成檢查').disabled).toBe(false);
  });

  it('同ID新participant陣列、其他人狀態及四次heartbeat不重抓目前診間examinations',async()=>{
    await loadPerson();remote.roomExamination.mockClear();remote.examinations.mockClear();
    for(let index=0;index<4;index++){
      remote.rooms=remote.rooms.map(value=>({...value}));
      await render([{...participant()},participant({id:'other-person',name:'其他人',status:index%2?'已完成':'未報到'})]);
    }
    await flushRealtime();
    expect(remote.roomExamination).not.toHaveBeenCalled();expect(remote.examinations).not.toHaveBeenCalled();expectPatientAndHistory();
  });

  it('examination Realtime只讀選定受檢者，同場次其他人和其他場次都不重抓',async()=>{
    await loadPerson();remote.roomExamination.mockClear();remote.examinations.mockClear();
    await emitExamination('foreign-person','foreign-exam');await emitExamination('other-person','other-exam');await flushRealtime();
    expect(remote.roomExamination).not.toHaveBeenCalled();expect(remote.examinations).not.toHaveBeenCalled();
    const waiting=examination({id:'round-2',roundNo:2,status:'waiting',roomId:null,startedAt:null,selectedItems:['腹部超音波']});
    remote.examinations.mockResolvedValue([waiting]);
    await emitExamination('person-1','round-2','INSERT');await emitExamination('person-1','round-2');await emitExamination('person-1','round-2');await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);expect(remote.examinations).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.room-patient-details')?.textContent).toContain('等候追加・第 2 輪');
    expect(remote.start).not.toHaveBeenCalled();
  });

  it('已載入exam的DELETE以PK刷新，其他場次未知PK不觸發讀取',async()=>{
    remote.examination.mockResolvedValue(examination());await render();await input(queryInput(),'A123456789');
    remote.roomExamination.mockClear();remote.examinations.mockClear();
    await emitExamination('','foreign-exam','DELETE');await flushRealtime();
    expect(remote.roomExamination).not.toHaveBeenCalled();
    await emitExamination('','exam-1','DELETE');await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);expect(remote.examinations).toHaveBeenCalledTimes(1);
    expect(button('開始檢查').disabled).toBe(false);
    expect(Array.from(container.querySelectorAll('button')).some(value=>value.textContent==='完成檢查')).toBe(false);
  });

  it('同scope讀取中再有examination變更不開平行query，trailing read仍還原最終完成狀態',async()=>{
    await loadPerson();remote.roomExamination.mockClear();remote.examinations.mockClear();
    let resolve!:(value:Examination|null)=>void;remote.roomExamination.mockImplementationOnce(()=>new Promise<Examination|null>(accept=>{resolve=accept;}));
    await emitExamination('person-1');await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);
    await emitExamination('person-1');await flushRealtime();expect(remote.roomExamination).toHaveBeenCalledTimes(1);
    const completed=examination({status:'completed',completedAt:'2026-10-07T00:03:05Z',actualItems:['腹部超音波'],durationSeconds:65,itemCount:1});remote.examinations.mockResolvedValue([completed]);
    await act(async()=>{resolve(examination());});await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(2);expect(remote.examinations).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('檢查已完成');expect(container.textContent).toContain('00:01:05');
    expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();
  });

  it('開始與完成後manual狀態更新及Realtime各合成一次examination刷新',async()=>{
    await loadPerson();remote.roomExamination.mockClear();remote.examinations.mockClear();
    const running=examination({selectedItems:['腹部超音波']});
    remote.start.mockImplementationOnce(async()=>{remote.roomExamination.mockResolvedValue(running);updateRoom('診間 1','in_progress');for(const handler of realtime.handlers)handler({eventType:'INSERT',new:{id:'exam-1',participant_id:'person-1'},old:{}});return running;});
    await click(button('開始檢查'));await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);expect(remote.examinations).not.toHaveBeenCalled();
    remote.roomExamination.mockClear();remote.examinations.mockClear();
    const completed=examination({status:'completed',selectedItems:['腹部超音波'],actualItems:['腹部超音波'],completedAt:'2026-10-07T00:03:05Z',durationSeconds:65,itemCount:1});
    remote.complete.mockImplementationOnce(async()=>{remote.roomExamination.mockResolvedValue(null);remote.examinations.mockResolvedValue([completed]);updateRoom('診間 1','idle');for(const handler of realtime.handlers)handler({eventType:'UPDATE',new:{id:'exam-1',participant_id:'person-1'},old:{}});return completed;});
    await click(button('完成檢查'));await click(button('確認完成並同步雲端'));await flushRealtime();
    expect(remote.roomExamination).toHaveBeenCalledTimes(1);expect(remote.examinations).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('檢查已完成');expect(changed).toHaveBeenCalledTimes(2);
  });

  it.each([3,8])('設定%s間時選擇器只提供目前有效診間，保留雲端away狀態',async roomCount=>{
    remote.rooms=Array.from({length:8},(_,index)=>roomState(`診間 ${index+1}`,index===roomCount-1?'away':'idle'));
    await render([], {...session,roomCount});
    expect(Array.from(roomSelector().options).map(value=>value.value)).toEqual(Array.from({length:roomCount},(_,index)=>`診間 ${index+1}`));
    await switchRoom(`診間 ${roomCount}`);
    expect(button('返回診間').disabled).toBe(false);
    expect(button('開始檢查').disabled).toBe(true);
    expect(button('查詢').disabled).toBe(true);
  });

  it('已儲存的診間超出本場次設定時直接重設為診間1，重新整理仍只載入有效房號',async()=>{
    localStorage.setItem('itri-ultrasound-room','room_8');
    await render([], {...session,roomCount:2});
    expect(roomSelector().value).toBe('診間 1');
    expect(remote.roomExamination.mock.calls.every(([,roomId])=>roomId==='診間 1')).toBe(true);
    expect(localStorage.getItem('itri-ultrasound-room')).toBe('診間 1');
    await act(async()=>{root.unmount();});root=createRoot(container);
    await render([], {...session,roomCount:2});
    expect(roomSelector().options).toHaveLength(2);
    expect(roomSelector().value).toBe('診間 1');
  });

  it('即時減少診間後重設超範圍選取、清除受檢者及草稿，再增加時不恢復停用診間的舊畫面',async()=>{
    remote.rooms=Array.from({length:8},(_,index)=>roomState(`診間 ${index+1}`));
    const current={...session,roomCount:8};
    await render([participant()],current);await switchRoom('診間 8');
    await input(queryInput(),'A123456789');await click(button('腹部超音波'));
    expectPatientAndHistory();
    remote.roomCount=3;
    await render([participant()],current);
    expect(roomSelector().options).toHaveLength(3);
    expect(roomSelector().value).toBe('診間 1');
    expect(container.querySelector('.room-patient')).toBeNull();
    expect(queryInput().value).toBe('');
    expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('false');
    remote.roomCount=8;await render([participant()],current);await switchRoom('診間 8');
    expect(container.querySelector('.room-patient')).toBeNull();
    expect(queryInput().value).toBe('');
    expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('false');
  });

  it('切換到較少診間的場次會重設目前房號及受檢者，不沿用上一場次資料',async()=>{
    remote.rooms=Array.from({length:8},(_,index)=>roomState(`診間 ${index+1}`));
    await render([participant()], {...session,roomCount:8});await switchRoom('診間 7');
    await input(queryInput(),'A123456789');
    const next:Session={...session,id:'two-room-session',roomCount:2};
    remote.rooms=[roomState('診間 1'),roomState('診間 2')].map(value=>({...value,sessionId:next.id}));
    await render([],next);
    expect(roomSelector().options).toHaveLength(2);
    expect(roomSelector().value).toBe('診間 1');
    expect(container.querySelector('.room-patient')).toBeNull();
    expect(queryInput().value).toBe('');
    expect(remote.roomExamination).toHaveBeenLastCalledWith(next.id,'診間 1');
  });

  it('空診間的離開按鈕位於開始檢查右側，寫入正式狀態並且返回後恢復查詢',async()=>{
    await render([]);
    const start=button('開始檢查');const away=button('暫時離開');
    expect(start.compareDocumentPosition(away)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.closest('.room-toolbar-primary')).toBe(away.closest('.room-toolbar-primary'));
    expect(away.disabled).toBe(false);
    await click(away);
    expect(remote.setAway).toHaveBeenCalledWith(session.id,'診間 1',true);
    expect(remote.rooms[0].status).toBe('away');
    expect(button('返回診間').disabled).toBe(false);
    expect(button('開始檢查').disabled).toBe(true);
    expect(button('查詢').disabled).toBe(true);
    expect(queryInput().disabled).toBe(true);
    expect(container.textContent).toContain('暫時離開');
    const badge=Array.from(container.querySelectorAll('[role="status"]')).find(value=>value.textContent==='暫時離開');
    expect(badge?.querySelector('.bg-yellow-400')).not.toBeNull();
    await click(button('返回診間'));
    expect(remote.setAway).toHaveBeenLastCalledWith(session.id,'診間 1',false);
    expect(remote.rooms[0].status).toBe('idle');
    expect(button('暫時離開').disabled).toBe(false);
    expect(button('查詢').disabled).toBe(false);
    expect(queryInput().disabled).toBe(false);
  });

  it.each(['permission_denied','not_authorized'] as const)('開始檢查被拒絕時將%s轉為現場可理解的權限訊息',async reason=>{
    remote.start.mockRejectedValueOnce({code:'42501',message:reason});
    await loadPerson();await click(button('開始檢查'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('此帳號沒有使用超音波診間的權限。');
    expect(container.textContent).not.toContain(reason);
    expect(container.textContent).not.toContain('無法連線至雲端');
    expectPatientAndHistory();
  });

  it('完成檢查被拒絕時顯示權限訊息並保留檢查確認視窗',async()=>{
    remote.examination.mockResolvedValue(examination());
    remote.complete.mockRejectedValueOnce({code:'42501',message:'permission_denied'});
    await render();await input(queryInput(),'A123456789');await click(button('完成檢查'));await click(button('確認完成並同步雲端'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('此帳號沒有使用超音波診間的權限。');
    expect(dialog()).not.toBeNull();
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
  });

  it.each(['idle','away'] as const)('診間%s時離開或返回被拒絕，清楚顯示權限訊息而不更新房態',async status=>{
    remote.rooms[0]=roomState('診間 1',status);
    remote.setAway.mockRejectedValueOnce({code:'42501',message:'not_authorized'});
    await render([]);await click(button(status==='away'?'返回診間':'暫時離開'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('此帳號沒有使用超音波診間的權限。');
    expect(remote.rooms[0].status).toBe(status);
    expect(remote.acceptRoom).not.toHaveBeenCalled();
  });

  it('重新載入診間資料被拒絕時呈現權限錯誤而不是網路同步失敗',async()=>{
    remote.roomExamination.mockRejectedValue({code:'42501',message:'permission_denied'});
    await render([]);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('此帳號沒有使用超音波診間的權限。');
    expect(container.textContent).not.toContain('permission_denied');
    expect(container.textContent).not.toContain('無法連線至雲端');
  });

  it('沒有選擇場次時顯示共用選場提示並禁止雲端診間操作',async()=>{
    await render([],null);
    expect(container.textContent).toContain('請先選擇場次。');
    expect(button('開始檢查').disabled).toBe(true);
    expect(button('暫時離開').disabled).toBe(true);
    expect(remote.roomExamination).not.toHaveBeenCalled();
  });

  it('已載入受檢者的歷年資料與選取項目保留，返回後從同一受檢者開始檢查',async()=>{
    await loadPerson();
    expect(button('開始檢查').disabled).toBe(false);
    await click(button('暫時離開'));
    expectPatientAndHistory();
    expect(button('開始檢查').disabled).toBe(true);
    expect(button('換下一位').disabled).toBe(true);
    await click(button('開始檢查'));await click(button('換下一位'));
    expect(remote.start).not.toHaveBeenCalled();expectPatientAndHistory();
    await click(button('返回診間'));
    expectPatientAndHistory();
    expect(button('開始檢查').disabled).toBe(false);
    await click(button('開始檢查'));
    expect(remote.start).toHaveBeenCalledWith('person-1','診間 1',['腹部超音波']);
    expect(container.querySelector('.room-patient-details')?.textContent).toContain('檢查中');
  });

  it.each(['工號','今日排程'])('既有%s選取受檢者流程仍可使用，離開與返回保留其歷年資料',async mode=>{
    await render();await click(button(mode));
    if(mode==='工號'){
      await input(queryInput(),'00125');await click(button('查詢'));
    }else{
      const selector=Array.from(container.querySelectorAll('select')).find(value=>Array.from(value.options).some(option=>option.value==='person-1'))!;
      await act(async()=>{selector.value='person-1';selector.dispatchEvent(new Event('change',{bubbles:true}));});
    }
    expect(remote.historyByEmployee).toHaveBeenCalledWith('00125');
    await click(button('腹部超音波'));expectPatientAndHistory();
    await click(button('暫時離開'));expectPatientAndHistory();
    await click(button('返回診間'));expectPatientAndHistory();
    expect(button('開始檢查').disabled).toBe(false);
  });

  it('只有歷年查詢結果而沒有今日受檢者時，離開與返回保留身分證及本機查詢結果',async()=>{
    await render([]);await input(queryInput(),'A123456789');
    expect(container.textContent).toContain('王小明（00125）今日排程查無此人。');
    const lookups=remote.historyById.mock.calls.length;
    await click(button('暫時離開'));
    expect(queryInput().value).toBe('A123456789');
    expect(container.textContent).toContain('王小明（00125）今日排程查無此人。');
    await click(button('查詢'));
    expect(remote.historyById).toHaveBeenCalledTimes(lookups);
    await click(button('返回診間'));
    expect(queryInput().value).toBe('A123456789');
    expect(container.textContent).toContain('王小明（00125）今日排程查無此人。');
  });

  it('重新掛載從雲端讀到 away 時直接顯示返回診間且禁止新受檢者查詢',async()=>{
    remote.rooms[0]=roomState('診間 1','away');
    await render();
    expect(button('返回診間').disabled).toBe(false);
    expect(button('開始檢查').disabled).toBe(true);
    expect(button('查詢').disabled).toBe(true);
    await act(async()=>{root.unmount();});root=createRoot(container);
    await render();
    expect(button('返回診間').disabled).toBe(false);
    expect(button('開始檢查').disabled).toBe(true);
    expect(remote.setAway).not.toHaveBeenCalled();
  });

  it('另一台裝置的即時離開與返回不清空已載入受檢者、歷年資料或選取項目',async()=>{
    await loadPerson();
    updateRoom('診間 1','away');await render();
    expect(button('開始檢查').disabled).toBe(true);expect(button('返回診間').disabled).toBe(false);expectPatientAndHistory();
    updateRoom('診間 1','idle');await render();
    expect(button('開始檢查').disabled).toBe(false);expect(button('暫時離開').disabled).toBe(false);expectPatientAndHistory();
    expect(remote.setAway).not.toHaveBeenCalled();
  });

  it('雲端狀態尚未確認或同步失敗時禁止開始，保留已載入資料直到恢復同步',async()=>{
    await loadPerson();
    remote.loading=true;await render();
    expect(button('開始檢查').disabled).toBe(true);expectPatientAndHistory();
    remote.loading=false;remote.error='診間狀態同步中斷';await render();
    expect(button('開始檢查').disabled).toBe(true);expectPatientAndHistory();
    remote.error='';await render();
    expect(button('開始檢查').disabled).toBe(false);expectPatientAndHistory();
  });

  it('離開請求處理中連點只送出一次，雲端失敗後保留原受檢者並可重試',async()=>{
    let rejectAway!:(error:Error)=>void;
    remote.setAway.mockImplementationOnce(()=>new Promise<StoredRoom>((_resolve,reject)=>{rejectAway=reject;}));
    await loadPerson();
    const away=button('暫時離開');
    await act(async()=>{away.click();away.click();});
    expect(remote.setAway).toHaveBeenCalledTimes(1);expectPatientAndHistory();
    await act(async()=>{rejectAway(new Error('雲端中斷'));});
    expectPatientAndHistory();expect(button('暫時離開').disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await click(button('暫時離開'));
    expect(remote.setAway).toHaveBeenCalledTimes(2);expect(button('返回診間').disabled).toBe(false);expectPatientAndHistory();
  });

  it('雲端離開成功但即時訂閱尚未回覆時，使用已保存的 away 回傳值禁用開始',async()=>{
    remote.setAway.mockResolvedValueOnce({...roomState('診間 1','away'),updatedAt:'2026-10-07T00:02:00Z'});
    await loadPerson();await click(button('暫時離開'));
    expect(remote.acceptRoom).toHaveBeenCalledWith(expect.objectContaining({roomId:'診間 1',status:'away'}));
    expect(button('返回診間').disabled).toBe(false);expect(button('開始檢查').disabled).toBe(true);expectPatientAndHistory();
  });

  it('今日排程新增其他人不清空目前受檢者與尚未開始的檢查項目',async()=>{
    await loadPerson();
    await render([participant(),participant({id:'person-2',name:'李小華',employeeNo:'00126'})]);
    expectPatientAndHistory();expect(button('開始檢查').disabled).toBe(false);
  });

  it('切換診間時各診間的 away 與受檢者畫面互相隔離，返回原診間恢復原畫面',async()=>{
    await loadPerson();await click(button('暫時離開'));
    await switchRoom('診間 2');
    expect(roomSelector().value).toBe('診間 2');
    expect(container.querySelector('.room-patient')).toBeNull();
    expect(button('暫時離開').disabled).toBe(false);expect(button('查詢').disabled).toBe(false);
    await switchRoom('診間 1');
    expect(roomSelector().value).toBe('診間 1');
    expect(button('返回診間').disabled).toBe(false);expect(button('開始檢查').disabled).toBe(true);expectPatientAndHistory();
    await click(button('返回診間'));
    expect(button('開始檢查').disabled).toBe(false);expectPatientAndHistory();
  });

  it.each(['resolve','reject'] as const)('切換診間後忽略舊診間檢查查詢的延遲 %s',async outcome=>{
    let resolveOld!:(value:Examination|null)=>void;let rejectOld!:(error:Error)=>void;
    remote.roomExamination.mockImplementationOnce(()=>new Promise<Examination|null>((resolve,reject)=>{resolveOld=resolve;rejectOld=reject;}));
    await render();await switchRoom('診間 2');
    await act(async()=>{if(outcome==='resolve')resolveOld(examination());else rejectOld(new Error('舊診間查詢失敗'));});
    expect(roomSelector().value).toBe('診間 2');expect(container.querySelector('.room-patient')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button('開始檢查').disabled).toBe(true);expect(button('暫時離開').disabled).toBe(false);
  });

  it('切換診間後忽略舊身分證歷年查詢的延遲回覆，避免選入其他診間受檢者',async()=>{
    let resolveOld!:(value:HistoricalRecord[])=>void;
    remote.historyById.mockImplementationOnce(()=>new Promise<HistoricalRecord[]>(resolve=>{resolveOld=resolve;}));
    await render();await input(queryInput(),'A123456789');await switchRoom('診間 2');
    await act(async()=>{resolveOld([history()]);});
    expect(roomSelector().value).toBe('診間 2');expect(container.querySelector('.room-patient')).toBeNull();
    expect(queryInput().value).toBe('');expect(remote.examination).not.toHaveBeenCalled();
  });

  it('身分證慢查詢尚未完成時改成未滿十碼，舊成功回覆不得載入已取消查詢的受檢者',async()=>{
    let resolveOld!:(value:HistoricalRecord[])=>void;
    remote.historyById.mockImplementationOnce(()=>new Promise<HistoricalRecord[]>(resolve=>{resolveOld=resolve;}));
    await render();await input(queryInput(),'A123456789');await input(queryInput(),'A123');
    expect(remote.historyById).toHaveBeenCalledTimes(1);
    await act(async()=>{resolveOld([history()]);});
    expect(queryInput().value).toBe('A123');expect(container.querySelector('.room-patient')).toBeNull();
    expect(container.textContent).not.toContain('王小明（00125）今日排程查無此人。');
    expect(remote.examination).not.toHaveBeenCalled();expect(button('開始檢查').disabled).toBe(true);
  });

  it('今日排程改選新受檢者後，舊歷年查詢的延遲失敗不得覆蓋成功選取的畫面或顯示錯誤',async()=>{
    let rejectOld!:(error:Error)=>void;
    remote.historyByEmployee.mockImplementation((employeeNo:string)=>employeeNo==='00125'?new Promise<HistoricalRecord[]>((_resolve,reject)=>{rejectOld=reject;}):Promise.resolve([history({fingerprint:'history-2',employeeNo:'00126',name:'李小華',values:{整體結果:'李小華歷年結果'}})]));
    await render([participant(),participant({id:'person-2',employeeNo:'00126',name:'李小華'})]);await click(button('今日排程'));
    const selector=container.querySelector<HTMLSelectElement>('[aria-label="今日受檢者"]')!;
    await act(async()=>{selector.value='person-1';selector.dispatchEvent(new Event('change',{bubbles:true}));});
    await act(async()=>{selector.value='person-2';selector.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('李小華');await click(button('腹部超音波'));
    await act(async()=>{rejectOld(new Error('舊受檢者歷年查詢失敗'));});
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('李小華');
    expect(container.querySelector('.room-history')?.textContent).toContain('李小華歷年結果');
    expect(container.querySelector('[role="alert"]')).toBeNull();expect(container.textContent).not.toContain('本機查詢失敗');
    expect(remote.examination.mock.calls).toEqual([['person-2']]);expect(button('開始檢查').disabled).toBe(false);
  });

  it('檢查中遇到即時 away 保留確認視窗及實際項目選擇，返回後仍可完成並回傳時間',async()=>{
    remote.examination.mockResolvedValue(examination());
    await render();await input(queryInput(),'A123456789');
    expect(button('完成檢查').disabled).toBe(false);await click(button('完成檢查'));
    const checkboxes=dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);await click(checkboxes[1]);
    expect(checkboxes[0].checked).toBe(true);expect(checkboxes[1].checked).toBe(false);
    updateRoom('診間 1','away');await render();
    expect(dialog()).not.toBeNull();expect(button('完成檢查').disabled).toBe(true);expect(button('確認完成並同步雲端').disabled).toBe(true);
    await click(button('確認完成並同步雲端'));expect(remote.complete).not.toHaveBeenCalled();
    updateRoom('診間 1','in_progress');await render();
    expect(dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].checked).toBe(false);
    expect(button('確認完成並同步雲端').disabled).toBe(false);
    await click(button('確認完成並同步雲端'));
    expect(remote.complete).toHaveBeenCalledWith('exam-1','person-1','診間 1',['腹部超音波']);
    expect(dialog()).toBeNull();expect(container.textContent).toContain('檢查已完成');expect(container.textContent).toContain('00:01:05');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('檢查中從本台離開與返回，恢復原輪次和醫師已選項目，沒有另開或完成檢查',async()=>{
    const running=examination();
    remote.examination.mockResolvedValue(running);
    await render();await input(queryInput(),'A123456789');
    remote.roomExamination.mockResolvedValue(running);
    updateRoom('診間 1','in_progress');await render();
    await click(button('暫時離開'));
    expect(button('完成檢查').disabled).toBe(true);expect(button('開始檢查').disabled).toBe(true);
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
    expect(button('甲狀腺超音波').getAttribute('aria-pressed')).toBe('true');
    remote.setAway.mockImplementationOnce(async()=>{updateRoom('診間 1','in_progress');return remote.rooms[0];});
    await click(button('返回診間'));
    expect(button('完成檢查').disabled).toBe(false);expect(button('開始檢查').disabled).toBe(true);
    expect(container.querySelector('.room-patient-details')?.textContent).toContain('檢查中');
    expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();
  });

  it('重新載入已暫時離開且尚有進行中檢查的診間，恢復同一受檢者與檢查輪次',async()=>{
    remote.rooms[0]=roomState('診間 1','away');remote.roomExamination.mockResolvedValue(examination());
    await render([participant({status:'檢查中'})]);
    expect(button('返回診間').disabled).toBe(false);expect(button('開始檢查').disabled).toBe(true);expect(button('完成檢查').disabled).toBe(true);
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
    expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('true');expect(button('甲狀腺超音波').getAttribute('aria-pressed')).toBe('true');
    await click(button('腹部超音波｜最近三次'));
    expect(container.querySelector('.room-history')?.textContent).toContain('既往腹部結果');
    remote.setAway.mockImplementationOnce(async()=>{updateRoom('診間 1','in_progress');return remote.rooms[0];});
    await click(button('返回診間'));
    expect(button('完成檢查').disabled).toBe(false);expect(button('開始檢查').disabled).toBe(true);
    expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();
  });

  it('其他平板開始與完成同一受檢者時更新本輪狀態，保留歷年資料並顯示雲端完成時間',async()=>{
    await loadPerson();
    const running=examination({selectedItems:['腹部超音波']});
    remote.roomExamination.mockResolvedValue(running);remote.examinations.mockResolvedValue([running]);
    updateRoom('診間 1','in_progress');await render([participant({status:'檢查中',updatedAt:'2026-10-07T00:02:00Z'})]);
    await flushRealtime();
    expect(button('開始檢查').disabled).toBe(true);expect(button('完成檢查').disabled).toBe(false);expectPatientAndHistory();
    const completed=examination({selectedItems:['腹部超音波'],status:'completed',completedAt:'2026-10-07T00:03:05Z',durationSeconds:65,actualItems:['腹部超音波'],itemCount:1});
    remote.roomExamination.mockResolvedValue(null);remote.examinations.mockResolvedValue([completed]);
    updateRoom('診間 1','idle');await render([participant({status:'已完成',updatedAt:'2026-10-07T00:03:05Z'})]);
    await flushRealtime();
    expect(container.textContent).toContain('檢查已完成');expect(container.textContent).toContain('00:01:05');expectPatientAndHistory();
    expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();expect(changed).not.toHaveBeenCalled();
  });

  it('選到在其他診間檢查中的受檢者時禁止本診間操作，仍可切換至正確診間',async()=>{
    const running=examination({roomId:'診間 3'});remote.examination.mockResolvedValue(running);
    remote.roomExamination.mockImplementation(async(_sessionId:string,roomId:string)=>roomId==='診間 3'?running:null);
    updateRoom('診間 3','in_progress');
    await render();await input(queryInput(),'A123456789');
    expect(roomSelector().value).toBe('診間 1');expect(roomSelector().disabled).toBe(false);
    expect(button('開始檢查').disabled).toBe(true);expect(button('完成檢查').disabled).toBe(true);
    expect(container.textContent).toContain('此受檢者正在診間 3檢查中。');
    await switchRoom('診間 3');
    expect(container.querySelector('.room-patient-name')?.textContent).toBe('王小明');
    expect(button('完成檢查').disabled).toBe(false);expect(roomSelector().value).toBe('診間 3');
    expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();
  });

  it('切換場次時重設診間畫面，不能沿用上一場次的暫時離開覆蓋',async()=>{
    await loadPerson();await click(button('暫時離開'));
    const next:Session={...session,id:'next-session'};
    remote.rooms=[1,2,3,4].map(value=>({...roomState(`診間 ${value}`),sessionId:next.id}));
    await render([participant({id:'next-person',sessionId:next.id,name:'新場次人員'})],next);
    expect(container.querySelector('.room-patient')).toBeNull();expect(button('暫時離開').disabled).toBe(false);
    expect(button('查詢').disabled).toBe(false);expect(queryInput().value).toBe('');
  });

  it('簡易診間使用今日名單與純數字號碼，不顯示時段，仍以原本機工號索引讀歷年資料',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const first=participant({groupCode:null,slot:null,queueNumber:1,checkinNo:'1'});
    await render([participant({id:'ten',name:'十號',groupCode:null,slot:null,queueNumber:10,checkinNo:'10'}),participant({id:'two',name:'二號',groupCode:null,slot:null,checkinNo:'2'}),first],simple);
    expect(container.querySelector('.room-search-modes')?.textContent).toBe('身分證工號今日名單');
    await click(button('今日名單'));
    const selector=container.querySelector<HTMLSelectElement>('[aria-label="今日受檢者"]')!;
    expect(Array.from(selector.options).slice(1).map(option=>option.textContent?.split(' ')[0])).toEqual(['1','2','10']);
    await act(async()=>{selector.value='person-1';selector.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(container.querySelector('.room-patient-number')?.textContent).toBe('1');
    expect(container.querySelector('.room-patient-details')?.textContent).not.toContain('時段');expect(container.querySelector('.room-patient-details')?.textContent).toContain('00125');
    expect(remote.historyByEmployee).toHaveBeenCalledWith('00125');expect(remote.examination).toHaveBeenCalledWith('person-1');
  });

  it('簡易受檢者方案一般仍可手動選超音波、開始與完成，保留雲端時間及實際項目',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const person=participant({groupCode:null,slot:null,queueNumber:12,checkinNo:'12',plannedItems:['一般']});
    remote.start.mockImplementationOnce(async()=>{
      const running=examination();
      remote.roomExamination.mockResolvedValue(running);
      updateRoom('診間 1','in_progress');
      return running;
    });
    remote.complete.mockImplementationOnce(async()=>{
      const completed=examination({
        status:'completed',completedAt:'2026-10-07T00:03:05Z',durationSeconds:65,
        actualItems:['腹部超音波'],itemCount:1,
      });
      remote.roomExamination.mockResolvedValue(null);
      remote.examinations.mockResolvedValue([completed]);
      updateRoom('診間 1','idle');
      return completed;
    });
    await render([person],simple);await selectSimplePerson();
    expect(button('開始檢查').disabled).toBe(true);
    await click(button('腹部超音波'));await click(button('甲狀腺超音波'));
    expect(button('開始檢查').disabled).toBe(false);await click(button('開始檢查'));
    expect(remote.start).toHaveBeenCalledWith('person-1','診間 1',['腹部超音波','甲狀腺超音波']);
    expect(container.querySelector('.room-patient-number')?.textContent).toBe('12');expect(container.querySelector('.room-patient-details')?.textContent).not.toContain('時段');
    await click(button('完成檢查'));const choices=dialog()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');await click(choices[1]);
    await click(button('確認完成並同步雲端'));
    expect(remote.complete).toHaveBeenCalledWith('exam-1','person-1','診間 1',['腹部超音波']);
    expect(container.textContent).toContain('檢查已完成');expect(container.textContent).toContain('00:01:05');expect(container.textContent).toContain('1 件');
    expect(changed).toHaveBeenCalledTimes(2);expect(remote.start).toHaveBeenCalledTimes(1);expect(remote.complete).toHaveBeenCalledTimes(1);
  });

  it('簡易追加第二輪沿用waiting examination、選擇項目與開始完成RPC，不另造檢查流程',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const person=participant({groupCode:null,slot:null,queueNumber:12,checkinNo:'12',plannedItems:['一般']});
    const waiting=examination({id:'exam-2',roundNo:2,status:'waiting',roomId:null,startedAt:null,selectedItems:['甲狀腺超音波']});
    const running={...waiting,status:'in_progress' as const,roomId:'診間 1',startedAt:'2026-10-07T00:04:00Z'};
    remote.examination.mockResolvedValue(waiting);remote.start.mockResolvedValue(running);
    remote.complete.mockResolvedValue({...running,status:'completed',completedAt:'2026-10-07T00:04:45Z',durationSeconds:45,actualItems:['甲狀腺超音波'],itemCount:1});
    await render([person],simple);await selectSimplePerson();
    expect(container.querySelector('.room-patient')?.textContent).toContain('追加檢查');expect(container.querySelector('.room-patient-details')?.textContent).toContain('第 2 輪');
    expect(button('甲狀腺超音波').getAttribute('aria-pressed')).toBe('true');await click(button('開始檢查'));
    expect(remote.start).toHaveBeenCalledWith('person-1','診間 1',['甲狀腺超音波']);await click(button('完成檢查'));await click(button('確認完成並同步雲端'));
    expect(remote.complete).toHaveBeenCalledWith('exam-2','person-1','診間 1',['甲狀腺超音波']);expect(container.textContent).toContain('00:00:45');expect(container.textContent).toContain('檢查已完成');
  });

  it('簡易診間仍要求報到與實際項目，不因數字queue存在而跳過checkedIn guard',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const person=participant({groupCode:null,slot:null,queueNumber:12,checkinNo:'12',checkedInAt:null,status:'未報到',plannedItems:['一般']});
    await render([person],simple);await selectSimplePerson();await click(button('腹部超音波'));await click(button('開始檢查'));
    expect(container.textContent).toContain('此受檢者尚未報到');expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();
  });

  it('簡易模式尚未確認或失去設備租約時仍禁止載入、開始及完成，保留原claim guard',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const person=participant({groupCode:null,slot:null,queueNumber:12,checkinNo:'12',plannedItems:['一般']});
    remote.claimOwned=false;remote.claimConfirmed=false;remote.claimLoading=true;
    await render([person],simple);expect(button('今日名單').disabled).toBe(true);expect(button('開始檢查').disabled).toBe(true);
    expect(remote.roomExamination).not.toHaveBeenCalled();expect(remote.historyByEmployee).not.toHaveBeenCalled();
    remote.claimOwned=true;remote.claimConfirmed=true;remote.claimLoading=false;remote.examination.mockResolvedValue(examination());
    await render([person],simple);await selectSimplePerson();await click(button('完成檢查'));
    const staleFinish=clickHandler(button('確認完成並同步雲端'));const staleAway=clickHandler(button('暫時離開'));
    remote.claimOwned=false;remote.claimConfirmed=false;remote.claimRoom=null;await render([person],simple);
    expect(dialog()).toBeNull();expect(container.querySelector('.room-patient')).toBeNull();expect(button('開始檢查').disabled).toBe(true);
    await act(async()=>{staleFinish();staleAway();});expect(remote.start).not.toHaveBeenCalled();expect(remote.complete).not.toHaveBeenCalled();expect(remote.setAway).not.toHaveBeenCalled();
  });

  it('簡易診間暫時離開仍保留數字號碼與項目，返回後才能開始檢查',async()=>{
    const simple={...session,workflowMode:'simple' as const};
    const person=participant({groupCode:null,slot:null,queueNumber:12,checkinNo:'12',plannedItems:['一般']});
    await render([person],simple);await selectSimplePerson();await click(button('腹部超音波'));await click(button('暫時離開'));
    expect(container.querySelector('.room-patient-number')?.textContent).toBe('12');expect(button('腹部超音波').getAttribute('aria-pressed')).toBe('true');expect(button('開始檢查').disabled).toBe(true);
    await click(button('開始檢查'));expect(remote.start).not.toHaveBeenCalled();await click(button('返回診間'));expect(button('開始檢查').disabled).toBe(false);
    expect(remote.setAway.mock.calls).toEqual([[session.id,'診間 1',true],[session.id,'診間 1',false]]);
  });
});
