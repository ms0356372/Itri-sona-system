import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Session} from '../types';
import {taiwanToday} from '../lib/time';
import {groupSessionsByDate, searchSessions} from '../features/sessions/sessionDates';

const session = (id: string, sessionDate: string, companyName = id): Session => ({id, sessionDate, companyName, status: 'active'});
const ids = (rows: Session[]) => rows.map(row => row.id);

describe('場次日期分組與查找', () => {
  afterEach(() => vi.useRealTimers());

  it('依台灣午夜換日，台灣已是今日時不受 UTC 仍是前一天影響', () => {
    vi.useFakeTimers();
    const sessions = [session('a', '2026-10-07'), session('b', '2026-10-08')];
    vi.setSystemTime(new Date('2026-10-07T15:59:59Z'));
    expect(ids(groupSessionsByDate(sessions, taiwanToday()).today)).toEqual(['a']);
    vi.setSystemTime(new Date('2026-10-07T16:00:00Z'));
    expect(ids(groupSessionsByDate(sessions, taiwanToday()).today)).toEqual(['b']);
  });

  it('分組內日期由近到遠，同日順序與原陣列不變', () => {
    const sessions = Object.freeze([
      session('future-far','2026-11-01'), session('today-2','2026-10-07'), session('near-2','2026-10-08'),
      session('past-far','2026-10-01'), session('today-1','2026-10-07'), session('past-near','2026-10-06'), session('near-1','2026-10-08'),
    ]);
    const order = sessions.map(row => row.id);
    const {today, future, past} = groupSessionsByDate(sessions, '2026-10-07');
    expect(ids(today)).toEqual(['today-2','today-1']);
    expect(ids(future)).toEqual(['near-2','near-1','future-far']);
    expect(ids(past)).toEqual(['past-near','past-far']);
    expect(sessions.map(row => row.id)).toEqual(order);
  });

  it('支援中文、大小寫與空白，並與日期篩選取交集', () => {
    const sessions = [session('today','2026-10-07','甲方 ACME'), session('future','2026-10-08','乙方 Acme'), session('other','2026-10-08','第三公司')];
    const {future} = groupSessionsByDate(sessions,'2026-10-07');
    expect(ids(searchSessions(sessions,'  甲方 '))).toEqual(['today']);
    expect(ids(searchSessions(future,' cMe '))).toEqual(['future']);
    expect(ids(searchSessions(future,'  '))).toEqual(['future','other']);
    expect(searchSessions(future,'甲方')).toEqual([]);
    expect(sessions[0].companyName).toBe('甲方 ACME');
  });
});
