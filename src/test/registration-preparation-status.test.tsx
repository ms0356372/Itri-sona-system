import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RegistrationPreparationStatus} from '../features/roster/RegistrationPreparationStatus';
import * as database from '../features/roster/db';
import {preparedScheduleSignature} from '../features/roster/uploadStatus';
import type {MasterPerson,PreparedPerson} from '../features/roster/types';
import type {Session} from '../types';

const session:Session={id:'prep-a',companyName:'測試公司 A',sessionDate:'2026-10-08',status:'active',workflowMode:'standard'};
const next={...session,id:'prep-b',sessionDate:'2026-10-09'};
const person:MasterPerson={
  companyName:session.companyName,companyKey:'測試公司 A',employeeNo:'00125',name:'虛構測試人員',nationalId:'A123456789',
  gender:'女',originalActivity:'一般健檢',item:'一般',extension:'',updatedAt:'2026-10-08T00:00:00Z',
};
const prepared:PreparedPerson={
  localId:'prepared-a',employeeNo:person.employeeNo,name:person.name,nationalId:person.nationalId,gender:person.gender,
  scheduleDate:session.sessionDate,sequence:1,slot:'07:30~08:00',item:'一般',extension:'',originalActivity:'一般健檢',
  dailyActivity:'一般健檢',issues:[],confirmed:true,
};
const uploaded=(sessionId=session.id,rows=[prepared])=>({
  sessionId,lastUploadedAt:'2026-10-08T00:30:00Z',lastUploadedCount:rows.length,uploadedPreparedSignature:preparedScheduleSignature(rows),
});
const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
let container:HTMLDivElement;
let root:Root;

const render=async(current:Session=session)=>act(async()=>{root.render(<RegistrationPreparationStatus session={current}/>);});
const text=()=>container.textContent??'';
async function settleUntil(condition:()=>boolean){
  for(let attempt=0;attempt<100;attempt++){
    if(condition())return;
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  }
}
async function until(expected:string){
  await settleUntil(()=>text().includes(expected));
  expect(text()).toContain(expected);
}

describe('報到首頁本機資料準備',()=>{
  beforeEach(async()=>{
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
    await database.rosterDb.open();
    for(const table of [database.rosterDb.masterPeople,database.rosterDb.companySettings,database.rosterDb.preparedPeople,database.rosterDb.preparedUploads])await table.clear();
    container=document.createElement('div');document.body.append(container);root=createRoot(container);
  });

  afterEach(async()=>{
    await act(async()=>root.unmount());
    container.remove();vi.restoreAllMocks();actEnvironment.IS_REACT_ACT_ENVIRONMENT=false;
  });

  it('區分讀取中與已確認空資料，顯示本機範圍且不改本機資料或原焦點',async()=>{
    const lock=vi.spyOn(database,'setCompanyMasterLocked');
    const write=vi.spyOn(database,'savePreparedUpload');
    const replace=vi.spyOn(database,'replacePreparedSchedule');
    const readMaster=vi.spyOn(database,'getCompanyMaster');
    const input=document.createElement('input');container.before(input);input.focus();
    try{
      await render();
      await until('本機尚無上傳紀錄');
      expect(text()).toContain('本機尚無公司大名單');
      expect(text()).toContain('尚無本機整理排程');
      expect(text()).not.toMatch(/雲端尚未上傳|全部已就緒/);
      for(const operation of [lock,write,replace,readMaster])expect(operation).not.toHaveBeenCalled();
      expect(container.querySelector('button')).toBeNull();
      expect(document.activeElement).toBe(input);
    }finally{input.remove();}
  });

  it('同公司共用正規化大名單，場次 UUID 隔離排程及紀錄，簡易只讀大名單',async()=>{
    await database.replaceCompanyMaster(session.companyName,[person]);
    const otherCompany='其他公司';
    await database.replaceCompanyMaster(otherCompany,[{...person,nationalId:'B123456789'},{...person,employeeNo:'00888',nationalId:'C123456789'}]);
    await database.replacePreparedSchedule(session.id,[prepared]);
    await database.savePreparedUpload(uploaded());
    const readSchedule=vi.spyOn(database,'getPreparedSchedule');
    const readUpload=vi.spyOn(database,'getPreparedUpload');
    await render();
    await until('本機上次成功上傳 1 筆・08:30');
    expect(text()).toContain('本機大名單已保存 1 筆');
    expect(text()).toContain('本場次本機整理後排程已保存 1 筆');
    expect(text()).not.toContain(person.name);
    expect(text()).not.toContain(person.nationalId);

    await render({...next,companyName:'  測試公司　ａ '});
    expect(text()).not.toContain('本機上次成功上傳');
    await until('本機尚無上傳紀錄');
    expect(text()).toContain('本機大名單已保存 1 筆');
    expect(text()).toContain('尚無本機整理排程');
    expect(readSchedule).toHaveBeenLastCalledWith(next.id);
    expect(readUpload).toHaveBeenLastCalledWith(next.id);

    readSchedule.mockClear();readUpload.mockClear();
    await render({...next,companyName:otherCompany,workflowMode:'simple'});
    await until('本機大名單已保存 2 筆');
    expect(text()).not.toMatch(/整理|上傳|未報到/);
    expect(readSchedule).not.toHaveBeenCalled();
    expect(readUpload).not.toHaveBeenCalled();
  });

  it('即時反映本機新增、同筆數內容變更、近期上傳及清除；不將舊紀錄當雲端狀態',async()=>{
    await render();
    await until('本機尚無上傳紀錄');
    await act(async()=>{await database.addPreparedPerson(session.id,prepared,person);});
    await until('本場次本機整理後排程已保存 1 筆');
    expect(text()).toContain('本機大名單已保存 1 筆');
    expect(text()).toContain('本機尚無上傳紀錄');

    const second={...prepared,localId:'second-row',employeeNo:'00126',sequence:2};
    await act(async()=>{
      await database.replacePreparedSchedule(session.id,[prepared,second]);
      await database.savePreparedUpload(uploaded(session.id,[{...second,localId:'other-id'},prepared]));
    });
    await until('本機上次成功上傳 2 筆・08:30');
    await act(async()=>{await database.setPreparedUploadPendingChanges(session.id,true);});
    await until('本機排程內容有變更');
    await act(async()=>{await database.setPreparedUploadPendingChanges(session.id,false);});
    await until('本機上次成功上傳 2 筆・08:30');

    const edited={...prepared,slot:'08:00~08:30'};
    await act(async()=>{await database.replacePreparedSchedule(session.id,[edited,second]);});
    await until('本機排程內容有變更');
    expect(text()).toContain('本場次本機整理後排程已保存 2 筆');
    await act(async()=>{await database.savePreparedUpload({...uploaded(session.id,[edited,second]),lastUploadedAt:'2026-10-08T01:15:00Z'});});
    await until('本機上次成功上傳 2 筆・09:15');
    const restoreDelete=vi.spyOn(database.rosterDb.preparedUploads,'delete').mockRejectedValueOnce(new Error('模擬本機清除失敗'));
    await act(async()=>{await expect(database.clearPreparedSchedule(session.id)).rejects.toThrow('模擬本機清除失敗');});
    restoreDelete.mockRestore();
    expect(text()).toContain('本場次本機整理後排程已保存 2 筆');
    expect(text()).toContain('本機上次成功上傳 2 筆・09:15');
    await act(async()=>{await database.replacePreparedSchedule(session.id,[]);});
    await until('本機排程內容有變更');
    expect(text()).toContain('尚無本機整理排程');

    await act(async()=>{await database.clearPreparedSchedule(session.id);});
    await until('本機尚無上傳紀錄');
    expect(text()).toContain('本機大名單已保存 1 筆');
    await act(async()=>{await database.clearCompanyMaster(session.companyName);});
    await until('本機尚無公司大名單');
  });

  it('過期讀取完成後不覆蓋新的簡易場次',async()=>{
    let finishOld!:(rows:PreparedPerson[])=>void;
    const read=vi.spyOn(database,'getPreparedSchedule').mockReturnValueOnce(new Promise(resolve=>{finishOld=resolve;}));
    await render();
    await settleUntil(()=>read.mock.calls.length===1);
    expect(read).toHaveBeenCalledExactlyOnceWith(session.id);
    expect(text()).toContain('本機資料讀取中');
    expect(text()).not.toContain('尚無');
    await render({...next,workflowMode:'simple'});
    await act(async()=>finishOld([prepared]));
    await until('本機尚無公司大名單');
    expect(text()).not.toMatch(/整理排程|上傳紀錄/);
  });

  it('讀取錯誤與不同場次的上傳紀錄不冒充空資料或已上傳',async()=>{
    vi.spyOn(database,'getPreparedUpload').mockResolvedValueOnce(uploaded(session.id));
    await render(next);
    await until('本機上傳紀錄暫無法確認');
    expect(text()).not.toMatch(/本機上次成功上傳|本機尚無上傳紀錄/);
    vi.spyOn(database,'getPreparedSchedule').mockRejectedValueOnce(new Error(person.nationalId));
    await render({...next,id:'failed-read'});
    await until('本機資料狀態暫無法確認，請至名單管理確認。');
    expect(text()).not.toContain(person.nationalId);
    expect(text()).not.toContain('尚無');
  });
});
