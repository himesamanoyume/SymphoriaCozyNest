import type { DamageComponent } from '../../logic/skills';
import { isSummonHit } from '../formulas/summons';
import { applyBonuses, type StatBundle, type StatsResult } from '../../logic/stats';
import type { Snapshot } from './timeline';
import type { AxisSource } from '../rules/axisEffects';
import { valuesFor } from '../rules/values';
import { criticalRules } from '../rules/gear';

export interface HitGroup { component: DamageComponent; snapshot: Snapshot; probability: number }

interface Branch { counts: number[]; probability: number; ends?: number[] }
export interface CriticalState { branches:Branch[]; now?:number }
export interface CriticalBonus {
  source: AxisSource;
  maximum: number;
  attrs: string[];
  values: readonly number[];
  action?: string;
  inactive?: boolean;
}

/** 普通暴击触发效果：用同一个暴击事件更新所有关联状态，不将多个效果独立掷骰。
 * 无时间戳时延续未过期假设。目标数不额外产生施放或独立的暴击抽样。
 * 叠层奖励均不改变自身暴击率；装备、状态带来的基础暴击率仍取逐击快照。 */
export function criticalBranches(stats: StatsResult, sources: AxisSource[], damageOnly = false, restore?:CriticalState, bonus?:CriticalBonus) {
  const rules:CriticalBonus[] = sources.map(source => ({ ...criticalRules[source.id], source, values: valuesFor(source.id, source.level) }));
  if (bonus) rules.push(bonus);
  let branches: Branch[] = restore?.branches ?? [{ counts: rules.map(() => 0), probability: 1 }];
  const panels = new WeakMap<Snapshot, Map<string, Snapshot>>();
  function snapshotFor(base: Snapshot, counts: number[]) {
    if (!counts.some(Boolean)) return base;
    const cache = panels.get(base) ?? new Map<string, Snapshot>();
    panels.set(base, cache);
    const key = counts.join(':');
    const known = cache.get(key);
    if (known) return known;
    const bonuses: StatBundle[] = [...base.bonuses];
    for (const [i, rule] of rules.entries()) {
      if (!counts[i]) continue;
      bonuses.push({ name: `${rule.source.label} · ${counts[i]}层`, detail: rule.source.text, white: false, sourceId: rule.source.id, stacks: counts[i],
        attributes: Object.fromEntries(rule.attrs.map((attr, slot) => [attr, rule.values[slot] * counts[i]])) });
    }
    const result = { ...base, bonuses, panel: applyBonuses(stats, bonuses, damageOnly) };
    cache.set(key, result);
    return result;
  }
  // 同组叠层暴击共享刷新，满层再次暴击也需要延长该分支的期限。
  let now: number | undefined=restore?.now;
  function accumulate(next: Map<string, Branch>, counts: number[], probability: number, ends?: number[]) {
    if (!probability) return;
    const key = ends ? `${counts.join(':')}@${ends.join(':')}` : counts.join(':');
    const branch = next.get(key);
    if (branch) branch.probability += probability;
    else next.set(key, { counts, probability, ends });
  }
  function advanceTime(time: number) {
    if (time === now) return;
    now = time;
    if (!branches.some(b => b.ends?.some(end => end && end <= time))) return;
    const next = new Map<string, Branch>();
    for (const b of branches) {
      const ends = b.ends?.map(end => end <= time ? 0 : end);
      accumulate(next, b.counts.map((count, i) => ends?.[i] ? count : 0), b.probability, ends?.some(Boolean) ? ends : undefined);
    }
    branches = [...next.values()];
  }
  function advance(chance: number, active: boolean[]) {
    const next = new Map<string, Branch>();
    for (const { counts, probability, ends } of branches) {
      accumulate(next, counts, probability * (1 - chance), ends);
      accumulate(next, counts.map((n, i) => Math.min(rules[i].maximum, n + Number(active[i]))), probability * chance,
        now === undefined ? undefined : rules.map((_, i) => active[i] ? now! + 15 : ends?.[i] ?? 0));
    }
    branches = [...next.values()];
  }
  function split({ component, snapshot }: HitGroup): HitGroup[] {
    const summon = isSummonHit(component);
    const active = rules.map(r => !r.inactive && (!r.action || component.category === r.action));
    const chance = !summon && component.canCrit && component.type === 'normal' && active.some(Boolean)
      ? Math.max(0, Math.min(1, (snapshot.panel['7'] ?? 0) / 1e4)) : 0;
    const result: HitGroup[] = [];
    for (let i = 0; i < component.hits; i++) {
      const changes = chance > 0 && branches.some(b => b.counts.some((n, j) => active[j] && (n < rules[j].maximum
        || (now !== undefined && b.ends?.[j] !== now + 15))));
      const hits = changes ? 1 : component.hits - i;
      const part = hits === component.hits ? component : { ...component, hits };
      for (const branch of branches) result.push({ component: part, probability: branch.probability,
        snapshot: snapshotFor(snapshot, branch.counts) });
      if (!changes) break;
      advance(chance, active);
    }
    return result;
  }
  // advance 和 advanceTime 总是新建下一份分布，搜索分支可以共享上一击的不可变结果。
  return { split, advanceTime, save:():CriticalState=>({branches,now}), final: (base: Snapshot) => branches.length === 1 ? snapshotFor(base, branches[0].counts) : base };
}
