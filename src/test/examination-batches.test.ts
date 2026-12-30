import {describe,expect,it,vi} from 'vitest';
import {listExaminations} from '../features/examination/service';

const read=vi.hoisted(()=>vi.fn());
vi.mock('../lib/supabase',()=>({requireSupabase:()=>({from:()=>({select:()=>({in:(_column:string,ids:string[])=>({order:()=>({order:()=>({range:()=>read(ids)})})})})})})}));

const people=Array.from({length:401},(_,index)=>`participant-${index}`);
const empty={data:[],count:0,error:null};
const batchRow=(person:string,id:string,round:number)=>({id,participant_id:person,round_no:round,room_id:null,started_at:null,completed_at:null,duration_seconds:null,actual_items:[],item_count:0,status:'waiting'});
function delay<T>(){
  let resolve!:(data:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return{promise,resolve};
}

describe('檢查輪次的有限併發',()=>{
  it('每批最多 200 人且同時最多兩批，各批完成後依輪次和 ID 排序',async()=>{
    read.mockReset();
    const pending=delay<{data:ReturnType<typeof batchRow>[];count:number;error:null}>();
    read.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({data:[batchRow(people[200],'b',1)],count:1,error:null}).mockResolvedValueOnce(empty);
    const result=listExaminations([...people,people[0]]);
    expect(read.mock.calls.map(([ids])=>ids.length)).toEqual([200,200]);
    pending.resolve({data:[batchRow(people[0],'c',2),batchRow(people[1],'a',1)],count:2,error:null});
    expect((await result).map(row=>row.id)).toEqual(['a','b','c']);
    expect(read.mock.calls.map(([ids])=>ids.length)).toEqual([200,200,1]);
  });

  it('等另一批結束再回報錯誤，不交付部分輪次或開始第三批',async()=>{
    read.mockReset();
    const pending=delay<typeof empty>();
    const error=new Error('虛構第二批失敗');
    read.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({data:null,count:null,error});
    const onFailure=vi.fn();
    const result=listExaminations(people).catch(onFailure);
    await Promise.resolve();
    expect(onFailure).not.toHaveBeenCalled();
    pending.resolve(empty);
    await result;
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(error);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
