import type {Session} from '../../types';

export const sessionDateLabels = {today: '今日場次', future: '未來場次', past: '過去場次'} as const;
export type SessionDateGroup = keyof typeof sessionDateLabels;
export const sessionDateGroups: SessionDateGroup[] = ['today', 'future', 'past'];

export function groupSessionsByDate(sessions: readonly Session[], today: string) {
  const groups: Record<SessionDateGroup, Session[]> = {today: [], future: [], past: []};
  for (const session of sessions) {
    const date = session.sessionDate;
    groups[date === today ? 'today' : date > today ? 'future' : 'past'].push(session);
  }
  groups.future.sort((a, b) => a.sessionDate.localeCompare(b.sessionDate));
  groups.past.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
  return groups;
}

export function searchSessions(sessions: readonly Session[], query: string) {
  const term = query.trim().toLowerCase();
  return sessions.filter(session => session.companyName.toLowerCase().includes(term));
}

export function defaultWorkSession(sessions: readonly Session[], today: string) {
  const eligible = sessions.filter(session => session.status === 'active' && session.sessionDate === today);
  return eligible.length === 1 ? eligible[0] : null;
}
