import type { prepareAxis } from '../../logic/axis';
import type { TeamMods } from '../../logic/damage';
import { applyBonuses, type StatsResult, type StatBundle } from '../../logic/stats';
import type { DamageComponent } from '../../logic/skills';
import { compileAxisEffects, type EffectProgram } from '../rules/axisEffects';
import { createBattle, type Trace } from './events';

export interface Snapshot {
  panel: Record<string, number>;
  mods: TeamMods;
  bonuses: StatBundle[];
  overloadDamage: number;
}

export interface TimelineOptions {
  hurt?: boolean;
  dodge?: boolean;
  trace?: (entry: Trace) => void;
}

/** v1 没有施放 ID。连续同块的不同命中段归为一次施放，重复段开启下一次；召唤物与印记不能冒充主控施放。 */
export function castSequence(components: readonly DamageComponent[]) {
  let cast = 0, previous = '';
  const parts = new Set<string>();
  return components.map(component => {
    const summon = component.nativeSkillId?.startsWith('48') || component.nativeAction === '露米' || component.name === '露米';
    if (summon || component.mark || component.markParent || component.name === '绽放') return { cast, start: false, summon };
    const group = component.block ?? component.key;
    const start = previous !== group || parts.has(component.key) || component.category === '普攻';
    if (start) { cast++; parts.clear(); }
    parts.add(component.key);
    previous = group;
    return { cast, start, summon: false };
  });
}

/** 一条轴的事件顺序与装备无关；求解器可复用同一个消费计划和规则集的增量。 */
export function compileTimeline(plan: ReturnType<typeof prepareAxis>, program: EffectProgram, options: TimelineOptions = {}) {
  const battle = createBattle(program.triggers, options.trace);
  const casts = castSequence(plan.rows.map(r => r.component));
  const actor = 'main';
  battle.dispatch({ kind: 'enter', actor });
  if (options.hurt) battle.dispatch({ kind: 'hurt', actor });
  if (options.dodge) battle.dispatch({ kind: 'dodge', actor });
  let previous = -1;
  let snapshot: Pick<Snapshot, 'bonuses' | 'overloadDamage'>;
  function current() {
    if (previous === battle.revision) return snapshot;
    previous = battle.revision;
    const bonuses: StatBundle[] = [];
    let overloadDamage = 0;
    for (const effect of program.bonuses) {
      const count = battle.stacks(effect.status);
      const multiplier = effect.threshold ? Number(count >= effect.threshold) : count;
      if (!multiplier) continue;
      if (effect.overloadDamage) overloadDamage += multiplier * effect.overloadDamage;
      if (effect.attributes) bonuses.push({
        name: `${effect.source.label} · ${count}层`, detail: effect.source.text, white: false,
        attributes: Object.fromEntries(Object.entries(effect.attributes).map(([id, amount]) => [id, amount * multiplier])),
      });
    }
    snapshot = { bonuses, overloadDamage };
    return snapshot;
  }
  let hitId = 0;
  const rows = plan.rows.map((row, index) => {
    const { cast, start, summon } = casts[index];
    const { component, resources } = row;
    const action = component.nativeElementId === 107001285 ? '绽放' : component.category;
    if (start) battle.dispatch({ kind: 'cast', actor, cast, action });
    // 保持编辑行稳定。仅在一次多击动作中状态发生变化时拆开伤害请求。
    const parts: { component: DamageComponent; state: ReturnType<typeof current> }[] = [];
    if (!row.skipped) {
      let state = current(), first = 1;
      for (let hit = 1; hit <= component.hits; hit++) {
        battle.dispatch({ kind: 'hit', actor: summon ? 'summon' : actor, cast, hit: ++hitId, action,
          damageType: component.type, element: component.element });
        const next = current();
        if (state !== next || hit === component.hits) {
          const hits = hit - first + 1;
          parts.push({ component: hits === component.hits ? component : { ...component, hits }, state });
          first = hit + 1;
          state = next;
        }
      }
    }
    for (const [element, count] of Object.entries(resources.paid)) battle.dispatch({ kind: 'spend', actor, element, count, cast, action });
    if (row.windGained) battle.dispatch({ kind: 'gain', actor, action: '风息', cast });
    for (const [element, count] of Object.entries(resources.gained)) battle.dispatch({ kind: 'gain', actor, element, count, cast, action });
    return parts;
  });
  return { rows, final: current(), uncertain: [...battle.uncertain] };
}

export function timelineCache(options: TimelineOptions = {}) {
  const cache = new WeakMap<ReturnType<typeof prepareAxis>, Map<string, ReturnType<typeof compileTimeline>>>();
  return (plan: ReturnType<typeof prepareAxis>, stats: StatsResult, mods: TeamMods) => {
    const byProgram = cache.get(plan) ?? new Map<string, ReturnType<typeof compileTimeline>>();
    cache.set(plan, byProgram);
    const key = stats.axisSources.map(s => `${s.id}:${s.level}`).join('|');
    let timeline = byProgram.get(key);
    if (!timeline) {
      timeline = compileTimeline(plan, compileAxisEffects(stats.axisSources), options);
      if (byProgram.size >= 256) byProgram.clear();
      byProgram.set(key, timeline);
    }
    const snapshots = new Map<typeof timeline.final, Snapshot>();
    function resolve(state: NonNullable<typeof timeline>['final']) {
      const cached = snapshots.get(state);
      if (cached) return cached;
      const { bonuses, overloadDamage } = state;
      const result = {
        panel: applyBonuses(stats, bonuses), bonuses, overloadDamage,
        mods: overloadDamage ? { ...mods, overloadDamage: (mods.overloadDamage ?? 0) + overloadDamage } : mods,
      };
      snapshots.set(state, result);
      return result;
    }
    const rows = timeline.rows.map(parts => parts.map(({ component, state }) => ({ component, snapshot: resolve(state) })));
    return { rows, final: resolve(timeline.final), uncertain: timeline.uncertain };
  };
}
