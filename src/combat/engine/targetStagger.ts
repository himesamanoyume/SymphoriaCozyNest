import { endsAt } from './events';
import type { AxisLedgerRow } from '../../logic/axis';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import { petTechniques } from '../../logic/team';
import { paidHits, type SupportPlan } from '../optimizer/supportPlan';
import { replayCasts } from '../rules/preparation';
import { isDerivedHeavy } from '../rules/derivedHeavy';
import { petStates } from '../rules/petStates';
import { techniqueHits } from '../rules/petHits';
import { actionOf } from './casts';
import { isSummonHit } from '../formulas/summons';
import { hasTargetSet, targetSet } from '../rules/equipment';
import { valuesFor } from '../rules/values';
import { earthResonance } from '../rules/marks';

export interface TargetStagger {
  member: number;
  source: string;
  label: string;
  element?: string;
  seconds: number;
  percent: number;
  /** 每一层的命中位置；0 表示准备期。多目标不为同一目标重复叠层。 */
  rows: number[];
  /** 地共鸣按每次付款记录独立区间，其他效果记录刷新后的层数。 */
  windows?: { start: number; end: number; stacks: number; row: number; member: number }[];
}

/** 敌方「架势被破坏效率」与角色面板 222、破架势后的增伤分账。只在选定轴上追踪，
 * 不据此预判何时破坏架势。不同来源叠加口径未知，按来源分列；同一奇波组只留最高档。 */
export function targetStagger(input: Pick<TeamSolveInput, 'mainIndex' | 'petMap'> & Partial<Pick<TeamSolveInput, 'data' | 'preparation'>>, team: TeamMemberState[],
  plan: SupportPlan | undefined, axis: { rows: Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'resources' | 'time'>[] }, breakable?: boolean) {
  const effects = new Map<string, TargetStagger>();
  if (breakable === false || !axis.rows.length) return [];
  for (const [member, m] of team.entries()) {
    if (!m.heroId || !m.pet) continue;
    const pet = input.petMap[m.pet], skill = petTechniques(pet, m.petBuild?.level)[0];
    const state = skill && petStates[skill.id];
    if (state?.target !== 'enemy' || !techniqueHits(skill, undefined, input.preparation?.petFacts?.[m.pet])) continue;
    const key = `pet:${state.element ?? '*'}`;
    if ((effects.get(key)?.percent ?? 0) >= state.percent) continue;
    effects.set(key, { member, source: skill.id, label: `${pet.name} · ${state.trigger === 'slam' ? '砸地' : '特技'}命中`,
      element: state.element, seconds: state.seconds, percent: state.percent, rows: [0] });
  }
  const timed = axis.rows[0].time !== undefined;
  let time = 0;
  function apply(key: string, source: string, member: number, row: number, label: string, percent: number, seconds: number, hits = 1, max = 1) {
    const effect: TargetStagger = effects.get(key) ?? { member, source, label, percent, seconds, rows: [] };
    for (let i = 0; i < hits && effect.rows.length < max; i++) effect.rows.push(row);
    if (timed) {
      const windows = effect.windows ??= [], last = windows[windows.length - 1];
      const before = last && last.end > time ? last.stacks : 0;
      windows.push({ start: time, end: endsAt(time,seconds), stacks: Math.min(max, before + hits), row, member });
    }
    effects.set(key, effect);
  }
  if (timed) for (const effect of effects.values()) {
    effect.windows = [{ start: 0, end: effect.seconds, stacks: 1, row: 0, member: effect.member }];
  }
  function heavy(member: number, row: number) {
    apply('10700361', '10700361', member, row, '阿比 · 重击命中', 30, 24);
  }
  const earthPayments:number[][]=[];
  function earth(member:number,row:number,count:number) {
    const {name,percent,seconds,max}=earthResonance;
    if(count<=0)return;
    const key='earthResonance';
    const effect:TargetStagger=effects.get(key)??{source:key,member,label:`${name} · 实付地印记`,percent,seconds,rows:[]};
    if(timed){
      const windows=effect.windows??=[];
      const oldest=windows[windows.length-max];
      if(oldest&&oldest.end>time)oldest.end=time;
      windows.push({start:time,end:endsAt(time,seconds),stacks:count,row,member});
    }
    earthPayments.push(Array<number>(count).fill(row));
    if(earthPayments.length>max)earthPayments.shift();
    effect.rows=earthPayments.flat();
    effects.set(key,effect);
  }
  function overload(member: number, row: number, hits: number) {
    if (team[member].grade < 4 || !hits) return;
    apply('112001:4', '112001:4', member, row, '姬瑟贝露 · 四定弦超限命中', 6, 24, hits, 3);
  }
  const wearers = new Set(team.flatMap((actor, i) => input.data && actor.heroId && hasTargetSet(input.data, actor) ? [i] : []));
  function gear(member: number, row: number) {
    apply(targetSet, targetSet, member, row, `${member === input.mainIndex ? '主控' : `队友${member}`} · 隙间锐影`, valuesFor(targetSet, 4)[0] / 100, 30);
  }
  for (const step of plan?.steps ?? []) {
    for(const p of step.paid)if(p.element==='地')earth(step.member,0,p.count);
    if (wearers.has(step.member) && !step.chase) {
      // 兰香子和璐璐卡星鸣由召唤物命中；枫糖首段只施放。补弹、普通攻击和追击不能代替重击。
      const echoHit = step.skill.endsWith('12') && !['10101412', '10800212', '19900812'].includes(step.skill);
      const heavyHit = step.extension && step.extension !== 'reload' && replayCasts([], [step])[0]?.kind === '重击';
      if (echoHit || step.extension === 'mapleFollow' || heavyHit) gear(step.member, 0);
    }
    if (step.skill === '10700301' && isDerivedHeavy(step)) heavy(step.member, 0);
    if (step.skill === '11200113' || (step.skill === '11200101' && isDerivedHeavy(step))) {
      for (const payment of step.paid) overload(step.member, 0, paidHits(step, payment));
    }
  }
  const main = input.mainIndex, hero = team[main].heroId;
  for (const [i, entry] of axis.rows.entries()) {
    time = entry.time ?? 0;
    const d = entry.component, row = (entry.parent ?? i) + 1;
    if (entry.skipped || !d.hits || d.castOnly) continue;
    if(d.mark&&d.element==='地')earth(main,row,entry.resources?.paid.地??0);
    if (d.secondary || isSummonHit(d)) continue;
    if (wearers.has(main) && d.type === 'normal' && ['星鸣技', '重击'].includes(actionOf(d))) gear(main, row);
    if (hero === '107003' && d.type === 'normal' && actionOf(d) === '重击') heavy(main, row);
    if (hero === '112001' && d.type === 'overload' && entry.resources?.paid[d.element]) overload(main, row, d.hits);
  }
  return [...effects.values()];
}
