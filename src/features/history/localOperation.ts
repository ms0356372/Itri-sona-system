import {useSyncExternalStore} from 'react';

type Operation='import'|'clear';
let operation:Operation|null=null;
const listeners=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{
  listeners.add(listener);
  return()=>{listeners.delete(listener);};
};
const getOperation=()=>operation;

export function useHistoryOperation(){
  return useSyncExternalStore(subscribe,getOperation);
}

// The history database is shared by every room view in this page. Keep the
// lease until the original service settles, even if its initiating view leaves.
export async function runHistoryOperation(kind:Operation,work:()=>Promise<void>){
  if(operation)return;
  const publish=(next:Operation|null)=>{
    operation=next;
    listeners.forEach(listener=>listener());
  };
  publish(kind);
  try{await work();}
  finally{publish(null);}
}
