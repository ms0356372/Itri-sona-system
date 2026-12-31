import {useEffect,useRef,useState} from 'react';
import {Upload} from 'lucide-react';

import {hasDraggedFiles} from './excelSelection';

export function ExcelFilePicker({label,multiple=false,disabled,disabledText,onFiles,onError,className}:{
  label:string;multiple?:boolean;disabled:boolean;disabledText:string;onFiles:(files:File[])=>void;
  onError:(message:string)=>void;className:string;
}){
  const depth=useRef(0);
  const [dragging,setDragging]=useState(false);
  const reset=()=>{depth.current=0;setDragging(false);};
  useEffect(()=>{if(disabled){depth.current=0;setDragging(false);}},[disabled]);

  const select=(files:File[])=>{
    if(disabled||!files.length)return;
    if(!multiple&&files.length>1){onError('一次只能匯入一份 Excel。');return;}
    if(files.some(file=>!/\.(xlsx|xls)$/i.test(file.name))){onError('請選擇 .xlsx 或 .xls 格式的 Excel 檔案。');return;}
    onFiles(files);
  };

  return <label data-drag-active={dragging&&!disabled} className={`${className} break-words focus-within:ring-2 focus-within:ring-teal-600 ${disabled?'cursor-default':dragging?'cursor-copy !border-teal-700 !bg-teal-100':'cursor-pointer'}`}
    onDragEnter={event=>{
      if(!hasDraggedFiles(event.dataTransfer))return;
      event.preventDefault();event.stopPropagation();
      if(!disabled){depth.current++;setDragging(true);}
    }}
    onDragOver={event=>{
      if(!hasDraggedFiles(event.dataTransfer))return;
      event.preventDefault();event.stopPropagation();
      event.dataTransfer.dropEffect=disabled?'none':'copy';
    }}
    onDragLeave={()=>{depth.current=Math.max(0,depth.current-1);if(depth.current===0)setDragging(false);}}
    onDrop={event=>{
      reset();
      const transfer=event.dataTransfer;
      if(!hasDraggedFiles(transfer))return;
      event.preventDefault();event.stopPropagation();
      if(disabled)return;
      if(Array.from(transfer.items??[]).some(item=>item.kind==='file'&&item.webkitGetAsEntry?.()?.isDirectory)){
        onError('請選擇 Excel 檔案，無法匯入資料夾。');return;
      }
      select(Array.from(transfer.files??[]));
    }}>
    <Upload className="shrink-0" aria-hidden="true"/>
    <span className="min-w-0">{disabled?disabledText:multiple?'將一份或多份 Excel 拖拉至此，或點擊選擇檔案':'將 Excel 拖拉至此，或點擊選擇檔案'}</span>
    <input aria-label={label} disabled={disabled} type="file" accept=".xlsx,.xls" multiple={multiple} className="sr-only" onChange={event=>{
      const files=Array.from(event.currentTarget.files??[]);
      event.currentTarget.value='';
      select(files);
    }}/>
  </label>;
}
