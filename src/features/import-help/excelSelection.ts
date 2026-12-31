import {useEffect,type RefObject} from 'react';

export function hasDraggedFiles(transfer:DataTransfer){
  return Array.from(transfer.types??[]).includes('Files')||Boolean(transfer.files?.length)
    ||Array.from(transfer.items??[]).some(item=>item.kind==='file');
}

// The browser can otherwise open a file dropped on a heading or another
// control. Only active import pages install this file-only guard.
export function usePreventFileDropNavigation(){
  useEffect(()=>{
    const prevent=(event:DragEvent)=>{if(event.dataTransfer&&hasDraggedFiles(event.dataTransfer))event.preventDefault();};
    window.addEventListener('dragover',prevent);
    window.addEventListener('drop',prevent);
    return()=>{
      window.removeEventListener('dragover',prevent);
      window.removeEventListener('drop',prevent);
    };
  },[]);
}

/** Block a second selection before React renders the shared busy state. */
export async function runExcelSelection(pending:RefObject<boolean>,run:()=>Promise<void>){
  if(pending.current)return;
  pending.current=true;
  try{await run();}
  finally{pending.current=false;}
}
