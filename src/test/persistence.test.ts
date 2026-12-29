import {beforeEach,describe,expect,it} from 'vitest';
import {clearPreparedSchedule,getCompanyMaster,getPreparedSchedule,replaceCompanyMaster,replacePreparedSchedule,rosterDb} from '../features/roster/db';
import {db,findHistoryByEmployeeNo} from '../features/history/db';
import type {PreparedPerson} from '../features/roster/types';

const prepared=(localId:string,employeeNo:string):PreparedPerson=>({localId,sequence:1,employeeNo,name:'測試人員',gender:'女',scheduleDate:'2026-09-24',slot:'07:30~08:00',item:'一般',extension:'',nationalId:'A123456789',originalActivity:'一般',dailyActivity:'一般',issues:[],confirmed:true});

describe('IndexedDB daily schedule lifecycle',()=>{
  beforeEach(async()=>{await rosterDb.preparedPeople.clear();await rosterDb.masterPeople.clear();await rosterDb.companySettings.clear();});
  it('restores a fully written schedule after state is discarded',async()=>{await replacePreparedSchedule('session-a',[prepared('a','00125')]);expect(await getPreparedSchedule('session-a')).toEqual([prepared('a','00125')]);});
  it('clears only the selected session and preserves company master data, history and room drafts',async()=>{
    const history={fingerprint:'fixture-session-cleanup',nationalId:'',employeeNo:'00125',name:'測試人員',year:2025,date:'2025-01-01',type:'腹部超音波',values:{整體結果:'虛構結果'},sourceFile:'fixture.xlsx'} as const;
    const draft={participantId:'fixture-person',roomId:'診間 1',startedAt:null,items:['腹部超音波']};
    const historyId=await db.history.add(history);
    await db.drafts.put(draft);
    try{
      await replaceCompanyMaster('測試公司',[{companyName:'測試公司',companyKey:'測試公司',employeeNo:'00125',name:'測試人員',nationalId:'A123456789',gender:'女',originalActivity:'一般',item:'一般',extension:'',updatedAt:'2026-09-24T00:00:00Z'}]);
      await replacePreparedSchedule('session-a',[prepared('a','00125')]);
      await replacePreparedSchedule('session-b',[prepared('b','00126')]);
      await clearPreparedSchedule('session-a');
      expect(await getPreparedSchedule('session-a')).toEqual([]);
      expect(await getPreparedSchedule('session-b')).toHaveLength(1);
      expect(await getCompanyMaster('測試公司')).toHaveLength(1);
      expect(await findHistoryByEmployeeNo(history.employeeNo)).toEqual([{...history,id:historyId}]);
      expect(await db.drafts.get(draft.participantId)).toEqual(draft);
    }finally{
      await db.history.delete(historyId);
      await db.drafts.delete(draft.participantId);
    }
  });
});
