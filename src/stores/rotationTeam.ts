import type { TeamMemberState } from '../combat/contracts';

/** 毕业搭配与排轴模拟的角色/奇波配置各自独立保存；顶部定弦等全局配置另有独立 store。 */
export type TeamConfigScope = 'builds' | 'rotation';

const KEYS: Record<TeamConfigScope, string> = {
  builds: 'symphoria.buildTeam.v1',
  rotation: 'symphoria.rotationTeam.v2',
};

export function loadTeamConfig(scope: TeamConfigScope): TeamMemberState[] | null {
  try {
    const raw = localStorage.getItem(KEYS[scope]);
    if (!raw) return null;
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value) || value.length !== 3) return null;
    if (!value.every(member => member && typeof member === 'object' && typeof (member as TeamMemberState).heroId === 'string')) return null;
    return value as TeamMemberState[];
  } catch {
    return null;
  }
}

export function saveTeamConfig(scope: TeamConfigScope, team: TeamMemberState[] | null): void {
  if (!team) return;
  try {
    localStorage.setItem(KEYS[scope], JSON.stringify(team));
  } catch {
    /* 禁用存储时只保留当前页面状态 */
  }
}
