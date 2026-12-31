import type {Session} from '../../types';
import {friendlyError} from '../../lib/errors';
import {taiwanToday} from '../../lib/time';
import {canUsePage,getStaffPermissions} from '../auth/permissions';
import {cleanupSummary} from '../cleanup/summary';
import {listExaminations} from '../examination/service';
import {listRooms} from '../room/service';
import {clearPreparedSchedule} from '../roster/db';
import {listParticipants} from '../schedule/service';
import {getWorkflowMode} from '../workflow/mode';
import {deleteSession} from './management';
import {getSessionForBatchDelete} from './service';

export const batchConfirmation='刪除場次';
export const batchResultLabels={
  pending:'尚未處理', skipped:'跳過', deleted:'刪除成功',
  failed:'雲端刪除失敗', unknown:'雲端結果未確認', localFailed:'雲端已刪除，本機清除失敗',
};
export type BatchResult={status:keyof typeof batchResultLabels;message?:string;stop?:boolean};

export function isPastBatchTarget(session:Session,today:string){
  return session.status==='active'&&/^\d{4}-\d{2}-\d{2}$/.test(session.sessionDate)&&session.sessionDate<today;
}

function targetProblem(target:Session,latest:Session|null){
  if(!latest)return '場次已不存在或目前無法存取。';
  if(latest.status!=='active')return '場次正在關閉或已關閉。';
  if(!isPastBatchTarget(latest,taiwanToday()))return '僅可批次刪除台灣日期已過的場次。';
  if(latest.sessionDate!==target.sessionDate||latest.companyName!==target.companyName||getWorkflowMode(latest)!==getWorkflowMode(target))return '場次基本資料已變更，請重新選取並確認。';
  return '';
}

function errorCode(error:unknown){
  return error&&typeof error==='object'&&'code' in error?String(error.code??''):'';
}

function permissionFailure(error:unknown){
  return /^(42501|PGRST30[123])$/.test(errorCode(error))||/^(permission_denied|not_authorized)$/.test((error as {message?:string}|null)?.message??'');
}

function connectionFailure(error:unknown){
  return /^(08|57P0[123]|PGRST00)/.test(errorCode(error))||/fetch|network|timeout|timed? out|aborted|連線/i.test((error as {message?:string}|null)?.message??'');
}

export async function clearDeletedBatchSession(id:string):Promise<BatchResult>{
  try{
    await clearPreparedSchedule(id);
    return {status:'deleted'};
  }catch(error){
    return {status:'localFailed',message:friendlyError(error)};
  }
}

/** One confirmed UUID at a time. The final read and original delete RPC are separate transactions. */
export async function deleteBatchSession(target:Session,userId:string,isActive:()=>boolean,onCloudDeleted:(id:string)=>void):Promise<BatchResult>{
  const pending:BatchResult={status:'pending',stop:true,message:'工作頁面、登入或報到站權限已變更。'};
  const skip=(reason:string,stop=false):BatchResult=>({status:'skipped',message:reason,stop});
  const denied=()=>skip('無法確認報到站權限。',true);
  if(!isActive())return pending;
  try{
    const latest=await getSessionForBatchDelete(target.id);
    if(!isActive())return pending;
    if(!latest){
      const permissions=await getStaffPermissions(userId);
      if(!isActive())return pending;
      return canUsePage(permissions,'registration')?skip(targetProblem(target,null)):denied();
    }
    const problem=targetProblem(target,latest);
    if(problem)return skip(problem);

    const participants=await listParticipants(target.id);
    if(!isActive())return pending;
    const summary=cleanupSummary(participants);
    if(summary.inProgress)return skip('場次仍有檢查中的受檢者。');
    if(summary.checkedInIncomplete)return skip('場次仍有已報到未完成的受檢者。');

    const examinations=await listExaminations(participants.map(person=>person.id));
    if(!isActive())return pending;
    if(examinations.some(round=>round.status!=='completed'))return skip('場次仍有未完成的檢查輪次。');

    const rooms=await listRooms(target.id,latest.roomCount??null);
    if(!isActive())return pending;
    if(rooms.some(room=>room.status!=='idle'))return skip('場次仍有檢查中或暫時離開的診間。');

    const current=await getSessionForBatchDelete(target.id);
    if(!isActive())return pending;
    const permissions=await getStaffPermissions(userId);
    if(!isActive())return pending;
    if(!canUsePage(permissions,'registration'))return denied();
    const latestProblem=targetProblem(target,current);
    if(latestProblem)return skip(latestProblem);
    if(current?.roomCount!==latest.roomCount)return skip('診間數量已變更，請重新選取並確認。');
  }catch(error){
    if(!isActive())return pending;
    return skip(`無法確認場次作業狀態。${friendlyError(error)}`,permissionFailure(error)||connectionFailure(error));
  }

  try{
    await deleteSession(target.id);
  }catch(error){
    if(permissionFailure(error))return {status:'failed',message:friendlyError(error),stop:true};
    if(/^(22|23|P0001$)/.test(errorCode(error)))return {status:'failed',message:friendlyError(error)};
    return {status:'unknown',message:`請先確認雲端場次狀態。${friendlyError(error)}`,stop:true};
  }

  if(isActive())onCloudDeleted(target.id);
  return clearDeletedBatchSession(target.id);
}
