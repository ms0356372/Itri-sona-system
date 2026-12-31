import {requireSupabase} from '../../lib/supabase';
import {readCompleteRows} from '../../lib/completeRows';
import type {Session,WorkflowMode} from '../../types';
import {DEFAULT_ROOM_COUNT,getRoomCount,isValidRoomCount,MAX_ROOM_COUNT,MIN_ROOM_COUNT} from '../room/status';
import {formatRoomCountError} from '../../lib/errors';
import {getWorkflowMode,isValidWorkflowMode} from '../workflow/mode';

type SessionRow={id:string;session_date:string;company_name:string;status:'active'|'closing'|'closed';room_count?:number|null;workflow_mode?:WorkflowMode|null};
const sessionColumns='id,session_date,company_name,status,room_count,workflow_mode';
const mapSession=(row:SessionRow):Session=>({id:row.id,sessionDate:row.session_date,companyName:row.company_name,status:row.status,roomCount:getRoomCount(row.room_count),workflowMode:getWorkflowMode({workflowMode:row.workflow_mode})});

function validateRoomCount(roomCount:number):void{
  if(!isValidRoomCount(roomCount))throw new Error(`超音波診間數量必須為 ${MIN_ROOM_COUNT}～${MAX_ROOM_COUNT} 間的整數。`);
}

export async function listSessions(){
  const client=requireSupabase();
  const rows=await readCompleteRows<SessionRow>((from,to,exact)=>client.from('health_sessions')
    .select(sessionColumns,{count:exact?'exact':undefined}).neq('status','closed').order('session_date',{ascending:false})
    .order('created_at',{ascending:false}).order('id').range(from,to),
    row=>row.id,row=>row.status==='active'||row.status==='closing');
  return rows.map(mapSession);
}

/** Read the current state of one confirmed batch target, including closed rows. */
export async function getSessionForBatchDelete(sessionId:string):Promise<Session|null>{
  const {data,error}=await requireSupabase().from('health_sessions').select(sessionColumns).eq('id',sessionId).maybeSingle();
  if(error)throw error;
  if(!data)return null;
  const row=data as SessionRow;
  if(row.id!==sessionId||typeof row.session_date!=='string'||typeof row.company_name!=='string'||!['active','closing','closed'].includes(row.status)){
    throw new Error('無法確認目前的場次資料。');
  }
  return mapSession(row);
}

export async function createSession(companyName:string,sessionDate:string,userId:string,roomCount=DEFAULT_ROOM_COUNT,workflowMode:WorkflowMode='standard'){
  validateRoomCount(roomCount);
  if(!isValidWorkflowMode(workflowMode))throw new Error('場次模式必須為標準模式或簡易模式。');
  const {data,error}=await requireSupabase().from('health_sessions').insert({company_name:companyName.trim(),session_date:sessionDate,created_by:userId,room_count:roomCount,workflow_mode:workflowMode}).select(sessionColumns).single();
  if(error?.code==='23505')throw new Error('同一公司與日期的場次已存在，請從既有場次選擇。');
  if(error)throw error;
  return mapSession(data as SessionRow);
}

/** The RPC locks the session and validates every removed room before changing its count. */
export async function updateSessionRoomCount(sessionId:string,roomCount:number):Promise<Session>{
  validateRoomCount(roomCount);
  const{data,error}=await requireSupabase().rpc('update_session_room_count',{p_session_id:sessionId,p_room_count:roomCount});
  if(error)throw new Error(formatRoomCountError(error));
  return mapSession(data as SessionRow);
}
