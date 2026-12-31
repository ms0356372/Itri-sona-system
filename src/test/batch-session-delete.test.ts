import {beforeEach,describe,expect,it,vi} from 'vitest';
import type {Participant,Session,StaffPermissions} from '../types';

const remote=vi.hoisted(()=>({session:vi.fn(),participants:vi.fn(),rounds:vi.fn(),rooms:vi.fn(),permissions:vi.fn(),remove:vi.fn(),local:vi.fn(),today:vi.fn()}));
vi.mock('../features/sessions/service',()=>({getSessionForBatchDelete:remote.session}));
vi.mock('../features/sessions/management',()=>({deleteSession:remote.remove}));
vi.mock('../features/auth/permissions',async original=>({...await original<typeof import('../features/auth/permissions')>(),getStaffPermissions:remote.permissions}));
vi.mock('../features/schedule/service',()=>({listParticipants:remote.participants}));
vi.mock('../features/examination/service',()=>({listExaminations:remote.rounds}));
vi.mock('../features/room/service',()=>({listRooms:remote.rooms}));
vi.mock('../features/roster/db',()=>({clearPreparedSchedule:remote.local}));
vi.mock('../lib/time',()=>({taiwanToday:remote.today}));

import {clearDeletedBatchSession,deleteBatchSession,isPastBatchTarget} from '../features/sessions/batchDelete';

const target:Session={id:'old-itri',companyName:'ITRI',sessionDate:'2026-10-06',status:'active',roomCount:4,workflowMode:'standard'};
const permission:StaffPermissions={userId:'staff',loginEmail:null,displayName:'',canRegistration:true,canConsole:false,canRoom:false,isActive:true};
const run=(guard=()=>true,cloud=vi.fn())=>deleteBatchSession(target,'staff',guard,cloud);

beforeEach(()=>{
  vi.resetAllMocks();
  remote.today.mockReturnValue('2026-10-07');
  remote.session.mockResolvedValue(target);
  remote.participants.mockResolvedValue([]);
  remote.rounds.mockResolvedValue([]);
  remote.rooms.mockResolvedValue([{status:'idle'}]);
  remote.permissions.mockResolvedValue(permission);
  remote.remove.mockResolvedValue(undefined);
  remote.local.mockResolvedValue(undefined);
});

describe('過去場次批次刪除',()=>{
  it('只接受台灣日期已過且未關閉的場次',()=>{
    expect(isPastBatchTarget(target,'2026-10-06')).toBe(false);
    expect(isPastBatchTarget(target,'2026-10-07')).toBe(true);
    expect(isPastBatchTarget({...target,status:'closing'},'2026-10-07')).toBe(false);
    expect(isPastBatchTarget({...target,status:'closed'},'2026-10-07')).toBe(false);
  });

  it('保持完整名單及輪次檢查，未報到排程與既有完成紀錄可以刪除',async()=>{
    remote.participants.mockResolvedValue([{id:'unregistered',status:'未報到'},{id:'done',status:'已完成'}]);
    remote.rounds.mockResolvedValue([{status:'completed'}]);
    const cloud=vi.fn();
    expect(await run(()=>true,cloud)).toEqual({status:'deleted'});
    expect(remote.rounds).toHaveBeenCalledWith(['unregistered','done']);
    expect(remote.permissions).toHaveBeenCalledWith('staff');
    expect(remote.session).toHaveBeenCalledTimes(2);
    expect(remote.remove).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(cloud).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(remote.local).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(remote.remove.mock.invocationCallOrder[0]).toBeLessThan(remote.local.mock.invocationCallOrder[0]);
  });

  it.each<Participant['status']>(['等候中','已叫號','上廁所','心電圖','先做其他','檢查中'])('保留有 %s 的場次',async status=>{
    remote.participants.mockResolvedValue([{status}]);
    expect(await run()).toMatchObject({status:'skipped',message:expect.stringContaining(status==='檢查中'?'檢查中':'已報到未完成')});
    expect(remote.remove).not.toHaveBeenCalled();
    expect(remote.local).not.toHaveBeenCalled();
  });

  it.each(['in_progress','away'])('即使名單完成，診間 %s 仍跳過',async status=>{
    remote.rooms.mockResolvedValue([{status}]);
    expect(await run()).toMatchObject({status:'skipped',message:expect.stringContaining('診間')});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it('有人員仍有未完成追加輪次時跳過',async()=>{
    remote.participants.mockResolvedValue([{id:'done',status:'已完成'}]);
    remote.rounds.mockResolvedValue([{status:'waiting'}]);
    expect(await run()).toMatchObject({status:'skipped',message:expect.stringContaining('輪次')});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it.each([null,{...target,status:'closing'},{...target,status:'closed'},{...target,sessionDate:'2026-10-07'},{...target,sessionDate:'2026-10-08'},{...target,companyName:'其他公司'}])('拒絕變更後或消失的目標 %#',async latest=>{
    remote.session.mockResolvedValueOnce(target).mockResolvedValueOnce(latest);
    expect(await run()).toMatchObject({status:'skipped'});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it('最後派送前重新檢查台灣日期',async()=>{
    remote.permissions.mockImplementation(async()=>{
      remote.today.mockReturnValue(target.sessionDate);
      return permission;
    });
    expect(await run()).toMatchObject({status:'skipped'});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it('資料不完整時跳過，網路狀態不明時停止後續操作',async()=>{
    remote.participants.mockRejectedValueOnce(new Error('無法確認雲端資料完整'));
    expect(await run()).toMatchObject({status:'skipped',stop:false});
    remote.participants.mockRejectedValueOnce(new Error('Failed to fetch'));
    expect(await run()).toMatchObject({status:'skipped',stop:true});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it('只具控制台及診間權限時停止，離開工作頁後捨棄遲到的檢查結果',async()=>{
    remote.permissions.mockResolvedValueOnce({...permission,canRegistration:false,canConsole:true,canRoom:true});
    expect(await run()).toMatchObject({status:'skipped',stop:true});
    let active=true;
    remote.participants.mockImplementationOnce(async()=>{active=false;return [];});
    expect(await run(()=>active)).toMatchObject({status:'pending',stop:true});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it('撤掉全部頁面權限時，場次讀取被 RLS 隱藏仍能辨識撤權並暫停',async()=>{
    remote.session.mockResolvedValue(null);
    remote.permissions.mockResolvedValue({...permission,canRegistration:false});
    expect(await run()).toMatchObject({status:'skipped',stop:true,message:'無法確認報到站權限。'});
    expect(remote.remove).not.toHaveBeenCalled();
  });

  it.each([
    [{code:'23503',message:'foreign key violation'},'failed',undefined],
    [{code:'42501',message:'permission_denied'},'failed',true],
    [new Error('Failed to fetch'),'unknown',true],
  ])('雲端錯誤不清除本機，區分明確失敗與結果不明',async(error,status,stop)=>{
    remote.remove.mockRejectedValueOnce(error);
    const result=await run();
    expect(result.status).toBe(status);
    expect(result.stop).toBe(stop);
    expect(remote.local).not.toHaveBeenCalled();
    expect(remote.remove).toHaveBeenCalledTimes(1);
  });

  it('已知雲端成功後本機失敗，只重試同一 UUID 的本機清除',async()=>{
    remote.local.mockRejectedValueOnce(new Error('IndexedDB transaction failed'));
    expect(await run()).toMatchObject({status:'localFailed'});
    expect(await clearDeletedBatchSession(target.id)).toMatchObject({status:'deleted'});
    expect(remote.local.mock.calls).toEqual([[target.id],[target.id]]);
    expect(remote.remove).toHaveBeenCalledTimes(1);
  });

  it('已派送的請求若確認成功，換帳號後只清除原 UUID 的本機資料',async()=>{
    let active=true;
    remote.remove.mockImplementationOnce(async()=>{active=false;});
    const publish=vi.fn();
    expect(await run(()=>active,publish)).toMatchObject({status:'deleted'});
    expect(publish).not.toHaveBeenCalled();
    expect(remote.local).toHaveBeenCalledExactlyOnceWith(target.id);
  });
});
