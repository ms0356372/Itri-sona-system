import {describe,expect,it,vi} from 'vitest';
import {readCompleteRows} from '../lib/completeRows';

const rows=Array.from({length:1001},(_,i)=>({id:String(i),order:i,scope:'test'}));
type Row=(typeof rows)[number];
const id=(row:Row)=>row.id;
const page=(data:Row[],count=rows.length)=>({data,count,error:null});

describe('完整資料分頁',()=>{
  it.each([0,1,999,1000])('首批可確認 %i 列時只發出一次讀取',async count=>{
    const read=vi.fn(async()=>page(rows.slice(0,count),count));
    expect(await readCompleteRows(read,id)).toHaveLength(count);
    expect(read).toHaveBeenCalledExactlyOnceWith(0,999,true);
  });

  it.each([1000,250])('依伺服器實際上限 %i 推進，並核對多頁的順序與內容',async limit=>{
    const read=vi.fn(async(from:number,to:number)=>page(rows.slice(from,Math.min(to+1,from+limit))));
    expect(await readCompleteRows(read,id)).toEqual(rows);
    const offsets=Array.from({length:Math.ceil(rows.length/limit)},(_,i)=>i*limit);
    expect(read.mock.calls.map(([offset])=>offset)).toEqual([...offsets,...offsets]);
  });

  it.each([
    ['空頁',page([])],
    ['重複列',page([rows[2]])],
    ['總數變更',page([rows[1000]],1000)],
    ['漏列',page([rows[1000]],1002)],
    ['越界列',page([{...rows[1000],scope:'another-session'}])],
    ['缺少總數',{data:[rows[1000]],count:null,error:null}],
  ] as const)('拒絕後續頁的%s',async(_label,second)=>{
    const read=vi.fn().mockResolvedValueOnce(page(rows.slice(0,1000))).mockResolvedValueOnce(second);
    await expect(readCompleteRows<Row>(read,id,row=>row.scope==='test')).rejects.toThrow('無法確認雲端資料完整');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('原樣回報第二頁錯誤，沒有部分結果',async()=>{
    const error={code:'42501',message:'permission denied'};
    const read=vi.fn().mockResolvedValueOnce(page(rows.slice(0,1000))).mockResolvedValueOnce({data:null,count:null,error});
    await expect(readCompleteRows<Row>(read,id)).rejects.toBe(error);
  });

  it('總數、ID 集合相同但有兩筆跨頁換位時拒絕混合結果',async()=>{
    const next=[...rows];[next[0],next[1000]]=[next[1000],next[0]];
    const read=vi.fn().mockResolvedValueOnce(page(rows.slice(0,1000))).mockResolvedValueOnce(page(rows.slice(1000)))
      .mockResolvedValueOnce(page(next.slice(0,1000)));
    await expect(readCompleteRows<Row>(read,id)).rejects.toThrow('無法確認雲端資料完整');
  });

  it('順位不變但列內容已更動時拒絕同總數的多頁結果',async()=>{
    const read=vi.fn().mockResolvedValueOnce(page(rows.slice(0,1000))).mockResolvedValueOnce(page(rows.slice(1000)))
      .mockResolvedValueOnce(page([{...rows[0],order:1},...rows.slice(1,1000)]));
    await expect(readCompleteRows<Row>(read,id)).rejects.toThrow('無法確認雲端資料完整');
  });
});
