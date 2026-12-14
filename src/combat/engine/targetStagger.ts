import type { AxisLedgerRow } from '../../logic/axis';
import type { TeamMemberState, TeamSolveInput } from '../../logic/teamSolve';
import { petTechniques } from '../../logic/team';
import type { SupportPlan } from '../optimizer/supportPlan';
import { isDerivedHeavy } from '../rules/derivedHeavy';
import { petStates } from '../rules/petStates';
import { techniqueHits } from '../rules/petHits';
import { actionOf } from './casts';
import { isSummonHit } from '../formulas/summons';

export interface TargetStagger {
  member: number;
  source: string;
  label: string;
  element?: string;
  seconds: number;
  percent: number;
  /** 每一层的命中位置；0 表示准备期。多目标不为同一目标重复叠层。 */
  rows: number[];
}

/** 敌方「架势被破坏效率」与角色面板 222、破架势后的增伤分账。只在选定轴上追踪，
 * 不据此预判何时破坏架势。不同来源叠加口径未知，按来源分列；同一奇波组只留最高档。 */
export function targetStagger(input: Pick<TeamSolveInput, 'mainIndex' | 'petMap'>, team: TeamMemberState[],
  plan: SupportPlan | undefined, axis: { rows: Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'resources'>[] }, breakable?: boolean) {
  const effects = new Map<string, TargetStagger>();
  if (breakable === false || !axis.rows.length) return [];
  for (const [member, m] of team.entries()) {
    if (!m.heroId || !m.pet) continue;
    const pet = input.petMap[m.pet], skill = petTechniques(pet)[0];
    const state = skill && petStates[skill.id];
    if (state?.target !== 'enemy' || !techniqueHits(skill)) continue;
    const key = `pet:${state.element ?? '*'}`;
    if ((effects.get(key)?.percent ?? 0) >= state.percent) continue;
    effects.set(key, { member, source: skill.id, label: `${pet.name} · ${state.trigger === 'slam' ? '砸地' : '特技'}命中`,
      element: state.element, seconds: state.seconds, percent: state.percent, rows: [0] });
  }
  function heavy(member: number, row: number) {
    if (!effects.has('10700361')) effects.set('10700361', { member, source: '10700361', label: '阿比 · 重击命中',
      percent: 30, seconds: 24, rows: [row] });
  }
  function overload(member: number, row: number, hits: number) {
    if (team[member].grade < 4 || !hits) return;
    const effect = effects.get('112001:4') ?? { member, source: '112001:4', label: '姬瑟贝露 · 四定弦超限命中',
      percent: 6, seconds: 24, rows: [] as number[] };
    for (let i = 0; i < hits && effect.rows.length < 3; i++) effect.rows.push(row);
    effects.set(effect.source, effect);
  }
  for (const step of plan?.steps ?? []) {
    if (step.skill === '10700301' && isDerivedHeavy(step)) heavy(step.member, 0);
    if (step.skill === '11200113' || (step.skill === '11200101' && isDerivedHeavy(step))) {
      for (const payment of step.paid) overload(step.member, 0, payment.count);
    }
  }
  const main = input.mainIndex, hero = team[main].heroId;
  if (hero === '107003' || hero === '112001') for (const [i, entry] of axis.rows.entries()) {
    const d = entry.component, row = (entry.parent ?? i) + 1;
    if (entry.skipped || !d.hits || d.castOnly || d.secondary || isSummonHit(d)) continue;
    if (hero === '107003' && d.type === 'normal' && actionOf(d) === '重击') heavy(main, row);
    if (hero === '112001' && d.type === 'overload' && entry.resources?.paid[d.element]) overload(main, row, d.hits);
  }
  return [...effects.values()];
}
