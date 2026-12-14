import type { PlannedCast } from '../../logic/team';
import type { SupportAction, SupportPlan, SupportStep } from '../optimizer/supportPlan';

/** 只描述实际排入准备期的操作。未指定时按一次星鸣后的连按窗口、育树之风所需的最少拾取数推荐。
 * 对照回放可显式给 0；不根据「技能存在」预付层数，也不在时间未知时重复刷窗口。 */
export interface PreparationPolicy {
  pickups?: number;
  chases?: number;
}
export interface SeedReceipt {
  item: '灵木之种' | '蝶生之种';
  generated: number;
  picked: number;
  energy: number;
  heals: number;
}
const budget = (value: number | undefined, max: number) => value === undefined ? max
  : Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : 0;

/** 米砂星鸣命中生成普通种子；星决额外生成的两类种子都不占普通种子的六个位置。 */
export function preparation(member: number, grade: number, policy: PreparationPolicy, chaseText: string) {
  let remaining = policy.pickups === undefined ? 4 : budget(policy.pickups, 10);
  const chain = budget(policy.chases, 3);
  function seeds(item: SeedReceipt['item'], generated: number): SeedReceipt {
    const picked = Math.min(remaining, generated);
    remaining -= picked;
    return { item, generated, picked, energy: item === '灵木之种' ? picked * (grade >= 6 ? 2 : 1) : 0,
      heals: item === '蝶生之种' ? picked : 0 };
  }
  return (cast: PlannedCast, action: SupportAction): SupportAction[] => {
    const source = action.cast;
    if (!source) return [action];
    if (cast.id === '10700212' && cast.text.includes('生成4个「灵木之种」')) {
      return [{ ...action, cast: { ...source, seeds: [seeds('灵木之种', 4)] } }];
    }
    if (cast.id === '10700213' && cast.text.includes('生成各3个「蝶生之种」与「灵木之种」')) {
      return [{ ...action, cast: { ...source, seeds: [seeds('蝶生之种', 3), seeds('灵木之种', 3)] } }];
    }
    if (cast.id !== '11100112' || !cast.text.includes('命中后2秒内连按攻击键') || !cast.text.includes('连续触发3次')) return [action];
    const canSpend = chaseText.includes('追击第二段或第三段命中敌方时，可消耗1枚风印记或1枚雷印记');
    const actions = [action];
    for (let stage = 1; stage <= chain; stage++) {
      actions.push({ cast: { member, skill: '11100101', chase: stage }, gains: {},
        choice: stage > 1 && canSpend ? { member, skill: '11100101', options: { 风: 1, 雷: 1 } } : undefined });
    }
    return actions;
  };
}

export function pickupFacts(steps: readonly SupportStep[]) {
  const picked: Record<string, number> = {};
  let energy = 0, heals = 0;
  for (const step of steps) for (const seed of step.seeds ?? []) {
    if (!seed.picked) continue;
    picked[seed.item] = (picked[seed.item] ?? 0) + seed.picked;
    energy += seed.energy;
    heals += seed.heals;
  }
  return { picked, energy, heals };
}

/** 当前目标不计队友直伤，未赋予额外时间成本。把推荐所需的操作说清楚，而非称为自动触发。 */
export function preparationNotes(plan: SupportPlan): string[] {
  const notes: string[] = [];
  for (const step of plan.steps ?? []) {
    for (const seed of step.seeds ?? []) if (seed.picked) {
      const source = step.skill === '10700212' ? '星鸣命中' : '星决施放';
      notes.push(`米砂${source}后拾取${seed.picked}颗${seed.item}。`);
    }
    if (step.chase === 1) {
      const count = plan.steps!.filter(s => s.member === step.member && s.chase).length;
      notes.push(`法兰塔星鸣命中后2秒内连按，接${count}段追击。`);
    }
  }
  return notes;
}
