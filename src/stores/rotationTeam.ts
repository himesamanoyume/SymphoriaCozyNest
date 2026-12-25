import type { TeamMemberState } from '../combat/contracts';

const KEY = 'symphoria.rotationTeam.v1';

export function loadSharedTeam(): TeamMemberState[] | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value) || value.length !== 3) return null;
    if (!value.every(member => member && typeof member === 'object' && typeof (member as TeamMemberState).heroId === 'string')) return null;
    return value as TeamMemberState[];
  } catch {
    return null;
  }
}

export function saveSharedTeam(team: TeamMemberState[] | null): void {
  if (!team) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(team));
  } catch {
    /* 禁用存储时只保留当前页面状态 */
  }
}
