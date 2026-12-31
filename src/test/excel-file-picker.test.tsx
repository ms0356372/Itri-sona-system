import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ExcelFilePicker} from '../features/import-help/ExcelFilePicker';
import {runExcelSelection,usePreventFileDropNavigation} from '../features/import-help/excelSelection';

const testEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean};
let root:Root;
let container:HTMLDivElement;
const onFiles=vi.fn();
const onError=vi.fn();

function ImportPage({multiple=false,disabled=false}:{multiple?:boolean;disabled?:boolean}){
  usePreventFileDropNavigation();
  return <section><button>下載範本</button><ExcelFilePicker label="Excel" className="border" multiple={multiple}
    disabled={disabled} disabledText="已停用" onFiles={onFiles} onError={onError}/></section>;
}
const mount=(props?:{multiple?:boolean;disabled?:boolean})=>act(async()=>{root.render(<ImportPage {...props}/>);});
const picker=()=>container.querySelector('label')!;
const input=()=>container.querySelector('input')!;
const file=(name:string,type='')=>new File(['data'],name,{type});

function drag(element:EventTarget,name:string,files:File[]=[],types=['Files'],items:object[]=[]){
  const event=new Event(name,{bubbles:true,cancelable:true});
  const transfer={files,items,types,dropEffect:'none'};
  Object.defineProperty(event,'dataTransfer',{value:transfer});
  element.dispatchEvent(event);
  return {event,transfer};
}
function choose(files:File[]){
  Object.defineProperty(input(),'files',{configurable:true,value:files});
  input().dispatchEvent(new Event('change',{bubbles:true}));
}

beforeEach(()=>{
  testEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
  onFiles.mockClear();onError.mockClear();
  container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{
  await act(async()=>{root.unmount();});container.remove();testEnvironment.IS_REACT_ACT_ENVIRONMENT=false;
});

describe('Excel 點選及拖放入口',()=>{
  it('點選、同名再次選擇與落下都交付原 File，小寫與大寫副檔名均可用',async()=>{
    await mount();
    expect(input().accept).toBe('.xlsx,.xls');expect(input().multiple).toBe(false);expect(input().tabIndex).toBe(0);
    const workbook=file('same.XLSX');
    const sameName=file('same.XLSX','application/octet-stream');
    await act(async()=>{choose([workbook]);choose([sameName]);drag(picker(),'drop',[workbook]);});
    expect(onFiles.mock.calls).toEqual([[[workbook]],[[sameName]],[[workbook]]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('單檔入口拒絕多份，混合格式也不會交付其中一部分',async()=>{
    await mount();
    const valid=file('exam.xls');const invalid=file('report.csv','application/vnd.ms-excel');
    await act(async()=>{drag(picker(),'drop',[valid,valid]);choose([invalid]);});
    expect(onError.mock.calls).toEqual([['一次只能匯入一份 Excel。'],['請選擇 .xlsx 或 .xls 格式的 Excel 檔案。']]);
    await mount({multiple:true});
    await act(async()=>{drag(picker(),'drop',[valid,invalid]);});
    expect(onFiles).not.toHaveBeenCalled();
    await act(async()=>{choose([valid]);});
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([valid]);
  });

  it('多檔保有原順序，明確辨識的資料夾、取消及文字拖曳皆不匯入',async()=>{
    await mount({multiple:true});
    expect(input().multiple).toBe(true);
    const files=[file('second.xls'),file('first.XLSX'),file('broken.xlsx')];
    await act(async()=>{
      choose([]);
      expect(drag(picker(),'drop',[],['text/plain','text/uri-list']).event.defaultPrevented).toBe(false);
      drag(picker(),'drop',[],['Files']);
      drag(picker(),'drop',[],['Files'],[{kind:'file',webkitGetAsEntry:()=>({isDirectory:true})}]);
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith('請選擇 Excel 檔案，無法匯入資料夾。');
    expect(onFiles).not.toHaveBeenCalled();
    await act(async()=>{drag(picker(),'drop',files);choose(files);});
    expect(onFiles.mock.calls).toEqual([[files],[files]]);
  });

  it('files 受保護時可用 types 高亮，拖過子元素不閃爍，移出與失效時清除',async()=>{
    await mount();
    const child=picker().querySelector('span')!;
    await act(async()=>{drag(picker(),'dragenter');drag(child,'dragenter');drag(picker(),'dragleave');});
    expect(picker().dataset.dragActive).toBe('true');
    const over=drag(child,'dragover');expect(over.event.defaultPrevented).toBe(true);expect(over.transfer.dropEffect).toBe('copy');
    await act(async()=>{drag(child,'dragleave');});
    expect(picker().dataset.dragActive).toBe('false');
    await act(async()=>{drag(picker(),'dragenter');});
    await mount({disabled:true});
    expect(picker().dataset.dragActive).toBe('false');
    expect(input().disabled).toBe(true);
    await act(async()=>{
      expect(drag(picker(),'drop',[file('wrong.xlsx')]).event.defaultPrevented).toBe(true);
      choose([file('blocked.xlsx')]);
    });
    expect(onFiles).not.toHaveBeenCalled();expect(onError).not.toHaveBeenCalled();
  });

  it('匯入頁攔截選檔區外的檔案，不攔截文字且離頁後移除 guard',async()=>{
    await mount();
    const outside=container.querySelector('button')!;
    await act(async()=>{
      expect(drag(outside,'drop',[file('outside.xlsx')]).event.defaultPrevented).toBe(true);
      expect(drag(outside,'drop',[],['text/plain']).event.defaultPrevented).toBe(false);
      await Promise.resolve();
    });
    expect(onFiles).not.toHaveBeenCalled();
    await act(async()=>{root.render(<section>離開匯入頁</section>);});
    expect(drag(document.body,'drop',[file('outside.xlsx')]).event.defaultPrevented).toBe(false);
  });

  it('同步取得共用操作鎖，失敗後釋放供下一次選擇',async()=>{
    const pending={current:false};
    let reject!:(error:Error)=>void;
    const first=runExcelSelection(pending,()=>new Promise((_resolve,fail)=>{reject=fail;}));
    const second=vi.fn().mockResolvedValue(undefined);
    await runExcelSelection(pending,second);
    expect(second).not.toHaveBeenCalled();
    reject(new Error('測試失敗'));
    await expect(first).rejects.toThrow('測試失敗');
    await runExcelSelection(pending,second);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
