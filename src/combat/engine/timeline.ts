import type { prepareAxis } from '../../logic/axis';
import type { TargetProfile, TeamMods } from '../../logic/damage';
import { applyBonuses, type EffectOrigin, type StatsResult, type StatBundle } from '../../logic/stats';
import type { DamageComponent } from '../../logic/skills';
import { actionOf, castSequence, isChase } from './casts';
import { compileAxisEffects, type EffectProgram } from '../rules/axisEffects';
import { createBattle, type Trace } from './events';
import { createJournal } from './journal';
import { pulseSchedule } from './clock';
import { criticalBranches, type HitGroup } from './critical';
import { assignFrames, interleavedPair } from './interleaved';
import { criticalRules } from '../rules/gear';
import { strongestBonuses, type ActiveBonus, type PreparedGear } from '../rules/supportGear';
import { healsAfterHit, immediateHeals } from '../formulas/healing';
import { willProgram } from '../rules/will';
import { shadowProgram } from '../rules/supportCoffin';
import { jessieFullHit } from '../rules/derivedHeavy';

export function targetAtHit(target: TargetProfile, state: Pick<Snapshot, 'broken'>) {
  return state.broken === undefined || target.broken === state.broken ? target : { ...target, broken: state.broken };
}

export interface Snapshot {
  broken?: boolean;
  pursuitCleared?: boolean;
  panel: Record<string, number>;
  mods: TeamMods;
  bonuses: StatBundle[];
  overloadDamage: number;
  allElement: number;
  modifiers: (EffectOrigin & { label: string; element?: string; kind: 'allElement' | 'overloadDamage' | 'vulnerability' | 'defenseReduction' | 'flatDefenseReduction' | 'breakDamage' | 'breakNonOverload'; value: number; detail: string })[];
}

export interface TimelineOptions {
  skills?: EffectProgram;
  hurt?: boolean;
  dodge?: boolean;
  broken?: boolean;
  breakable?: boolean;
  lowHp?: boolean;
  highHp?: boolean;
  kill?: boolean;
  petCast?: boolean;
  journal?: boolean;
  trace?: (entry: Trace) => void;
}

export { actionOf, castSequence, isChase } from './casts';

/** 一条轴的事件顺序与装备无关；求解器可复用同一个消费计划和规则集的增量。 */
export function compileTimeline(plan: ReturnType<typeof prepareAxis>, program: EffectProgram, options: TimelineOptions = {}, prepared?: PreparedGear) {
  const will = plan.will && plan.will.grade >= 1 ? willProgram(plan.will) : undefined;
  const shadow = plan.coffin && plan.coffin.grade >= 6 ? shadowProgram(plan.coffin) : undefined;
  for (const extra of [options.skills, will, prepared?.reactions, shadow]) if (extra) {
    program = { triggers: [...program.triggers, ...extra.triggers], bonuses: [...program.bonuses, ...extra.bonuses] };
  }
  const journal = options.journal ? createJournal(program) : undefined;
  const battle = createBattle(program.triggers, options.trace, journal?.push);
  const casts = castSequence(plan.rows.map(r => r.component));
  let pairs: Map<number, NonNullable<ReturnType<typeof interleavedPair>>> | undefined;
  let interleaved: Set<number> | undefined;
  const actor = 'main';
  const hero = plan.heroId;
  let hp: import('./rowFacts').RowFacts['hp'];
  let inheritedLost = false;
  const initial = plan.initial;
  const timed = plan.rows[0]?.time !== undefined;
  const pulses = timed ? pulseSchedule(plan.rows, casts, prepared?.pulses) : undefined;
  // 同一份交接可以被多个候选复用，刷新只修改本次回放的到期时间。
  const renewed = new Map<ActiveBonus, number>();
  const stackSeconds = program.bonuses.some(effect => effect.source.id === '1901100');
  let elapsed = 0, seconds = 0;
  if (timed) battle.advance(0);
  for (const id of prepared?.uncertain ?? []) battle.uncertain.add(id);
  // 准备阶段的种类只通知全队共用的热火朝天，不能给刚入场的主控补发直觉等个人状态。
  const heat = program.triggers.filter(t => t.id.startsWith('1900790:'));
  if (heat.length && prepared) {
    for (const element of prepared.gained) battle.dispatch({ kind: 'gain', actor: 'party', element });
  }
  battle.dispatch({ kind: 'enter', actor });
  // 只转发交接后当场收到的全队盾；后台获盾或继承已有护盾不重新触发「攀高的幼崽」。
  for (const shield of prepared?.shields ?? []) if (shield.active === 'main') {
    battle.dispatch({ kind: 'shield', actor: 'party', skill: '1900780', target: actor });
  }
  battle.dispatch({ kind: 'inventory', actor, inventory: initial });
  if (options.petCast) battle.dispatch({ kind: 'petCast', actor });
  const gearShields: { row: number; skill: string }[] = [];
  const chaseShieldRows: number[] = [];
  if (options.highHp && plan.rows.some(r => r.beforeAction?.hp)) battle.dispatch({ kind: 'highHp', actor });
  if (options.lowHp) {
    const events = battle.dispatch({ kind: 'lowHp', actor });
    if (events.some(e => e.kind === 'shield' && e.skill === '1005')) gearShields.push({ row: 0, skill: '1005' });
  }
  const heals: { hp?: import('./rowFacts').RowFacts['hp']; row: number; skill: string; count: number; member?: number; time?: number; element?: number; state?: ReturnType<typeof current> }[] = [];
  if (options.kill) {
    const events = battle.dispatch({ kind: 'kill', actor });
    for (const e of events) if (e.kind === 'heal' && e.skill) heals.push({ row: 0, skill: e.skill, count: 1 });
  }
  if (!timed && stackSeconds) battle.uncertain.add('1901100:time');
  // 目标已处于破架势状态，不代表当前携带者亲自破坏了架势槽。
  let broken = options.broken && options.breakable !== false;
  let pursuitCleared = false;
  let staggerNotes: Map<number, string> | undefined;
  function explain(index: number, detail: string) {
    staggerNotes ??= new Map();
    staggerNotes.set(index, (staggerNotes.get(index) ?? '') + detail);
  }
  if (broken) battle.dispatch({ kind: 'broken', actor });
  if (options.hurt) battle.dispatch({ kind: 'hurt', actor });
  if (options.dodge) battle.dispatch({ kind: 'dodge', actor });
  let previous = -1, previousAction = '';
  let snapshot: Omit<Snapshot, 'panel' | 'mods'>;
  const scoped = program.bonuses.some(b => b.only) || prepared?.active.some(b => b.effect.only);
  // 同一层数的属性包在整条轴上只读。不要在每次其他状态刷新时重建高编号稀疏属性。
  const scaled = new Map<ActiveBonus['effect'], Map<number, StatBundle>>();
  function current(action = '') {
    if (previous === battle.revision && (!scoped || action === previousAction)) return snapshot;
    previous = battle.revision;
    previousAction = action;
    const bonuses: StatBundle[] = [];
    const modifiers: Snapshot['modifiers'] = [];
    let overloadDamage = 0, allElement = 0;
    const active: ActiveBonus[] = [];
    for (const bonus of prepared?.active ?? []) {
      if (inheritedLost && bonus.effect.source.id === '10800513') continue;
      if (bonus.begins !== undefined && elapsed < bonus.begins) continue;
      const end = renewed.get(bonus) ?? (bonus.pending ? 0 : bonus.seconds);
      if (end !== undefined && elapsed >= end) continue;
      if (!bonus.effect.only || bonus.effect.only === action) active.push(bonus);
    }
    for (const effect of program.bonuses) {
      if ((effect.only && effect.only !== action) || (effect.blockedBy && battle.stacks(effect.blockedBy))) continue;
      const count = battle.stacks(effect.status);
      if (count >= (effect.threshold ?? 1)) active.push({ effect, count });
    }
    for (const { effect, count } of prepared?.active.length ? strongestBonuses(active) : active) {
      const multiplier = effect.threshold ? 1 : count;
      const origin = { member: effect.source.member, sourceId: effect.source.id, stacks: count };
      overloadDamage += multiplier * (effect.overloadDamage ?? 0);
      allElement += multiplier * (effect.allElement ?? 0);
      for (const kind of ['overloadDamage', 'allElement', 'vulnerability', 'defenseReduction', 'flatDefenseReduction', 'breakDamage', 'breakNonOverload'] as const) {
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
    snapshot = { bonuses, overloadDamage, allElement, modifiers, broken, pursuitCleared };
    return snapshot;
  }
  function advance(time: number) {
    if (elapsed === time) return;
    if (stackSeconds) while (seconds < 5 && seconds + 1 <= time) {
      battle.dispatch({ kind: 'second', actor, time: ++seconds });
    }
    battle.advance(time);
    if (journal) for (const bonus of prepared?.active ?? []) {
      const end = renewed.get(bonus) ?? (bonus.pending ? 0 : bonus.seconds);
      if (end !== undefined && end > elapsed && end <= time) journal.transfer(bonus, end, bonus.count, 0);
      if (bonus.begins !== undefined && bonus.begins > elapsed && bonus.begins <= time) journal.transfer(bonus, bonus.begins, 0, bonus.count);
    }
    elapsed = time;
    if (prepared?.active.length) previous = -1;
  }
  const trackHeavy = program.triggers.some(t => t.on.kind === 'heavyContact');
  let hitId = 0;
  type Part = { component: DamageComponent; state: ReturnType<typeof current> };
  const rows: Part[][] = [];
  for (const [index, row] of plan.rows.entries()) {
    journal?.row(index);
    const { cast, start, summon } = casts[index];
    const { component, resources } = row;
    if (row.time !== undefined) {
      const ticks = pulses?.get(index);
      const due = row.impacts ? [...(ticks ?? []), ...row.impacts].sort((a, b) => a.time - b.time) : ticks;
      for (const pulse of due ?? []) {
        if ('round' in pulse) {
          advance(pulse.time);
          if (shadow) battle.dispatch({ actor: 'party', kind: 'soulShadow', skill: '10101412' });
          if (pulse.receipt?.gained.冰) {
            battle.dispatch({ actor: 'party', kind: 'gain', element: '冰', count: 1, skill: '10101412' });
            battle.dispatch({ actor, kind: 'inventory', inventory: pulse.receipt.after });
          }
          continue;
        }
        if (!pulse.heal) continue;
        advance(pulse.time);
        heals.push({ hp, row: pulse.member === undefined ? pulse.origin : row.parent + 1, skill: pulse.skill, count: 1,
          member: pulse.member, time: pulse.time, state: current() });
        if (pulse.member === undefined) {
          battle.dispatch({ actor, kind: 'heal', cast: pulse.cast, skill: pulse.skill, action: pulse.action, target: actor });
        } else {
          // 只刷新治疗者自己的交接效果；受益者不能冒领一次施放或治疗触发。
          for (const bonus of prepared?.active ?? []) {
            if (bonus.effect.source.member !== pulse.member || bonus.refreshOnHeal !== pulse.skill) continue;
            const end = renewed.get(bonus) ?? (bonus.pending ? 0 : bonus.seconds);
            journal?.transfer(bonus, pulse.time, end !== undefined && end <= pulse.time ? 0 : bonus.count, bonus.count);
            renewed.set(bonus, pulse.time + (bonus.seconds ?? Infinity));
            previous = -1;
          }
        }
      }
      advance(row.time);
    }
    const external = row.beforeAction;
    if (external) {
      if (external.shieldLost) {
        if (journal && !inheritedLost) for (const { effect, count } of prepared?.active ?? []) if (effect.status === 'inherited:shield') {
          journal.push({ status: effect.status, event: 'shieldLost', cause: 'remove', before: count, after: 0, time: row.time }, effect.source);
        }
        inheritedLost = true;
        previous = -1;
        battle.dispatch({ kind: 'shieldLost', actor });
      }
      if (external.hp) {
        const value = external.hp[hero];
        const prior = hp?.[hero];
        hp = { ...hp, ...external.hp };
        if (value !== undefined) {
          battle.dispatch({ kind: value >= 80 ? 'highHp' : 'notHighHp', actor });
          if (value < 20 && (prior === undefined ? !options.lowHp : prior >= 20)) {
            const events = battle.dispatch({ kind: 'lowHp', actor });
            if (events.some(e => e.kind === 'shield' && e.skill === '1005')) gearShields.push({ row: row.parent + 1, skill: '1005' });
          }
        }
      }
      if (external.hurt) battle.dispatch({ kind: 'hurt', actor });
      if (external.dodge) battle.dispatch({ kind: 'dodge', actor });
      if (external.kill) {
        const state = current();
        for (const e of battle.dispatch({ kind: 'kill', actor })) if (e.kind === 'heal' && e.skill) {
          heals.push({ hp, row: row.parent + 1, skill: e.skill, count: 1, time: row.time, state });
        }
      }
    }
    if (row.restoreBefore) {
      if (broken) {
        broken = false;
        pursuitCleared = true;
        previous = -1;
        battle.dispatch({ actor, kind: 'restored' });
        explain(index, '行前架势槽恢复，清除本轮趁胜追击。');
      } else explain(index, '行前目标并未破架势，不重复恢复。');
    }
    if (row.breakAfterHit && (row.skipped || component.hits < row.breakAfterHit || options.breakable === false || broken)) {
      explain(index, options.breakable === false ? '目标不可破架势。' : broken ? '目标已破架势，不重复触发破坏。' : '指定破坏击未命中，不触发破坏。');
    }
    if (component.hitFrames && !interleaved?.has(index)) {
      const pair = interleavedPair(plan.rows, casts, index);
      if (pair) {
        journal?.pair(index, pair.next, pair.slots);
        (pairs ??= new Map()).set(index, pair);
        (interleaved ??= new Set()).add(index).add(pair.next);
      }
    }
    // 继承连击与父击共享快照，不再发起施放、命中或触发装备。
    if (row.derived === '继承连击') {
      rows.push(rows[index - 1].map(part => ({ state: part.state, component: { ...component, hits: part.component.hits } })));
      continue;
    }
    const action = actionOf(component);
    const scopedAction = component.type === 'normal' && !summon ? action : '';
    const skill = component.mark?.skillId ?? component.key.split(':')[0];
    // 不能直接跳过整行：本体产出可能排在可选消费之后，即使没有付款也要到账。
    const signal = row.skipped ? undefined : row.signal;
    if (start && !row.skipped) {
      const target = action === '星携技' ? component.carryPhase : undefined;
      if (row.triggeredWill) battle.dispatch({ kind: 'will', actor, cast, action, skill: '10200161' });
      const events = battle.dispatch({ kind: 'cast', actor, cast, action, skill, target, inventory: resources.before });
      if (target && events.some(e => e.kind === 'shield' && e.skill === '1900780')) {
        gearShields.push({ row: row.parent + 1, skill: '1900780' });
      }
      if (events.length > 1) for (const e of events) if (e.kind === 'heal' && e.skill) {
        heals.push({ hp, row: row.parent + 1, skill: e.skill, time: row.time, count: 1, state: current() });
      }
      const count = immediateHeals(skill, action);
      if (count) heals.push({ hp, row: row.parent + 1, skill, time: row.time, count, state: current() });
      for (let i = 0; i < count; i++) battle.dispatch({ kind: 'heal', actor, skill, cast, action, target: actor });
      // 没有经过两秒的依据时，不在施放帧预付周期治疗及其触发的装备增益。
      if (!timed && ((skill === '11200213' && action === '星决技') || (skill === '10800222' && action === '星携技'))) battle.uncertain.add(`${skill}:healTime`);
      if (row.shield === 'ultimate') battle.dispatch({ kind: 'shield', actor, skill, cast, action: '卡塔露护盾', target: actor });
      if (isChase(component)) battle.dispatch({ kind: 'chase', actor, skill, cast, action });
      if (action === '普攻' && (component.nativeAction === '强化普攻' || component.nativeLabel?.includes('爆发普攻'))) {
        battle.dispatch({ kind: 'enhancedBasic', actor, skill, cast, action });
      }
    }
    if (!row.skipped && row.seed) {
      const { item, picked, heals: count } = row.seed;
      for (let n = 0; n < picked; n++) {
        battle.dispatch({ kind: 'pickup', actor, skill, action, target: item, count: 1 });
        if (!count) continue;
        heals.push({ hp, row: row.parent + 1, skill, count: 1, time: row.time, state: current() });
        battle.dispatch({ kind: 'heal', actor, skill, action, target: actor });
      }
    }
    const thorns = skill === '10700201' && (component.nativeSkillId === '10700204' || action === '重击');
    if (start && thorns && !row.skipped) battle.dispatch({ kind: 'thorns', actor, cast, action, skill, target: 'cast' });
    if (signal?.afterHit === 0) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    // 保持编辑行稳定。仅在一次多击动作中状态发生变化时拆开伤害请求。
    const parts: Part[] = [];
    if (!row.skipped) {
      let state = current(scopedAction), first = 1;
      for (let hit = 1; hit <= component.hits; hit++) {
        journal?.hit(hit);
        const contact = { actor: summon ? 'summon' : actor, cast, hit: ++hitId, action, skill,
          damageType: component.type, element: component.element, inventory: resources.before };
        const events = battle.dispatch({ kind: 'hit', ...contact });
        // 额外箭只证明直击触发，不额外生成伤害或通用命中。三箭均读本次到账前的库存。
        if (trackHeavy && !summon && !component.secondary && action === '重击' && component.type === 'normal') {
          const arrows = signal?.kind === 'chargedArrow' && hit === 1 ? 3 : 1;
          for (let i = 0; i < arrows; i++) battle.dispatch({ kind: 'heavyContact', ...contact, hit: i ? ++hitId : contact.hit });
        }
        if (events.length > 1 && events.some(e => e.kind === 'shield' && e.skill === '11100132')) {
          chaseShieldRows.push(row.parent + 1);
        }
        if (thorns && start && hit === 1) battle.dispatch({ kind: 'thorns', ...contact, target: 'hit' });
        if (component.nativeSkillId === '10100704') battle.dispatch({ kind: 'fourthBasic', ...contact });
        if (component.block === '10101412:3' || component.nativeElementId === 101014097) {
          battle.dispatch({ kind: 'soulShadow', ...contact, actor: 'summon' });
        }
        if (signal?.afterHit === hit) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
        if (!summon && component.type === 'normal' && healsAfterHit(component, hit)) {
          const prior = heals[heals.length - 1];
          if (prior?.row === row.parent + 1 && prior.skill === skill && prior.element === component.nativeElementId && prior.state === state) prior.count++;
          else heals.push({ hp, row: row.parent + 1, skill, time: row.time, element: component.nativeElementId, count: 1, state });
          battle.dispatch({ kind: 'heal', actor, skill, cast, action, hit: hitId, target: actor });
        }
        if (component.nativeLabel?.startsWith('强化重击')) battle.dispatch({ kind: 'enhancedHeavy', ...contact });
        if (broken) battle.dispatch({ kind: 'brokenHit', ...contact });
        else if (row.breakAfterHit === hit && options.breakable !== false) {
          broken = true;
          previous = -1;
          battle.dispatch({ kind: 'break', ...contact });
          battle.dispatch({ kind: 'broken', actor });
          explain(index, `第${hit}击后由${summon ? '召唤物' : '主控'}破坏架势，后续命中才按已破结算。`);
        }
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
      if (skill === '11200101' && jessieFullHit(component)) battle.dispatch({ kind: 'fullCharge', actor, skill, cast, action });
      if (component.nativeElementId === 108002238 || component.nativeElementId === 108002253) {
        battle.dispatch({ kind: 'waterSpirit', actor, skill, cast, action });
      }
      if (component.nativeElementId === 108003125 || component.nativeElementId === 108003126) {
        battle.dispatch({ kind: 'chargeRelease', actor, skill, cast, action });
      }
      if (row.shield === 'heavy' || row.shield === 'guard') {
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
    journal?.hit();
    for (const [element, count] of Object.entries(resources.paid)) battle.dispatch({ kind: 'spend', actor, element, count, cast, action, skill });
    if (signal && signal.afterHit === undefined) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    if (row.windGained) battle.dispatch({ kind: 'wind', actor, cast });
    for (const [element, count] of Object.entries(resources.gained)) battle.dispatch({ kind: 'gain', actor, element, count, cast, action });
    if (Object.keys(resources.paid).length || Object.keys(resources.gained).length) {
      battle.dispatch({ kind: 'inventory', actor, cast, inventory: resources.after });
    }
    rows.push(parts);
  }
  return { rows, pairs, interleaved, changes: journal?.changes, staggerNotes, final: current(), uncertain: [...battle.uncertain], gearShields, chaseShieldRows, heals };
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
      const combined = state.modifiers.length || state.pursuitCleared ? { ...mods } : mods;
      if (state.pursuitCleared) delete combined.breakNonOverload;
      let modifiers = state.modifiers;
      for (const entry of state.modifiers) {
        const { kind, value } = entry;
        if (kind === 'vulnerability' && entry.element) {
          const map = combined.vulnerabilityElement;
          combined.vulnerabilityElement = { ...map, [entry.element]: (map?.[entry.element] ?? 0) + value };
          continue;
        }
        const current = combined[kind] ?? 0;
        const applied = kind === 'defenseReduction' || kind === 'flatDefenseReduction' ? Math.max(0, value - current)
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
    const rows: HitGroup[][] = [];
    for (const [i, parts] of timeline.rows.entries()) {
      if (rows[i]) continue; // 后一组已和前一组按帧一起结算，不再推进一次暴击分支。
      const time = plan.rows[i].time;
      if (time !== undefined) distribution?.advanceTime(time);
      const pair = timeline.pairs?.get(i);
      if (pair) {
        const { first, second } = assignFrames(pair, i, plan.rows, timeline.rows, resolve, distribution?.split);
        rows[i] = first;
        rows[pair.next] = second;
        continue;
      }
      if (plan.rows[i].derived === '继承连击') {
        const combo = plan.rows[i].component;
        rows[i] = rows[i - 1].map(({ component, snapshot, probability }) => ({
          component: component.hits === combo.hits ? combo : { ...combo, hits: component.hits }, snapshot, probability,
        }));
        continue;
      }
      const group: HitGroup[] = parts.map(({ component, state }) => ({ component, snapshot: resolve(state), probability: 1 }));
      rows[i] = distribution ? group.flatMap(distribution.split) : group;
    }
    // 批量评分只读命中快照。末击之后仍执行状态变化，但在展示请求前不构建末态面板。
    const end = timeline.final;
    let final: Snapshot | undefined;
    return { rows, changes: timeline.changes, staggerNotes: timeline.staggerNotes, interleaved: timeline.interleaved, gearShields: timeline.gearShields, chaseShieldRow: timeline.chaseShieldRows[0], chaseShieldRows: timeline.chaseShieldRows, get heals() {
      return timeline.heals.map(({ state, ...entry }) => ({ ...entry, snapshot: state && resolve(state) }));
    }, get final() {
      if (!final) {
        const snapshot = resolve(end);
        final = distribution?.final(snapshot) ?? snapshot;
      }
      return final;
    }, uncertain: distribution ? [...timeline.uncertain, 'critical'] : timeline.uncertain };
  };
}
