import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RosterManager} from '../features/roster/RosterManager';
import * as database from '../features/roster/db';
import {exportPreparedRoster,readDailyFile,readMasterFile} from '../features/roster/excel';
import {downloadImportTemplate} from '../features/import-help/templates';
import {uploadPreparedSchedule} from '../features/schedule/service';
import {preparedScheduleSignature} from '../features/roster/uploadStatus';
import type {DailySchedulePerson,MasterPerson,PreparedPerson} from '../features/roster/types';
import type {ImportResult,Session} from '../types';

vi.mock('../features/roster/excel',async importOriginal=>({...await importOriginal<typeof import('../features/roster/excel')>(),readMasterFile:vi.fn(),readDailyFile:vi.fn(),exportPreparedRoster:vi.fn()}));
vi.mock('../features/import-help/templates',async importOriginal=>({...await importOriginal<typeof import('../features/import-help/templates')>(),downloadImportTemplate:vi.fn()}));
vi.mock('../features/schedule/service',()=>({uploadPreparedSchedule:vi.fn()}));

const session:Session={id:'roster-actions-session',companyName:'ITRI',sessionDate:'2026-10-08',status:'active',workflowMode:'standard'};
const person:MasterPerson={companyName:'ITRI',companyKey:'ITRI',employeeNo:'00125',name:'王小明',nationalId:'A123456789',gender:'男',originalActivity:'一般健檢',item:'一般',extension:'1234',updatedAt:'2026-10-01T00:00:00Z'};
const prepared:PreparedPerson={localId:'prepared-actions-person',sequence:1,employeeNo:person.employeeNo,name:person.name,gender:person.gender,scheduleDate:session.sessionDate,slot:'07:30~08:00',item:person.item,extension:person.extension,nationalId:person.nationalId,originalActivity:person.originalActivity,dailyActivity:person.originalActivity,issues:[],confirmed:true};
const daily:DailySchedulePerson={sourceRow:2,employeeNo:person.employeeNo,name:person.name,scheduleDate:session.sessionDate,slot:prepared.slot,activity:person.originalActivity,extension:person.extension};
const download=vi.mocked(exportPreparedRoster);
const upload=vi.mocked(uploadPreparedSchedule);
const dailyReader=vi.mocked(readDailyFile);
const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
let container:HTMLDivElement;
let root:Root;
let notices:ReturnType<typeof vi.fn>;
let onUploaded:ReturnType<typeof vi.fn>;

async function until(condition:()=>boolean){
  for(let attempt=0;attempt<100;attempt++){
    if(condition())return;
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  }
  throw new Error('畫面未在預期時間更新。');
}
const buttons=(label:string)=>Array.from(container.querySelectorAll('button')).filter(element=>element.textContent===label);
const button=(label:string)=>{const element=buttons(label)[0];if(!element)throw new Error(`找不到按鈕：${label}`);return element;};
const dailyCard=()=>Array.from(container.querySelectorAll('h3')).find(element=>element.textContent==='2. 廠商提供資料（每日排程）')?.closest('section');
async function click(element:HTMLElement){await act(async()=>{element.click();});}
async function render(rows:PreparedPerson[]=[],current:Session=session){
  await database.replacePreparedSchedule(current.id,rows);
  await act(async()=>{root.render(<RosterManager key={current.id} current={current} participants={[]} onUploaded={onUploaded} setNotice={notices}/>);});
  await until(()=>container.textContent?.includes('已匯入 1 筆')??false);
}
async function importDaily(rows:DailySchedulePerson[]){
  const calls=notices.mock.calls.length;
  dailyReader.mockResolvedValueOnce(rows);
  const input=dailyCard()!.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input,'files',{value:[new File(['excel'],'daily.xlsx')],configurable:true});
  await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
  await until(()=>notices.mock.calls.length>calls);
}

const searchInput=()=>container.querySelector<HTMLInputElement>('input[aria-label="搜尋姓名或工號"]')!;
const tableRows=()=>Array.from(container.querySelectorAll<HTMLTableRowElement>('.roster-preview-table tbody tr'));
const displayed=()=>tableRows().map(row=>[
  row.cells[0].textContent,
  row.cells[1].querySelector('input')!.value,
  row.cells[2].querySelector('input')!.value,
]);
const field=(row:ParentNode,label:string)=>Array.from(row.querySelectorAll<HTMLInputElement>('input')).find(input=>input.getAttribute('aria-label')?.endsWith(` ${label}`))!;
const inspect=(label:string)=>container.textContent?.includes(label)??false;
async function type(input:HTMLInputElement,value:string){
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  await act(async()=>{set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});
}

describe('標準模式每日排程卡片操作',()=>{
  beforeEach(async()=>{
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
    await database.rosterDb.open();
    await database.rosterDb.masterPeople.clear();
    await database.rosterDb.companySettings.clear();
    await database.rosterDb.preparedPeople.clear();
    await database.rosterDb.preparedUploads.clear();
    await database.replaceCompanyMaster(session.companyName,[person]);
    dailyReader.mockReset();download.mockReset();upload.mockReset();
    vi.mocked(downloadImportTemplate).mockReset().mockResolvedValue(undefined);
    vi.mocked(readMasterFile).mockReset();
    notices=vi.fn();onUploaded=vi.fn().mockResolvedValue(undefined);
    vi.spyOn(window,'confirm').mockReturnValue(true);
    container=document.createElement('div');document.body.append(container);root=createRoot(container);
  });
  afterEach(async()=>{await act(async()=>{root.unmount();});container.remove();vi.restoreAllMocks();actEnvironment.IS_REACT_ACT_ENVIRONMENT=false;});

  it('姓名及工號部分搜尋保留順序與序號，僅讀取已載入資料，空結果不改上傳狀態',async()=>{
    const sameName={...prepared,localId:'same-name',employeeNo:'125',sequence:2};
    const other={...prepared,localId:'other-row',name:'LIN 測試',employeeNo:'00024',sequence:3};
    const rows=[prepared,sameName,other];
    const metadata={sessionId:session.id,lastUploadedAt:'2026-10-08T03:36:00Z',lastUploadedCount:3,uploadedPreparedSignature:preparedScheduleSignature(rows)};
    await database.savePreparedUpload(metadata);
    await render(rows);
    await until(()=>inspect('顯示 3／3 筆')&&inspect('已上傳 3 筆・11:36'));
    expect(searchInput().value).toBe('');
    const all=displayed();
    expect(all).toEqual(rows.map(row=>[String(row.sequence),row.employeeNo,row.name]));
    const operations=[vi.spyOn(database,'getCompanyMaster'),vi.spyOn(database,'getPreparedSchedule'),vi.spyOn(database,'getPreparedUpload'),vi.spyOn(database,'replacePreparedSchedule'),vi.spyOn(database,'savePreparedUpload'),vi.spyOn(Storage.prototype,'setItem')];
    const url=location.href;
    for(const [query,expected] of [[' 王小 ',all.slice(0,2)],['00125',[all[0]]],['125',all.slice(0,2)],[' lin ',[all[2]]],['1234',[]],['A123456789',[]],['一般',[]],['   ',all],['',all]] as const){
      await type(searchInput(),query);
      expect(displayed()).toEqual(expected);
      expect(inspect(`顯示 ${expected.length}／3 筆`)).toBe(true);
      expect(inspect('查無符合條件的排程')).toBe(expected.length===0);
      expect(inspect('已上傳 3 筆・11:36')).toBe(true);
    }
    for(const operation of [...operations,upload,dailyReader,download])expect(operation).not.toHaveBeenCalled();
    expect(location.href).toBe(url);
    expect(await database.getPreparedSchedule(session.id)).toEqual(rows);
    expect(await database.getPreparedUpload(session.id)).toEqual(metadata);
  });

  it.each(['姓名','工號'])('搜尋後修改%s至不匹配可繼續編輯，移除只影響指定 localId',async label=>{
    const sameName={...prepared,localId:'same-name',employeeNo:'125',sequence:2};
    const sameNumber={...prepared,localId:'same-number',name:'另一位測試人員',sequence:3};
    await render([prepared,sameName,sameNumber]);
    await until(()=>tableRows().length===3);
    const persist=vi.spyOn(database,'replacePreparedSchedule');
    const search=searchInput();
    await type(search,label==='姓名'?'王小明':'00125');
    const row=tableRows()[0];
    const slot=field(row,'時段');
    await act(async()=>slot.focus());
    await type(slot,'08:00~08:30');
    expect(persist).toHaveBeenLastCalledWith(session.id,[{...prepared,slot:'08:00~08:30'},sameName,sameNumber]);
    const target=field(row,label);
    await act(async()=>target.focus());
    await type(target,label==='姓名'?'陳':'9');
    expect(document.activeElement).toBe(target);
    expect(tableRows()[0]).toBe(row);
    expect(inspect('顯示 2／3 筆')).toBe(true);
    const finalValue=label==='姓名'?'陳測試更名':'90246';
    await type(target,finalValue);
    expect(target.value).toBe(finalValue);
    expect(document.activeElement).toBe(target);
    await act(async()=>slot.focus());
    expect(tableRows()[0]).toBe(row);
    await act(async()=>search.focus());
    expect(row.isConnected).toBe(false);
    expect(inspect('顯示 1／3 筆')).toBe(true);
    expect(search.value).toBe(label==='姓名'?'王小明':'00125');
    const edited={...prepared,slot:'08:00~08:30',[label==='姓名'?'name':'employeeNo']:finalValue};
    expect(persist).toHaveBeenLastCalledWith(session.id,[edited,sameName,sameNumber]);
    await click(tableRows()[0].querySelector('button')!);
    expect(inspect('顯示 0／2 筆')).toBe(true);
    expect(inspect('查無符合條件的排程')).toBe(true);
    const kept=[edited,{...(label==='姓名'?sameNumber:sameName),sequence:2}];
    expect(persist).toHaveBeenLastCalledWith(session.id,kept);
    await type(search,'');
    expect(displayed()).toEqual(kept.map(person=>[String(person.sequence),person.employeeNo,person.name]));
    expect(await database.getPreparedSchedule(session.id)).toEqual(kept);
  });

  it('零筆搜尋結果仍匯出與上傳完整排程，metadata 只隨實際修改變更',async()=>{
    const rows=[prepared,{...prepared,localId:'other-export',employeeNo:'00789',name:'另位測試人員',sequence:2}];
    await render(rows);
    await until(()=>tableRows().length===2);
    await type(searchInput(),'查不到');
    await click(button('匯出整理後 Excel'));
    await until(()=>download.mock.calls.length===1);
    expect(download).toHaveBeenCalledExactlyOnceWith(rows,session.companyName,session.sessionDate);
    upload.mockResolvedValueOnce({inserted:2,skipped:0});
    await click(button('確認並上傳今日排程'));
    await until(()=>onUploaded.mock.calls.length===1);
    expect(upload).toHaveBeenCalledExactlyOnceWith(session.id,rows,expect.any(Function));
    const saved=await database.getPreparedUpload(session.id);
    expect(saved).toMatchObject({lastUploadedCount:2,uploadedPreparedSignature:preparedScheduleSignature(rows)});
    expect(saved?.lastUploadedAt).toBeTruthy();
    await type(searchInput(),'00789');
    expect(inspect('已上傳 2 筆')).toBe(true);
    expect(await database.getPreparedUpload(session.id)).toEqual(saved);
    const item=field(tableRows()[0],'項目');
    await type(item,'測試變更');
    expect(inspect('排程內容已變更，請重新上傳')).toBe(true);
    expect(await database.getPreparedSchedule(session.id)).toEqual([rows[0],{...rows[1],item:'測試變更'}]);
    expect(await database.getPreparedUpload(session.id)).toEqual(saved);
  });

  it('搜尋保留實際新增與待確認流程，重新匯入後依新資料重新顯示',async()=>{
    const original={...prepared,localId:'initial-search-row',employeeNo:'00888',name:'既有隱藏人員'};
    await render([original]);
    await until(()=>tableRows().length===1);
    const search=searchInput();
    await type(search,'王小');
    await click(button('從大名單新增'));
    const choice=Array.from(container.querySelectorAll('div[role="dialog"] button')).find(button=>button.textContent?.includes(person.employeeNo)) as HTMLButtonElement;
    await click(choice);
    await click(button('加入今日整理後排程'));
    expect(displayed()).toEqual([['2','00125','王小明']]);
    await click(button('新增全新人員'));
    const dialog=container.querySelector('[role="dialog"]')!;
    const inputFor=(label:string)=>Array.from(dialog.querySelectorAll('label')).find(node=>node.querySelector('span')?.textContent===label)!.querySelector('input')!;
    for(const [label,value] of [['工號','00555'],['姓名','新測試人員'],['項目','一般']])await type(inputFor(label),value);
    await click(button('加入今日整理後排程'));
    expect(inspect('顯示 1／3 筆')).toBe(true);
    expect((await database.getPreparedSchedule(session.id)).map(row=>row.employeeNo)).toEqual(['00888','00125','00555']);

    await importDaily([daily,{...daily,sourceRow:3,employeeNo:'00999',name:'未比對人員'}]);
    expect(search.value).toBe('王小');
    expect(displayed()).toEqual([['1','00125','王小明']]);
    expect(inspect('顯示 1／1 筆')).toBe(true);
    await type(search,'00999');
    expect(inspect('顯示 0／1 筆')).toBe(true);
    expect(inspect('待確認資料')).toBe(true);
    expect(button('確認並上傳今日排程').disabled).toBe(true);
    expect(button('匯出整理後 Excel').disabled).toBe(true);
    const issue=container.querySelector('article')!;
    const finalItem=Array.from(issue.querySelectorAll('label')).find(label=>label.textContent?.includes('最終項目'))!.querySelector('input')!;
    await type(finalItem,'一般');
    await click(button('確認無誤，仍使用大名單的項目'));
    expect(displayed()).toEqual([['2','00999','未比對人員']]);
    expect(search.value).toBe('00999');
    expect(button('確認並上傳今日排程').disabled).toBe(false);
    expect((await database.getPreparedSchedule(session.id)).map(row=>row.employeeNo)).toEqual(['00125','00999']);
  });

  it('切場及離開名單管理重設搜尋，空排程與空結果不同',async()=>{
    await render([prepared]);
    await until(()=>tableRows().length===1);
    await type(searchInput(),'不存在');
    expect(inspect('查無符合條件的排程')).toBe(true);
    const next={...session,id:'search-other-session'};
    await render([],next);
    expect(searchInput().value).toBe('');
    expect(inspect('尚無整理後排程。')).toBe(true);
    expect(inspect('顯示 0／0 筆')).toBe(true);
    expect(inspect('查無符合條件的排程')).toBe(false);
    expect(await database.getPreparedSchedule(session.id)).toEqual([prepared]);
    await render([prepared],session);
    await until(()=>tableRows().length===1);
    await type(searchInput(),'不存在');
    await act(async()=>root.render(null));
    await render([prepared],session);
    await until(()=>tableRows().length===1);
    expect(searchInput().value).toBe('');
    expect(displayed()).toEqual([['1','00125','王小明']]);
  });

  it('標準模式在兩個選檔區提示表頭，仍可開啟原本的匯入規則說明',async()=>{
    await render();
    const [masterTemplate,dailyTemplate]=buttons('下載空白 Excel 範本');
    expect(masterTemplate.closest('section')?.textContent).toContain('工號、姓名、身分證、性別、活動項目(原始)、項目');
    expect(dailyTemplate.closest('section')).toBe(dailyCard());
    expect(dailyCard()?.textContent).toContain('人員工號、人員姓名、排程日期、排程時段、活動項目');
    expect(dailyCard()?.textContent).toContain('07:30~08:00');
    for(const template of [masterTemplate,dailyTemplate]){
      expect(template.parentElement?.textContent).toContain('選填欄位 院內分機');
      expect(template.parentElement?.nextElementSibling?.querySelector('input[type="file"]')).not.toBeNull();
      expect(template.type).toBe('button');
    }
    await click(button('匯入規則說明'));
    expect(container.textContent).toContain('名單匯入與自動整理說明');
    expect(downloadImportTemplate).not.toHaveBeenCalled();
  });

  it('已鎖定及尚無大名單時可下載兩種範本，選檔狀態與本機資料照舊',async()=>{
    await render([prepared]);
    const masterTemplate=buttons('下載空白 Excel 範本')[0];
    const masterInput=masterTemplate.closest('section')!.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(masterInput.disabled).toBe(true);
    await click(masterTemplate);
    expect(downloadImportTemplate).toHaveBeenCalledExactlyOnceWith('master');
    expect(await database.getCompanyMasterLockState(session.companyName)).toBe(true);
    expect(await database.getPreparedSchedule(session.id)).toEqual([prepared]);
    expect(masterInput.disabled).toBe(true);
    expect(await database.getCompanyMaster(session.companyName)).toEqual([expect.objectContaining({employeeNo: person.employeeNo})]);

    await act(async()=>{root.render(<RosterManager current={{...session,id:'empty',companyName:'測試空公司'}} participants={[]} onUploaded={onUploaded} setNotice={notices}/>);});
    const dailyInput=dailyCard()!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await until(()=>dailyInput.disabled);
    await click(buttons('下載空白 Excel 範本')[1]);
    expect(downloadImportTemplate).toHaveBeenLastCalledWith('daily');
    expect(dailyInput.disabled).toBe(true);
    expect(await database.getPreparedSchedule('empty')).toEqual([]);
    for(const operation of [readMasterFile,dailyReader,download,upload,notices,onUploaded])expect(operation).not.toHaveBeenCalled();
  });

  it('簡易模式使用同一份大名單格式和範本，下載失敗由既有提示回報',async()=>{
    await render([], {...session,workflowMode:'simple'});
    const templates=buttons('下載空白 Excel 範本');
    expect(templates).toHaveLength(1);
    expect(templates[0].parentElement?.textContent).toContain('工號、姓名、身分證、性別、活動項目(原始)、項目');
    expect(templates[0].parentElement?.textContent).toContain('選填欄位 院內分機');
    expect(dailyCard()).toBeUndefined();
    expect(buttons('匯出整理後 Excel')).toHaveLength(0);
    vi.mocked(downloadImportTemplate).mockRejectedValueOnce(new Error('無法寫入'));
    await click(templates[0]);
    expect(downloadImportTemplate).toHaveBeenCalledExactlyOnceWith('master');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('無法下載空白 Excel 範本，請稍後重試。');
    expect(readMasterFile).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('僅有一組匯出與上傳操作，放在每日匯入卡片底部並保留響應式排列及個資提示',async()=>{
    await render();
    const card=dailyCard()!;
    const exportButton=button('匯出整理後 Excel');
    const uploadButton=button('確認並上傳今日排程');
    expect(buttons('匯出整理後 Excel')).toHaveLength(1);
    expect(buttons('確認並上傳今日排程')).toHaveLength(1);
    expect(exportButton.closest('section')).toBe(card);
    expect(uploadButton.closest('section')).toBe(card);
    expect(exportButton.parentElement).toBe(uploadButton.parentElement);
    const actionGrid=exportButton.parentElement!;
    for(const className of ['grid','grid-cols-1','sm:grid-cols-2','gap-3'])expect(actionGrid.classList.contains(className)).toBe(true);
    expect(Array.from(actionGrid.children)).toEqual([exportButton,uploadButton]);
    expect(exportButton.classList.contains('secondary')).toBe(true);
    expect(uploadButton.classList.contains('primary')).toBe(true);
    const fileInput=card.querySelector('input[type="file"]')!;
    expect(fileInput.compareDocumentPosition(exportButton)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.textContent).toContain('包含完整身分證');
    expect(card.textContent).toContain('不包含身分證');
    expect(card.textContent).toContain('完整大名單也不會上傳');
    expect(container.textContent).not.toContain('預覽完成，下載 Excel');
    expect(container.textContent).not.toContain('確認並上傳（不含身分證）');
  });

  it('每日排程拖放沿用原整理，與大名單及點選共用忙碌限制',async()=>{
    await render();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="解鎖公司大名單"]')!);
    await click(button('確認解鎖'));
    const inputs=Array.from(container.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    await until(()=>inputs.every(input=>!input.disabled));
    const masterFile=new File(['master'],'master.xlsx');
    const dailyFile=new File(['daily'],'daily.XLSX');
    const drop=(input:HTMLInputElement,file:File)=>{
      const event=new Event('drop',{bubbles:true,cancelable:true});
      Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files:[file]}});
      input.parentElement!.dispatchEvent(event);
      return event;
    };
    let finish!: (rows:DailySchedulePerson[])=>void;
    dailyReader.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await act(async()=>{
      expect(drop(inputs[1],dailyFile).defaultPrevented).toBe(true);
      drop(inputs[0],masterFile);
      Object.defineProperty(inputs[1],'files',{value:[dailyFile],configurable:true});
      inputs[1].dispatchEvent(new Event('change',{bubbles:true}));
    });
    await until(()=>typeof finish==='function');
    expect(dailyReader).toHaveBeenCalledExactlyOnceWith(dailyFile);
    expect(readMasterFile).not.toHaveBeenCalled();
    expect(inputs.every(input=>input.disabled)).toBe(true);
    await act(async()=>{finish([daily]);});
    await until(()=>notices.mock.calls.some(([message])=>message.startsWith('每日排程已整理')));
    expect((await database.getPreparedSchedule(session.id)).map(row=>row.employeeNo)).toEqual(['00125']);
    expect(upload).not.toHaveBeenCalled();
  });

  it('尚無整理後排程時兩鍵皆禁用，不產生檔案或送出雲端上傳',async()=>{
    await render();
    expect(button('匯出整理後 Excel').disabled).toBe(true);
    expect(button('確認並上傳今日排程').disabled).toBe(true);
    await click(button('匯出整理後 Excel'));
    await click(button('確認並上傳今日排程'));
    expect(download).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled();expect(window.confirm).not.toHaveBeenCalled();
  });

  it('即使已有可用排程，只要匯入後還有待確認資料，兩鍵仍沿用未完成禁用條件',async()=>{
    await render([prepared]);
    expect(button('確認並上傳今日排程').disabled).toBe(false);
    await importDaily([daily,{...daily,sourceRow:3,employeeNo:'00999',name:'未比對人員'}]);
    expect(container.textContent).toContain('待確認資料');
    expect(container.textContent).toContain('已匯入 2 筆');
    expect(await database.getPreparedSchedule(session.id)).toHaveLength(1);
    expect(button('匯出整理後 Excel').disabled).toBe(true);
    expect(button('確認並上傳今日排程').disabled).toBe(true);
    await click(button('確認並上傳今日排程'));
    expect(upload).not.toHaveBeenCalled();
    expect(notices).toHaveBeenCalledWith('每日排程已整理並保存在本機：可用 1 筆，待確認 1 筆。');
  });

  it('整理完成後啟用兩鍵，只有主動匯出才把原完整排程傳給既有 Excel function',async()=>{
    await render([prepared]);
    expect(button('匯出整理後 Excel').disabled).toBe(false);
    expect(button('確認並上傳今日排程').disabled).toBe(false);
    expect(download).not.toHaveBeenCalled();
    await click(button('匯出整理後 Excel'));
    await until(()=>download.mock.calls.length===1);
    expect(download).toHaveBeenCalledWith([prepared],session.companyName,session.sessionDate);
    expect(download.mock.calls[0][0][0].nationalId).toBe(person.nationalId);
    expect(upload).not.toHaveBeenCalled();
  });

  it('上傳沿用既有確認與 service，取消不送出，處理中禁止重複上傳且完成後顯示原通知',async()=>{
    await render([prepared]);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await click(button('確認並上傳今日排程'));
    expect(upload).not.toHaveBeenCalled();
    let finish!:(result:ImportResult)=>void;
    upload.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    await click(button('確認並上傳今日排程'));
    expect(window.confirm).toHaveBeenCalledWith('此版本將上傳至雲端，但不包含身分證。確定繼續？');
    expect(upload).toHaveBeenCalledWith(session.id,[prepared],expect.any(Function));
    expect(button('確認並上傳今日排程').disabled).toBe(true);
    expect(button('匯出整理後 Excel').disabled).toBe(false);
    await click(button('確認並上傳今日排程'));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(onUploaded).not.toHaveBeenCalled();
    await act(async()=>{finish({inserted:1,skipped:2});});
    await until(()=>onUploaded.mock.calls.length===1);
    expect(onUploaded).toHaveBeenCalledWith('上傳成功：新增 1 筆，略過既有資料 2 筆（未上傳身分證）。');
    expect(button('重新上傳今日排程').disabled).toBe(false);
    expect(await database.getPreparedSchedule(session.id)).toEqual([prepared]);
  });

  it('匯出失敗仍顯示原可讀錯誤，保留排程並允許重試',async()=>{
    await render([prepared]);
    download.mockImplementationOnce(()=>{throw new Error('檔案產生失敗');});
    await click(button('匯出整理後 Excel'));
    await until(()=>container.querySelector('[role="alert"]')!==null);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('檔案產生失敗');
    expect(await database.getPreparedSchedule(session.id)).toEqual([prepared]);
    expect(button('匯出整理後 Excel').disabled).toBe(false);
    await click(button('匯出整理後 Excel'));
    await until(()=>download.mock.calls.length===2);
  });

  it('上傳失敗仍保留原錯誤前綴與排程，解除 busy 後可重試',async()=>{
    await render([prepared]);
    upload.mockRejectedValueOnce({message:'權限驗證失敗'});
    await click(button('確認並上傳今日排程'));
    await until(()=>container.querySelector('[role="alert"]')!==null);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('上傳失敗：權限驗證失敗');
    expect(onUploaded).not.toHaveBeenCalled();
    expect(button('確認並上傳今日排程').disabled).toBe(false);
    expect(await database.getPreparedSchedule(session.id)).toEqual([prepared]);
    upload.mockResolvedValueOnce({inserted:0,skipped:1});
    await click(button('確認並上傳今日排程'));
    expect(upload).toHaveBeenCalledTimes(2);
    await until(()=>onUploaded.mock.calls.length===1);
    expect(onUploaded).toHaveBeenCalledWith('上傳成功：新增 0 筆，略過既有資料 1 筆（未上傳身分證）。');
  });

  it('simple 完全不出現每日匯入卡片或匯出／上傳操作，亦不載入整理後排程',async()=>{
    const getPrepared=vi.spyOn(database,'getPreparedSchedule');
    await render([prepared],{...session,workflowMode:'simple'});
    expect(container.textContent).toContain('公司大名單管理');
    expect(dailyCard()).toBeUndefined();
    expect(buttons('匯出整理後 Excel')).toHaveLength(0);
    expect(buttons('確認並上傳今日排程')).toHaveLength(0);
    expect(searchInput()).toBeNull();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(getPrepared).not.toHaveBeenCalled();expect(download).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled();
  });
});
