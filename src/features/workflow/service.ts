import {requireSupabase} from '../../lib/supabase';
import {readCompleteRows} from '../../lib/completeRows';

type RankRow={participant_id:string;queue_position:number};

export async function getStandardWaitingQueue(sessionId:string):Promise<ReadonlyMap<string,number>>{
  const client=requireSupabase();
  const rows=await readCompleteRows<RankRow>((from,to,exact)=>client.rpc('get_standard_waiting_queue',
    {p_session_id:sessionId},{count:exact?'exact':undefined}).order('queue_position').order('participant_id').range(from,to),
    row=>row.participant_id,row=>typeof row.participant_id==='string'&&row.participant_id===row.participant_id.trim());
  const queue=new Map<string,number>();
  const positions=new Set<number>();
  for(const {participant_id:id,queue_position:position} of rows){
    if(!Number.isSafeInteger(position)||position<1||position>rows.length||positions.has(position))throw new Error('invalid_standard_waiting_queue');
    queue.set(id,position);
    positions.add(position);
  }
  return queue;
}
