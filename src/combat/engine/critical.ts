import { endsAt } from './events';
import { criticalChance, roundExpectation } from '../../logic/damage';
import type { DamageComponent } from '../../logic/skills';
import { isSummonHit } from '../formulas/summons';
import { applyBonuses, type StatBundle, type StatsResult } from '../../logic/stats';
import type { Snapshot } from './timeline';
import type { AxisSource } from '../rules/axisEffects';
import { valuesFor } from '../rules/values';
import { criticalRules } from '../rules/gear';

export interface HitGroup { component: DamageComponent; snapshot: Snapshot; probability: number; branchCount?:number }

/** 每次分裂有明确的分支数。压缩的连续命中共用一套分布，不靠浮点概率和猜测分界。 */
export function settleHits(groups:readonly HitGroup[],values:readonly number[],offset=0) {
  let damage=0;
  for(let i=0;i<groups.length;){
    const {branchCount=1,component}=groups[i];
    if(branchCount===1){damage+=values[offset+i++];continue;}
    const end=i+branchCount,hits=component.hits;
    let expected=0;
    for(;i<end;i++)expected+=values[offset+i]/hits*groups[i].probability;
    damage+=roundExpectation(expected)*hits;
  }
  return damage;
}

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

export function gearCriticalBonuses(sources:AxisSource[]):CriticalBonus[] {
  return sources.map(source=>({...criticalRules[source.id],source,values:valuesFor(source.id,source.level)}));
}

/** 多个限时效果共用一次暴击；相同层数但到期或冷却不同的分支不能提前合并。 */
export function splitCritical<T>(prior:readonly {state:T;probability:number}[],chance:(state:T)=>number,
  onCritical:(state:T)=>T,key:(state:T)=>string,limit=256,onApproximate?:(size:number)=>void,groupKey?:(state:T)=>string) {
  const next=new Map<string,{state:T;probability:number}>();
  function add(state:T,probability:number) {
    if(!probability)return;
    const id=key(state),known=next.get(id);
    if(known)known.probability+=probability;
    else next.set(id,{state,probability});
  }
  for(const branch of prior) {
    const p=chance(branch.state);
    add(branch.state,branch.probability*(1-p));
    if(p)add(onCritical(branch.state),branch.probability*p);
  }
  if(next.size<=limit)return [...next.values()];
  onApproximate?.(next.size);
  // 交替排列的未暴击/暴击分支若直接等距取样，50% 时可能整批只剩未暴击。
  // 先按当前层数分层，容量足够时保留各层的全部概率，只近似层内不同的到期/冷却历史。
  type Entry={state:T;probability:number};
  const groups=new Map<string,{rows:Entry[];mass:number}>();
  for(const row of next.values()) {
    const id=groupKey?.(row.state)??'';
    const group=groups.get(id)??{rows:[],mass:0};
    group.rows.push(row);group.mass+=row.probability;groups.set(id,group);
  }
  const result:Entry[]=[];
  function sample(rows:Entry[],mass:number,count:number) {
    if(count>=rows.length){result.push(...rows);return;}
    let total=0,used=0;
    for(const {state,probability} of rows) {
      total+=probability;
      const n=Math.round(total/mass*count)-used;
      if(n)result.push({state,probability:n*mass/count});
      used+=n;
    }
  }
  const strata=[...groups.values()];
  if(strata.length>limit)sample(strata.flatMap(g=>g.rows),strata.reduce((n,g)=>n+g.mass,0),limit);
  else {
    const slots=strata.map(()=>1);
    for(let i=strata.length;i<limit;i++) {
      let best=-1,weight=-1;
      for(const [k,g] of strata.entries())if(slots[k]<g.rows.length&&g.mass/slots[k]>weight){best=k;weight=g.mass/slots[k];}
      slots[best]++;
    }
    strata.forEach((g,i)=>sample(g.rows,g.mass,slots[i]));
  }
  return result;
}

/** 普通暴击触发效果：用同一个暴击事件更新所有关联状态，不将多个效果独立掷骰。
 * 无时间戳时延续未过期假设。目标数不额外产生施放或独立的暴击抽样。
 * 叠层奖励均不改变自身暴击率；装备、状态带来的基础暴击率仍取逐击快照。 */
export function criticalBranches(stats: StatsResult, sources: AxisSource[], damageOnly = false, restore?:CriticalState, bonus?:CriticalBonus) {
  const rules=gearCriticalBonuses(sources);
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
        now === undefined ? undefined : rules.map((_, i) => active[i] ? endsAt(now!,15) : ends?.[i] ?? 0));
    }
    branches = [...next.values()];
  }
  function split({ component, snapshot }: HitGroup): HitGroup[] {
    const summon = isSummonHit(component);
    const active = rules.map(r => !r.inactive && (!r.action || component.category === r.action));
    const chance = !summon && component.canCrit && component.type === 'normal' && active.some(Boolean)
      ? criticalChance(snapshot.panel['7'] ?? 0) : 0;
    const result: HitGroup[] = [];
    for (let i = 0; i < component.hits; i++) {
      const changes = chance > 0 && branches.some(b => b.counts.some((n, j) => active[j] && (n < rules[j].maximum
        || (now !== undefined && b.ends?.[j] !== endsAt(now,15)))));
      const hits = changes ? 1 : component.hits - i;
      const part = hits === component.hits ? component : { ...component, hits };
      for (const branch of branches) result.push({ component: part, probability: branch.probability, branchCount:branches.length,
        snapshot: snapshotFor(snapshot, branch.counts) });
      if (!changes) break;
      advance(chance, active);
    }
    return result;
  }
  // advance 和 advanceTime 总是新建下一份分布，搜索分支可以共享上一击的不可变结果。
  return { split, advanceTime, save:():CriticalState=>({branches,now}), final: (base: Snapshot) => branches.length === 1 ? snapshotFor(base, branches[0].counts) : base };
}
