import {requireSupabase} from '../../lib/supabase';
import {readCompleteRows} from '../../lib/completeRows';
import type {Examination,UltrasoundItemName} from '../../types';
import {ultrasoundItemNames} from '../../types';
import {db} from '../history/db';
import {getRoomAliases,normalizeRoomId} from '../room/status';
import {getDeviceIdentity} from '../room/device';

type ExaminationRow={id:string;participant_id:string;round_no:number;room_id:string|null;started_at:string|null;completed_at:string|null;duration_seconds:number|null;selected_items?:string[];actual_items:string[];item_count:number;status:Examination['status']};
const mapExamination=(row:ExaminationRow):Examination=>({id:row.id,participantId:row.participant_id,roundNo:row.round_no,roomId:row.room_id===null?null:normalizeRoomId(row.room_id),startedAt:row.started_at,completedAt:row.completed_at,durationSeconds:row.duration_seconds,selectedItems:(row.selected_items??[]) as UltrasoundItemName[],actualItems:row.actual_items as UltrasoundItemName[],itemCount:row.item_count,status:row.status});

export async function getExamination(participantId:string){const{data,error}=await requireSupabase().from('examinations').select('*').eq('participant_id',participantId).in('status',['waiting','in_progress']).order('round_no',{ascending:false}).limit(1).maybeSingle();if(error)throw error;return data?mapExamination(data as ExaminationRow):null;}
export async function getRoomExamination(sessionId:string,roomId:string){
  // Scope to the session first so PostgreSQL can use the existing per-person
  // in-progress index instead of scanning examinations across sessions under RLS.
  const {data,error}=await requireSupabase().from('participants').select('examinations!inner(*)')
    .eq('session_id',sessionId).eq('examinations.status','in_progress')
    .in('examinations.room_id',getRoomAliases(roomId)).limit(2);
  if(error)throw error;
  const rounds=(data as {examinations:ExaminationRow[]}[]).flatMap(person=>person.examinations);
  if(rounds.length>1)throw new Error('multiple_examinations');
  return rounds.length?mapExamination(rounds[0]):null;
}
// A batch of 200 UUIDs bounds the encoded IN filter below 8 KB and
// leaves room for the returned Content-Location header. The session join
// was measured separately and incurred a much more expensive RLS plan.
const EXAMINATION_ID_BATCH_SIZE=200;
const CONCURRENT_EXAMINATION_BATCHES=2;
export async function listExaminations(participantIds:string[]){
  const ids=[...new Set(participantIds)];
  if(!ids.length)return[];
  const client=requireSupabase();
  const rows:ExaminationRow[]=[];
  const readBatch=(batch:string[])=>{
    const included=new Set(batch);
    return readCompleteRows<ExaminationRow>((from,to,exact)=>client.from('examinations')
      .select('*',{count:exact?'exact':undefined}).in('participant_id',batch).order('round_no').order('id').range(from,to),
      row=>row.id,row=>included.has(row.participant_id));
  };
  for(let offset=0;offset<ids.length;){
    const pending:Promise<ExaminationRow[]>[]=[];
    while(offset<ids.length&&pending.length<CONCURRENT_EXAMINATION_BATCHES){
      pending.push(readBatch(ids.slice(offset,offset+EXAMINATION_ID_BATCH_SIZE)));
      offset+=EXAMINATION_ID_BATCH_SIZE;
    }
    // Drain both reads before releasing the refresh controller on a failure.
    for(const result of await Promise.allSettled(pending)){
      if(result.status==='rejected')throw result.reason;
      rows.push(...result.value);
    }
  }
  if(new Set(rows.map(row=>row.id)).size!==rows.length)throw new Error('無法確認雲端檢查資料完整，請重新讀取。');
  return rows.sort((left,right)=>left.round_no-right.round_no||(left.id<right.id?-1:1)).map(mapExamination);
}
export function isUltrasoundItemName(item:string):item is UltrasoundItemName{return ultrasoundItemNames.some(name=>name===item);}
export function getPlannedUltrasoundItems(items:readonly string[]):UltrasoundItemName[]{return items.filter(isUltrasoundItemName);}
export function areValidUltrasoundItems(items:readonly string[]):items is readonly UltrasoundItemName[]{return items.every(isUltrasoundItemName);}
export async function enqueueAdditionalExamination(participantId:string,items:readonly UltrasoundItemName[]){if(!areValidUltrasoundItems(items))throw new Error('追加檢查項目資料異常，請重新選擇。');const{data,error}=await requireSupabase().rpc('enqueue_additional_examination',{p_participant_id:participantId,p_selected_items:[...items]});if(error)throw error;return mapExamination(data as ExaminationRow);}
export async function cloudNow(){const before=Date.now();const{data,error}=await requireSupabase().rpc('examination_clock');const after=Date.now();if(error)throw error;const server=Date.parse(data as string);return{iso:new Date(server).toISOString(),offsetMs:server-Math.round((before+after)/2)};}
export async function saveExaminationDraft(participantId:string,roomId:string,items:UltrasoundItemName[],startedAt:string|null=null){await db.drafts.put({participantId,roomId,items,startedAt});}
export async function startExamination(participantId:string,roomId:string,items:UltrasoundItemName[]){const{deviceId,claimSecret}=getDeviceIdentity();await saveExaminationDraft(participantId,roomId,items);const{data,error}=await requireSupabase().rpc('start_examination',{p_participant_id:participantId,p_room_id:roomId,p_selected_items:items,p_device_id:deviceId,p_device_secret:claimSecret});if(error)throw error;const examination=mapExamination(data as ExaminationRow);await saveExaminationDraft(participantId,examination.roomId!,examination.selectedItems,examination.startedAt);return examination;}
export async function completeExamination(examinationId:string,participantId:string,roomId:string,items:UltrasoundItemName[]){const{deviceId,claimSecret}=getDeviceIdentity();const{data,error}=await requireSupabase().rpc('complete_examination',{p_examination_id:examinationId,p_room_id:roomId,p_actual_items:items,p_device_id:deviceId,p_device_secret:claimSecret});if(error)throw error;const examination=mapExamination(data as ExaminationRow);await db.drafts.delete(participantId);return examination;}
export async function restoreDraft(participantId:string){return db.drafts.get(participantId);}
export function completedItems(examinations:Examination[]){return[...new Set(examinations.filter(item=>item.status==='completed').flatMap(item=>item.actualItems))];}
export function remainingPlannedItems(planned:UltrasoundItemName[],examinations:Examination[]){const completed=new Set(completedItems(examinations));return planned.filter(item=>!completed.has(item));}
export function remainingPlannedItemsForParticipant(plannedItems:readonly string[],examinations:Examination[]){return remainingPlannedItems(getPlannedUltrasoundItems(plannedItems),examinations);}
