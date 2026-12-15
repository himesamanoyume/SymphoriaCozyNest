import type { SupportPlan } from '../optimizer/supportPlan';
import type { ResourceChange } from '../engine/resources';
import type { EffectProgram } from './axisEffects';

export interface CoffinSource { member: number; grade: number; stage: number; leaveHit?: boolean }
export interface SupportImpact {
  source: CoffinSource;
  time: number;
  round: number;
  receipt?: ResourceChange;
}

/** 准备只排入一次入场，按步骤重建召唤和升级。第三型才有冲击；支援直伤不参加主控排名。 */
export function inheritedCoffin(plan: SupportPlan, team: readonly { heroId: string; grade: number }[]): CoffinSource | undefined {
  let source: CoffinSource | undefined;
  for (const { member, skill } of plan.steps ?? []) {
    if (team[member]?.heroId !== '101014') continue;
    const grade = team[member].grade;
    if (!source) {
      if (skill === '10101412' || skill === '10101413') source = { member, grade, stage: skill === '10101413' ? 3 : grade >= 4 ? 2 : 1 };
    } else if (member === source.member && ['10101412', '10101413', '10101422'].includes(skill)) {
      source.stage = Math.min(3, source.stage + (skill === '10101413' ? 2 : 1));
      if (skill === '10101422') source.leaveHit = true;
    }
  }
  return source;
}

/** 仅在计时轴中推进到当前事件。二定弦召唤时已经施放第一次冲击，首轮周期即为偶数次。 */
export function supportImpacts(source: CoffinSource) {
  let round = 0;
  return (until: number, gain: () => ResourceChange) => {
    let impacts: SupportImpact[] | undefined;
    while (round < 6 && (round + 1) * 3 <= until) {
      round++;
      const even = (round + Number(source.grade >= 2)) % 2 === 0;
      (impacts ??= []).push({ source, time: round * 3, round, receipt: even ? gain() : undefined });
    }
    return impacts;
  };
}

export function shadowProgram({ member, leaveHit }: CoffinSource): EffectProgram {
  const status = `transfer:${member}:101014:6`;
  const source = { member, id: 'grade:101014:6', level: 6, label: `队友${member} · 兰香子 · 六定弦`,
    text: '离场魂影按一层，第三型木棺每轮按三道魂影全中估算，敌方减防每层4%，最多3层，刷新24秒。' };
  const grant = { id: status, max: 3, mode: 'replace' as const, seconds: 24 };
  const program: EffectProgram = { bonuses: [{ status, source, defenseReduction: 4 }], triggers: [{ id: status,
    on: { kind: 'soulShadow', actor: 'party' }, actions: [{ grant, amount: 3 }] }] };
  if (leaveHit) program.triggers.push({ id: `${status}:leave`, on: { kind: 'enter', actor: 'main' }, actions: [{ grant, amount: 1 }] });
  return program;
}

export function impactText(impact: SupportImpact) {
  const { source, time, round, receipt } = impact;
  const gain = receipt ? receipt.gained.冰 ? '冰印记到账1枚' : '冰印记已满，溢出1枚' : '未到产印次数';
  return `${time}秒 · 队友${source.member}兰香子木棺第${round}轮冲击：${gain}${source.grade >= 1 ? '，全队恢复2点星决蓄能' : ''}，支援伤害不计分。`;
}
