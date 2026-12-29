import type {Participant} from '../../types';

export function cleanupSummary(rows:Participant[]){
  const checkedIn=rows.filter(person=>person.status!=='未報到').length;
  const completed=rows.filter(person=>person.status==='已完成').length;
  return {
    total:rows.length,
    checkedIn,
    completed,
    incomplete:rows.length-completed,
    checkedInIncomplete:checkedIn-completed,
    inProgress:rows.filter(person=>person.status==='檢查中').length,
  };
}
