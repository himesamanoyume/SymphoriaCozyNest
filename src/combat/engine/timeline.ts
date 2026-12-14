import type { prepareAxis } from '../../logic/axis';
import type { TeamMods } from '../../logic/damage';
import { applyBonuses, type EffectOrigin, type StatsResult, type StatBundle } from '../../logic/stats';
import type { DamageComponent } from '../../logic/skills';
import { isSummonHit } from '../formulas/summons';
import { compileAxisEffects, type EffectProgram } from '../rules/axisEffects';
import { createBattle, type Trace } from './events';
import { criticalBranches, type HitGroup } from './critical';
import { criticalRules } from '../rules/gear';
import { strongestBonuses, type ActiveBonus, type PreparedGear } from '../rules/supportGear';
import { healsAfterHit } from '../formulas/healing';

export interface Snapshot {
  panel: Record<string, number>;
  mods: TeamMods;
  bonuses: StatBundle[];
  overloadDamage: number;
  allElement: number;
  modifiers: (EffectOrigin & { label: string; element?: string; kind: 'allElement' | 'overloadDamage' | 'vulnerability' | 'defenseReduction' | 'breakDamage' | 'breakNonOverload'; value: number; detail: string })[];
}

export interface TimelineOptions {
  skills?: EffectProgram;
  hurt?: boolean;
  dodge?: boolean;
  broken?: boolean;
  breakable?: boolean;
  lowHp?: boolean;
  kill?: boolean;
  petCast?: boolean;
  trace?: (entry: Trace) => void;
}

const subActions = new Set(['极限反击', '精准防御', '完美招架', '星结合击', '魔女闪反击', '追击']);
export function actionOf(component: DamageComponent) {
  if (component.nativeElementId === 107001285) return '绽放';
  if (component.tag && subActions.has(component.tag)) return component.tag;
  if (component.nativeAction && subActions.has(component.nativeAction)) return component.nativeAction;
  return component.category;
}
export function isChase(component: DamageComponent) {
  return (component.key.startsWith('11100121:') && actionOf(component) === '星携技') || actionOf(component) === '追击'
    || component.name === '追击' || component.nativeLabel?.startsWith('追击');
}

/** v1 没有施放 ID。连续同块的不同命中段归为一次施放，重复段开启下一次；召唤物与印记不能冒充主控施放。 */
export function castSequence(components: readonly DamageComponent[]) {
  let cast = 0, previous = '';
  const parts = new Set<string>();
  return components.map(component => {
    const summon = isSummonHit(component);
    if (component.inactiveVariant || (summon && !component.summonCast) || component.secondary || component.mark || component.markParent || component.name === '绽放') {
      return { cast, start: false, summon };
    }
    const kind = actionOf(component);
    // 同一次星鸣/星决/星携可以有不同元素的多条正文行，按技能和动作合并，不能按父行重复施放。
    const group = component.castGroup ?? (['星鸣技', '星决技', '星携技', '极限反击', '精准防御', '完美招架'].includes(kind)
      ? `${component.key.split(':')[0]}:${kind}` : component.block ?? component.key);
    const start = previous !== group || parts.has(component.key) || (kind === '普攻' && !component.castGroup);
    if (start) { cast++; parts.clear(); }
    parts.add(component.key);
    previous = group;
    return { cast, start, summon };
  });
}

/** 一条轴的事件顺序与装备无关；求解器可复用同一个消费计划和规则集的增量。 */
export function compileTimeline(plan: ReturnType<typeof prepareAxis>, program: EffectProgram, options: TimelineOptions = {}, prepared?: PreparedGear) {
  if (options.skills) program = {
    triggers: [...program.triggers, ...options.skills.triggers], bonuses: [...program.bonuses, ...options.skills.bonuses],
  };
  const battle = createBattle(program.triggers, options.trace);
  const casts = castSequence(plan.rows.map(r => r.component));
  const actor = 'main';
  const initial = plan.rows[0]?.before ?? {};
  for (const id of prepared?.uncertain ?? []) battle.uncertain.add(id);
  // 准备阶段的种类只通知全队共用的热火朝天，不能给刚入场的主控补发直觉等个人状态。
  const heat = program.triggers.filter(t => t.id.startsWith('1900790:'));
  if (heat.length && prepared) {
    for (const element of prepared.gained) battle.dispatch({ kind: 'gain', actor: 'party', element });
  }
  battle.dispatch({ kind: 'enter', actor });
  battle.dispatch({ kind: 'inventory', actor, inventory: initial });
  if (options.petCast) battle.dispatch({ kind: 'petCast', actor });
  if (options.lowHp) battle.dispatch({ kind: 'lowHp', actor });
  if (options.kill) battle.dispatch({ kind: 'kill', actor });
  if (program.bonuses.some(effect => effect.source.id === '1901100')) battle.uncertain.add('1901100:time');
  if (options.broken && options.breakable !== false) battle.dispatch({ kind: 'break', actor });
  if (options.hurt) battle.dispatch({ kind: 'hurt', actor });
  if (options.dodge) battle.dispatch({ kind: 'dodge', actor });
  let previous = -1, previousAction = '';
  let snapshot: Omit<Snapshot, 'panel' | 'mods'>;
  const scoped = program.bonuses.some(b => b.only);
  // 同一层数的属性包在整条轴上只读。不要在每次其他状态刷新时重建高编号稀疏属性。
  const scaled = new Map<ActiveBonus['effect'], Map<number, StatBundle>>();
  function current(action = '') {
    if (previous === battle.revision && (!scoped || action === previousAction)) return snapshot;
    previous = battle.revision;
    previousAction = action;
    const bonuses: StatBundle[] = [];
    const modifiers: Snapshot['modifiers'] = [];
    let overloadDamage = 0, allElement = 0;
    const active: ActiveBonus[] = [...(prepared?.active ?? [])];
    for (const effect of program.bonuses) {
      if (effect.only && effect.only !== action) continue;
      const count = battle.stacks(effect.status);
      if (count >= (effect.threshold ?? 1)) active.push({ effect, count });
    }
    for (const { effect, count } of prepared?.active.length ? strongestBonuses(active) : active) {
      const multiplier = effect.threshold ? 1 : count;
      const origin = { member: effect.source.member, sourceId: effect.source.id, stacks: count };
      overloadDamage += multiplier * (effect.overloadDamage ?? 0);
      allElement += multiplier * (effect.allElement ?? 0);
      for (const kind of ['overloadDamage', 'allElement', 'vulnerability', 'defenseReduction', 'breakDamage', 'breakNonOverload'] as const) {
        const value = effect[kind];
        if (value) modifiers.push({ ...origin, label: `${effect.source.label} · ${count}层`, kind, value: value * multiplier, detail: effect.source.text });
      }
      if (effect.vulnerabilityElement) for (const [element, value] of Object.entries(effect.vulnerabilityElement)) {
        modifiers.push({ ...origin, label: effect.source.label, kind: 'vulnerability', element, value: value * multiplier, detail: effect.source.text });
      }
      if (effect.attributes) {
        let levels = scaled.get(effect);
        if (!levels) scaled.set(effect, levels = new Map());
        let bundle = levels.get(count);
        if (!bundle) {
          bundle = { ...origin, name: `${effect.source.label} · ${count}层`, detail: effect.source.text, white: false,
            attributes: multiplier === 1 ? effect.attributes
              : Object.fromEntries(Object.entries(effect.attributes).map(([id, amount]) => [id, amount * multiplier])) };
          levels.set(count, bundle);
        }
        bonuses.push(bundle);
      }
    }
    snapshot = { bonuses, overloadDamage, allElement, modifiers };
    return snapshot;
  }
  let hitId = 0;
  const rows = plan.rows.map((row, index) => {
    const { cast, start, summon } = casts[index];
    const { component, resources } = row;
    const action = actionOf(component);
    const scopedAction = component.type === 'normal' && !summon ? action : '';
    const skill = component.mark?.skillId ?? component.key.split(':')[0];
    // 不能直接跳过整行：本体产出可能排在可选消费之后，即使没有付款也要到账。
    const signal = row.skipped ? undefined : row.signal;
    if (start && !row.skipped) {
      const target = action === '星携技' ? (skill.endsWith('22') ? 'leave' : 'enter') : undefined;
      battle.dispatch({ kind: 'cast', actor, cast, action, skill, target, inventory: resources.before });
      if (skill === '11200212' && action === '星鸣技') battle.dispatch({ kind: 'heal', actor, skill, cast, action, target: actor });
      // 没有经过两秒的依据时，不在施放帧预付周期治疗及其触发的装备增益。
      if (skill === '11200213' && action === '星决技') battle.uncertain.add('11200213:healTime');
      if (skill === '10800513') battle.dispatch({ kind: 'shield', actor, skill, cast, action: '卡塔露护盾', target: actor });
      if (isChase(component)) battle.dispatch({ kind: 'chase', actor, skill, cast, action });
      if (action === '普攻' && (component.nativeAction === '强化普攻' || component.nativeLabel?.includes('爆发普攻'))) {
        battle.dispatch({ kind: 'enhancedBasic', actor, skill, cast, action });
      }
    }
    const thorns = skill === '10700201' && (component.nativeSkillId === '10700204' || action === '重击');
    if (start && thorns && !row.skipped) battle.dispatch({ kind: 'thorns', actor, cast, action, skill, target: 'cast' });
    if (signal?.afterHit === 0) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    // 保持编辑行稳定。仅在一次多击动作中状态发生变化时拆开伤害请求。
    const parts: { component: DamageComponent; state: ReturnType<typeof current> }[] = [];
    if (!row.skipped) {
      let state = current(scopedAction), first = 1;
      for (let hit = 1; hit <= component.hits; hit++) {
        const contact = { actor: summon ? 'summon' : actor, cast, hit: ++hitId, action, skill,
          damageType: component.type, element: component.element, inventory: resources.before };
        battle.dispatch({ kind: 'hit', ...contact });
        if (thorns && start && hit === 1) battle.dispatch({ kind: 'thorns', ...contact, target: 'hit' });
        if (component.nativeSkillId === '10100704') battle.dispatch({ kind: 'fourthBasic', ...contact });
        if (signal?.afterHit === hit) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
        if (!summon && component.type === 'normal' && healsAfterHit(component, hit)) {
          battle.dispatch({ kind: 'heal', actor, skill, cast, action, hit: hitId, target: actor });
        }
        if (component.nativeLabel?.startsWith('强化重击')) battle.dispatch({ kind: 'enhancedHeavy', ...contact });
        if (options.broken && options.breakable !== false) battle.dispatch({ kind: 'brokenHit', ...contact });
        const next = current(scopedAction);
        if (state !== next || hit === component.hits) {
          const hits = hit - first + 1;
          parts.push({ component: hits === component.hits ? component : { ...component, hits }, state });
          first = hit + 1;
          state = next;
        }
      }
    }
    // 只认有原生标识的末击。玩家把轴截在中间段，不能据此判定最后一击命中。
    if (!row.skipped && component.type === 'normal' && !summon) {
      if (component.nativeElementId === 108002238 || component.nativeElementId === 108002253) {
        battle.dispatch({ kind: 'waterSpirit', actor, skill, cast, action });
      }
      if (component.nativeElementId === 108003125 || component.nativeElementId === 108003126) {
        battle.dispatch({ kind: 'chargeRelease', actor, skill, cast, action });
      }
      if (component.nativeElementId === 108005104 || component.nativeElementId === 108005157) {
        battle.dispatch({ kind: 'shield', actor, skill, cast, action: '卡塔露护盾', target: actor });
      }
      if (component.nativeElementId === 101003110 || component.nativeElementId === 101003111) {
        battle.dispatch({ kind: 'detonate', actor, cast, skill, action });
      }
      const enhanced = action === '普攻' && component.nativeLabel?.includes('爆发普攻');
      if (enhanced || component.nativeElementId === 101007120 || component.nativeElementId === 103002185 || component.nativeElementId === 108001186 || component.nativeElementId === 109002155 || component.nativeElementId === 199003213) {
        battle.dispatch({ kind: 'finishHit', actor, cast, skill, action: enhanced ? '强化普攻' : action });
      }
    }
    for (const [element, count] of Object.entries(resources.paid)) battle.dispatch({ kind: 'spend', actor, element, count, cast, action, skill });
    if (signal && signal.afterHit === undefined) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    if (row.windGained) battle.dispatch({ kind: 'wind', actor, cast });
    for (const [element, count] of Object.entries(resources.gained)) battle.dispatch({ kind: 'gain', actor, element, count, cast, action });
    if (Object.keys(resources.paid).length || Object.keys(resources.gained).length) {
      battle.dispatch({ kind: 'inventory', actor, cast, inventory: resources.after });
    }
    return parts;
  });
  return { rows, final: current(), uncertain: [...battle.uncertain] };
}

export function timelineCache(options: TimelineOptions = {}, damageOnly = false) {
  // 所有库存分支共用一个按轴行数计费的缓存，避免每份账本各自保留几十条完整时间线。
  const ids = new WeakMap<ReturnType<typeof prepareAxis>, number>();
  let sequence = 0, rowsHeld = 0;
  const cache = new Map<string, ReturnType<typeof compileTimeline>>();
  const rowBudget = 4096;
  return (plan: ReturnType<typeof prepareAxis>, stats: StatsResult, mods: TeamMods) => {
    if (!ids.has(plan)) ids.set(plan, ++sequence);
    const key = `${ids.get(plan)}:` + stats.axisSources.map(s => `${s.id}:${s.level}`).join('|') + (stats.preparedGear?.key ?? '');
    let timeline = cache.get(key);
    if (timeline) {
      cache.delete(key);
      cache.set(key, timeline);
    } else {
      timeline = compileTimeline(plan, compileAxisEffects(stats.axisSources), options, stats.preparedGear);
      const cost = Math.max(1, timeline.rows.length);
      if (cost <= rowBudget) {
        while (rowsHeld + cost > rowBudget) {
          const [oldest, entry] = cache.entries().next().value!;
          rowsHeld -= Math.max(1, entry.rows.length);
          cache.delete(oldest);
        }
        cache.set(key, timeline);
        rowsHeld += cost;
      }
    }
    const snapshots = new Map<typeof timeline.final, Snapshot>();
    function resolve(state: NonNullable<typeof timeline>['final']) {
      const cached = snapshots.get(state);
      if (cached) return cached;
      const combined = state.modifiers.length ? { ...mods } : mods;
      let modifiers = state.modifiers;
      for (const entry of state.modifiers) {
        const { kind, value } = entry;
        if (kind === 'vulnerability' && entry.element) {
          const map = combined.vulnerabilityElement;
          combined.vulnerabilityElement = { ...map, [entry.element]: (map?.[entry.element] ?? 0) + value };
          continue;
        }
        const current = combined[kind] ?? 0;
        const applied = kind === 'defenseReduction' ? Math.max(0, value - current)
          : kind === 'breakNonOverload' ? Math.min(value, Math.max(0, 60 - current)) : value;
        if (applied !== value) modifiers = modifiers.flatMap(m => m !== entry ? [m] : applied ? [{ ...m, value: applied }] : []);
        combined[kind] = current + applied;
      }
      const result = { ...state, modifiers, panel: applyBonuses(stats, state.bonuses, damageOnly), mods: combined };
      snapshots.set(state, result);
      return result;
    }
    const critical = stats.axisSources.filter(s => criticalRules[s.id]);
    const distribution = critical.length ? criticalBranches(stats, critical, damageOnly) : null;
    const rows = timeline.rows.map(parts => {
      const group: HitGroup[] = parts.map(({ component, state }) => ({ component, snapshot: resolve(state), probability: 1 }));
      return distribution ? group.flatMap(distribution.split) : group;
    });
    const final = resolve(timeline.final);
    return { rows, final: distribution?.final(final) ?? final,
      uncertain: distribution ? [...timeline.uncertain, 'critical'] : timeline.uncertain };
  };
}
