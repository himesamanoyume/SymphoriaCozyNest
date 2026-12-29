import type { prepareAxis } from '../../logic/axis';
import { finalHit, lumiHit } from '../formulas/segmentGroups';
import {hitScope, type TargetProfile, type TeamMods } from '../../logic/damage';
import { applyBonuses, scoringPanels, type EffectOrigin, type StatsResult, type StatBundle } from '../../logic/stats';
import type { DamageComponent } from '../../logic/skills';
import { actionOf, castSequence, isChase } from './casts';
import { compileAxisEffects, type EffectProgram } from '../rules/axisEffects';
import { appendGrant, createBattle, endsAt, grantTotal, type Trace } from './events';
import { createJournal } from './journal';
import { pulseSchedule } from './clock';
import { criticalBranches, type HitGroup } from './critical';
import { assignFrames, hitOrder, interleavedPair } from './interleaved';
import { followsParent } from '../rules/maple';
import { criticalRules } from '../rules/gear';
import { strongestBonuses, type ActiveBonus, type PreparedGear } from '../rules/supportGear';
import { healsAfterHit, immediateHeals } from '../formulas/healing';
import { willProgram } from '../rules/will';
import { shadowProgram } from '../rules/supportCoffin';
import { contactEvents } from '../rules/contactEvents';
import { handOrder } from '../rules/chiyo';
import { darkResidue, residuePayment, waterPayment, waterResonance,personalResonance } from '../rules/marks';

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
  modifiers: (EffectOrigin & { label: string; element?: string; kind: 'allElement' | 'overloadDamage' | 'vulnerability' | 'resistanceReduction' | 'mitigationReduction' | 'defenseReduction' | 'flatDefenseReduction' | 'breakDamage' | 'breakNonOverload'; value: number; detail: string })[];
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
  let order:ReturnType<typeof hitOrder>|undefined;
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
  let residue=prepared?.residue??0,waterStacks=prepared?.waterStacks??0;
  let darkGrants=Array.from({length:residue},()=>({amount:1,end:darkResidue.seconds}));
  let waterGrants=(prepared?.waterPayments??Array<number>(waterStacks).fill(1)).map(amount=>({amount,end:waterResonance.seconds}));
  const personal=new Map<string,{end:number;bundle:StatBundle}>();
  if (timed) battle.advance(0);
  for (const id of prepared?.uncertain ?? []) battle.uncertain.add(id);
  // 准备阶段的种类只通知全队共用的热火朝天，不能给刚入场的主控补发直觉等个人状态。
  const heat = program.triggers.filter(t => t.id.startsWith('1900790:'));
  if (heat.length && prepared) {
    for (const element of prepared.gained) battle.dispatch({ kind: 'gain', actor: 'party', element });
  }
  battle.dispatch({ kind: 'enter', actor });
  battle.dispatch({ kind: 'fieldEnter', actor });
  // 只转发交接后当场收到的全队盾；后台获盾或继承已有护盾不重新触发「攀高的幼崽」。
  for (const shield of prepared?.shields ?? []) if (shield.active === 'main') {
    battle.dispatch({ kind: 'shield', actor: 'party', skill: '1900780', target: actor });
  }
  battle.dispatch({ kind: 'inventory', actor, inventory: initial });
  if (options.petCast) battle.dispatch({ kind: 'petCast', actor });
  if(prepared?.petShield)battle.dispatch({kind:'shield',actor,skill:prepared.petShield,action:'奇波特技',target:actor});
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
  const supportBreak = prepared?.breaker !== undefined && !options.broken && options.breakable !== false;
  let broken = supportBreak || (options.broken && options.breakable !== false);
  let pursuitCleared = false;
  let staggerNotes: Map<number, string> | undefined;
  function explain(index: number, detail: string) {
    staggerNotes ??= new Map();
    staggerNotes.set(index, (staggerNotes.get(index) ?? '') + detail);
  }
  if (prepared?.breaker !== undefined) {
    const owner = `队友${prepared.breaker.member}星决`;
    if (supportBreak) battle.dispatch({ kind: 'break', actor: 'party', skill: prepared.breaker.skill });
    explain(0, supportBreak ? `${owner}末击后破坏架势，交接时已破，不视为主控主动破坏。`
      : `${owner}未触发破坏：${options.breakable === false ? '目标不可破架势' : '目标此前已破架势'}。`);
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
    for(const entry of personal.values())bonuses.push(entry.bundle);
    const modifiers: Snapshot['modifiers'] = [];
    if(residue) for(const [element,value] of Object.entries(darkResidue.reduction)) {
      modifiers.push({label:darkResidue.name,kind:'resistanceReduction',element,value:value*residue,stacks:residue,detail:darkResidue.detail});
    }
    let overloadDamage = 0, allElement = 0;
    const active: ActiveBonus[] = [];
    for (const bonus of prepared?.active ?? []) {
      if (bonus.requiresBreak && !supportBreak) continue;
      if (inheritedLost && bonus.effect.source.id === '10800513') continue;
      if (bonus.begins !== undefined && elapsed < bonus.begins) continue;
      const end = renewed.get(bonus) ?? (bonus.pending ? 0 : bonus.seconds);
      if (end !== undefined && elapsed >= end) continue;
      if (!bonus.effect.only || bonus.effect.only === action) active.push(bonus);
    }
    for (const effect of program.bonuses) {
      if(effect.recipient==='others')continue;
      if ((effect.only && effect.only !== action) || (effect.blockedBy && battle.stacks(effect.blockedBy))) continue;
      const count = battle.stacks(effect.status);
      if (count >= (effect.threshold ?? 1)) active.push({ effect, count });
    }
    for (const { effect, count } of prepared?.active.length ? strongestBonuses(active) : active) {
      const multiplier = effect.threshold ? 1 : count;
      const origin = { member: effect.source.member, sourceId: effect.source.id, stacks: count };
      overloadDamage += multiplier * (effect.overloadDamage ?? 0);
      allElement += multiplier * (effect.allElement ?? 0);
      for (const kind of ['overloadDamage', 'allElement', 'vulnerability', 'mitigationReduction', 'defenseReduction', 'flatDefenseReduction', 'breakDamage', 'breakNonOverload'] as const) {
        const value = effect[kind];
        if (value) modifiers.push({ ...origin, label: `${effect.source.label} · ${count}层`, kind, value: value * multiplier, detail: effect.source.text });
      }
      if (effect.vulnerabilityElement) for (const [element, value] of Object.entries(effect.vulnerabilityElement)) {
        modifiers.push({ ...origin, label: effect.source.label, kind: 'vulnerability', element, value: value * multiplier, detail: effect.source.text });
      }
      if (effect.resistanceReduction) for (const [element,value] of Object.entries(effect.resistanceReduction)) {
        modifiers.push({...origin,label:effect.source.label,kind:'resistanceReduction',element,value:value*multiplier,detail:effect.source.text});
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
    if(waterStacks) modifiers.push({label:waterResonance.name,kind:'defenseReduction',value:waterStacks*waterResonance.reduction,
      stacks:waterStacks,detail:waterResonance.detail});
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
      if (bonus.requiresBreak && !supportBreak) continue;
      const end = renewed.get(bonus) ?? (bonus.pending ? 0 : bonus.seconds);
      if (end !== undefined && end > elapsed && end <= time) journal.transfer(bonus, end, bonus.count, 0);
      if (bonus.begins !== undefined && bonus.begins > elapsed && bonus.begins <= time) journal.transfer(bonus, bonus.begins, 0, bonus.count);
    }
    elapsed = time;
    if(residue&&elapsed>=darkGrants[0].end){
      darkGrants=darkGrants.filter(g=>g.end>elapsed);residue=grantTotal(darkGrants);previous=-1;
    }
    if(waterStacks&&elapsed>=waterGrants[0].end){
      waterGrants=waterGrants.filter(g=>g.end>elapsed);waterStacks=grantTotal(waterGrants);previous=-1;
    }
    for(const [el,item] of personal)if(elapsed>=item.end){personal.delete(el);previous=-1;}
    if (prepared?.active.length) previous = -1;
  }
  const trackHeavy = program.triggers.some(t => t.on.kind === 'heavyContact');
  let hitId = 0;
  type Part = { component: DamageComponent; state: ReturnType<typeof current> };
  const rows: Part[][] = [];
  const hands=hero==='104001'?handOrder(plan.rows,casts):undefined;
  for (const index of hands?.order??plan.rows.keys()) {
    const row=plan.rows[index];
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
            renewed.set(bonus, endsAt(pulse.time,bonus.seconds ?? Infinity));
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
    if ((component.hitFrames||component.nativeElementId===101010004) && !interleaved?.has(index)) {
      const pair = interleavedPair(plan.rows, casts, index);
      if (pair) {
        order=journal?journal.pair(pair.indices,pair.slots):hitOrder(pair.indices,pair.slots,order);
        (pairs ??= new Map()).set(index, pair);
        for(const i of pair.indices)(interleaved ??= new Set()).add(i);
      }
    }
    // 自身和继承连击均逐击跟随，不再发起施放、命中或触发装备。
    if (index && followsParent(row)) {
      rows[index]=rows[index - 1].map(part => ({ state: part.state, component: { ...component, hits: part.component.hits } }));
      continue;
    }
    const action = actionOf(component);
    const slots=order?.get(index);
    const scopeAt = (index:number) => {
      if(!scoped)return '';
      if(slots?.[index])return hitScope(plan.rows[slots[index].index].component,action);
      const id=component.nativeHits?.[index]?.[1] ?? (index===component.hits-1 ? component.finalElement?.id : undefined);
      return hitScope(id===undefined?component:{...component,nativeElementId:id},action);
    };
    const skill = component.mark?.skillId ?? component.key.split(':')[0];
    // 不能直接跳过整行：本体产出可能排在可选消费之后，即使没有付款也要到账。
    const signal = row.skipped ? undefined : row.signal;
    const contacts = row.skipped ? undefined : contactEvents(skill, component, action);
    if (start && !row.skipped) {
      const target = action === '星携技' ? component.carryPhase : undefined;
      if (row.triggeredWill) battle.dispatch({ kind: 'will', actor, cast, action, skill: '10200161' });
      const events = battle.dispatch({ kind: 'cast', actor, cast, action, skill, target, inventory: resources.before });
      // 手填轴按行间隔推进，保留同次施放内部可确定的先后关系，不能凭空追加动作耗时。
      if(skill==='10800313'&&action==='星决技'||skill==='10200122'&&action==='星携技'||signal?.kind==='enhancedEcho'
        ||skill==='10700313'&&action==='星决技'&&component.nativeElementId!==107003084
        ||skill==='19900321'&&action==='星携技'&&component.nativeElementId!==199003210)
        battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
      if (target && events.some(e => e.kind === 'shield' && e.skill === '1900780')) {
        gearShields.push({ row: row.parent + 1, skill: '1900780' });
      }
      if (events.length > 1) for (const e of events) if (e.kind === 'heal' && e.skill) {
        heals.push({ hp, row: row.parent + 1, skill: e.skill, time: row.time, count: 1, state: current() });
      }
      const count = immediateHeals(skill, action);
      if (count) heals.push({ hp, row: row.parent + 1, skill, time: row.time, count, state: current() });
      for (let i = 0; i < count; i++) battle.dispatch({ kind: 'heal', actor, skill, cast, action, target: actor });
      // 无时间戳时，艾妮丝只计注入帧的首跳，活力之灵不预付首跳。
      if (!timed && ((skill === '11200213' && action === '星决技') || (skill === '10800222' && action === '星携技'))) battle.uncertain.add(`${skill}:healTime`);
      if (row.shield) battle.dispatch({ kind: 'shield', actor, skill, cast, action: '卡塔露护盾', target: actor });
      if (isChase(component)) battle.dispatch({ kind: 'chase', actor, skill, cast, action });
      if (contacts?.enhancedBasic) {
        battle.dispatch({ kind: 'enhancedBasic', actor, skill, cast, action });
      }
    }
    if(!row.skipped&&component.nativeElementId===108003134&&(start||plan.rows[index-1].component.nativeElementId!==108003133))
      battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
    if(!row.skipped&&component.nativeElementId===107003150&&!start)battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
    const fullRelease=component.nativeElementId===108003126&&component.nativeSkillId==='10800342'&&!row.skipped;
    if(fullRelease){
      battle.dispatch({kind:'chargeRelease',actor,cast,action,skill,target:'满蓄'});
      battle.dispatch({kind:'skillEffect',actor,cast,skill,target:'许可'});
    }
    // 直接产印早于首击。只提前默认数量；玩家在同一行录入的额外收支仍按原顺序处理。
    const receipt=component.nativeElementId===112002103?'光':component.nativeElementId===108003155||component.nativeElementId===108003140||fullRelease&&signal?.kind==='chargedArrow'?'雷'
      :component.nativeElementId===102001043?'风':component.nativeElementId===199003210?'地':undefined;
    const early=receipt&&start&&!row.skipped&&!resources.paid[receipt]&&resources.gained[receipt]&&
      resources.gained[receipt]+(resources.overflow[receipt]??0)===(receipt==='地'?2:1)?receipt:undefined;
    let inventory=resources.before;
    const earthOnHit=component.nativeElementId===101008027&&resources.gained.地===1&&Object.keys(resources.gained).length===1&&
      !Object.keys(resources.requested).length&&!Object.keys(resources.overflow).length;
    if(early){
      for(let n=0;n<resources.gained[early];n++){
        inventory={...inventory,[early]:(inventory[early]??0)+1};
        battle.dispatch({kind:'gain',actor,element:early,count:1,cast,action,skill,inventory});
        battle.dispatch({kind:'inventory',actor,cast,inventory});
      }
    }
    if(fullRelease)battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
    if (!row.skipped && row.seed) {
      const { item, picked, heals: count } = row.seed;
      for (let n = 0; n < picked; n++) {
        battle.dispatch({ kind: 'pickup', actor, skill, action, target: item, count: 1 });
        if (!count) continue;
        heals.push({ hp, row: row.parent + 1, skill, count: 1, time: row.time, state: current() });
        battle.dispatch({ kind: 'heal', actor, skill, action, target: actor });
      }
    }
    const spending=hands?.spends.get(index);
    if(spending){
      for(const origin of spending){
        journal?.row(origin);
        const fire=plan.rows[origin].signal!;
        battle.dispatch({kind:'hellfire',actor,cast,action,skill,target:'spent',count:fire.spent});
        if(fire.refill)battle.dispatch({kind:'hellfire',actor,cast,action,skill,target:'gained',count:fire.refill});
      }
      journal?.row(index);
    }
    if(signal?.kind==='hellfire'&&!hands?.moved.has(index)){
      if(signal.spent)battle.dispatch({kind:'hellfire',actor,cast,action,skill,target:'spent',count:signal.spent});
      const count=signal.beforeContact?signal.gained:signal.refill;
      if(count)battle.dispatch({kind:'hellfire',actor,cast,action,skill,target:'gained',count});
    }
    if (signal?.afterHit === 0) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    if(!row.skipped&&component.key==='19900812:cast') battle.dispatch({kind:'mapleAttack',actor,cast,action,skill});
    // 保持编辑行稳定。仅在一次多击动作中状态发生变化时拆开伤害请求。
    const parts: Part[] = [];
    if (!row.skipped) {
      let state = current(scopeAt(0)), first = 1;
      const darkPaid=residuePayment(component.mark?.skillId,component.element,resources.paid.暗??0);
      const waterPaid=waterPayment(component.mark?.skillId,component.element,resources.paid.水??0);
      const count=component.mark?resources.paid[component.element]??0:0;
      const resonance=personalResonance(component.element,component.mark?.perMark?Math.min(1,count):count);
      for (let hit = 1; hit <= component.hits; hit++) {
        journal?.hit(hit);
        const slot=slots?.[hit-1],source=slot?plan.rows[slot.index]:row,local=slot?.hit??hit;
        const actual=source.component;
        const triggers=source===row?contacts:contactEvents(skill,actual,action);
        const contact = { actor: summon ? 'summon' : actor, cast, hit: ++hitId, action, skill,
          damageType: actual.type, element: actual.element, inventory };
        const events = battle.dispatch({ kind: 'hit', ...contact });
        if(earthOnHit&&hit===1){
          inventory=resources.after;
          battle.dispatch({kind:'gain',actor,element:'地',count:1,cast,action,skill,inventory});
          battle.dispatch({kind:'inventory',actor,cast,inventory});
        }
        if(hit===1&&signal?.kind==='hellfire'&&!signal.beforeContact&&signal.gained)
          battle.dispatch({kind:'hellfire',actor,cast,action,skill,target:'gained',count:signal.gained});
        if(actual.nativeElementId===199003210 || actual.nativeElementId===108003133&&local===1)
          battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
        // 三箭读同一份命中时库存；额外箭只触发直击，不额外生成通用命中。
        if (trackHeavy && !summon && !component.secondary && action === '重击' && component.type === 'normal') {
          const arrows = signal?.kind === 'chargedArrow' && hit === 1 ? 3 : 1;
          for (let i = 0; i < arrows; i++) battle.dispatch({ kind: 'heavyContact', ...contact, hit: i ? ++hitId : contact.hit });
        }
        if (events.length > 1 && events.some(e => e.kind === 'shield' && e.skill === '11100132')) {
          chaseShieldRows.push(row.parent + 1);
        }
        if (local===triggers?.thorns) battle.dispatch({ kind: 'thorns', ...contact, target: 'hit' });
        if (triggers?.fourthBasic) battle.dispatch({ kind: 'fourthBasic', ...contact });
        if (triggers?.shadow === 'each' || (triggers?.shadow === 'first' && start && hit === 1)) {
          battle.dispatch({ kind: 'soulShadow', ...contact, actor: 'summon' });
        }
        if (signal?.afterHit === hit) {
          battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
          if(signal.kind==='bond'&&resources.gained.风&&!resources.paid.风){
            inventory={...inventory,风:resources.after.风};
            battle.dispatch({kind:'gain',actor,element:'风',count:resources.gained.风,cast,action,skill,inventory});
            battle.dispatch({kind:'inventory',actor,cast,inventory});
          }
        }
        if (!summon && actual.type === 'normal' && healsAfterHit(actual, local)) {
          const prior = heals[heals.length - 1];
          if (prior?.row === source.parent + 1 && prior.skill === skill && prior.element === actual.nativeElementId && prior.state === state) prior.count++;
          else heals.push({ hp, row: source.parent + 1, skill, time: source.time, element: actual.nativeElementId, count: 1, state });
          battle.dispatch({ kind: 'heal', actor, skill, cast, action, hit: hitId, target: actor });
        }
        if (triggers?.enhancedHeavy) battle.dispatch({ kind: 'enhancedHeavy', ...contact });
        if (triggers?.finish && triggers.finishIndex===local-1) battle.dispatch({kind:triggers.finish,actor,skill,cast,action});
        if (broken) battle.dispatch({ kind: 'brokenHit', ...contact });
        else if (row.breakAfterHit === hit && options.breakable !== false) {
          broken = true;
          previous = -1;
          battle.dispatch({ kind: 'break', ...contact });
          battle.dispatch({ kind: 'broken', actor });
          explain(index, `第${hit}击后由${summon ? '召唤物' : '主控'}破坏架势，后续命中才按已破结算。`);
        }
        if(hit<=darkPaid) {
          darkGrants=appendGrant(darkGrants,elapsed,endsAt(elapsed,darkResidue.seconds),1,darkResidue.max);
          residue=grantTotal(darkGrants);
          previous=-1;
        }
        if(hit===1&&waterPaid) {
          waterGrants=appendGrant(waterGrants,elapsed,endsAt(elapsed,waterResonance.seconds),waterPaid,waterResonance.max);
          waterStacks=grantTotal(waterGrants);
          previous=-1;
        }
        if(resonance&&hit===1) {
          personal.set(component.element,{end:endsAt(elapsed,15),bundle:{name:resonance.name,detail:resonance.detail,white:false,
            attributes:{[resonance.attr]:resonance.bp}}});
          previous=-1;
        }
        if(slots&&local===actual.hits&&triggers?.finish&&triggers.finishIndex===undefined&&!fullRelease)
          battle.dispatch({kind:triggers.finish,actor,skill,cast,action:triggers.enhancedBasic?'强化普攻':action});
        const next = current(scopeAt(hit));
        if(component.nativeElementId===107001138 && component.heldVariant && resources.before.风>=3) {
          parts.push({component:lumiHit({...component,hits:1},hit-1,resources.before.风),state});
          state=next;
        } else if(component.nativeHits) {
          const [frame,nativeElementId,ratio]=component.nativeHits[hit-1];
          parts.push({component:{...component,hits:1,ratio,nativeElementId,nativeHits:undefined,hitFrames:[frame],
            nativeSkillId:[112001180,112001169].includes(nativeElementId)?'11200110':component.nativeSkillId,
            recovery:component.hitRecovery?.[nativeElementId]??component.recovery,
            ...(hit===1&&component.launchHit?{nativeSkillId:component.launchHit.skill,formula:component.launchHit.formula}:{})},state});
          state=next;
        } else if (component.finalElement && hit === component.hits) {
          parts.push({component:finalHit(component),state});
          state=next;
        } else if (state !== next || hit === component.hits || (component.finalElement && hit === component.hits-1)) {
          const hits = hit - first + 1;
          parts.push({ component: hits === component.hits ? component : { ...component, hits, finalElement: undefined }, state });
          first = hit + 1;
          state = next;
        }
      }
    }
    // 只认有原生标识的末击。玩家把轴截在中间段，不能据此判定最后一击命中。
    if (!slots && !row.skipped && component.type === 'normal' && !summon) {
      if (contacts?.finish&&contacts.finishIndex===undefined&&!fullRelease) battle.dispatch({ kind: contacts.finish, actor, skill, cast, action: contacts.enhancedBasic ? '强化普攻' : action });
    }
    journal?.hit();
    // 仅录星鸣第一组的旧轴仍需为下次蓄力保留蓄电；完整轴在第 76 帧命中之后获得。
    if(!row.skipped&&component.nativeElementId===108003155&&casts[index+1]?.cast!==cast)
      battle.dispatch({kind:'skillEffect',actor,cast,action,skill});
    if(!row.skipped&&component.castGroup==='19900812:follow') battle.dispatch({kind:'mapleDamage',actor,cast,action,skill});
    if(!row.skipped&&component.nativeElementId===199008040) {
      battle.dispatch({kind:'mapleField',actor,cast,action,skill});
      // 本体末击后先获连击，再判断喵呜斗志。星鸣检查连击时不重新授予固定攻击。
      if(signal?.kind==='comboCast')battle.dispatch({kind:'combo',actor,cast,action,skill});
    }
    for (const [element, count] of Object.entries(resources.paid)) battle.dispatch({ kind: 'spend', actor, element, count, cast, action, skill });
    if (signal && signal.kind!=='hellfire' && signal.afterHit === undefined) battle.dispatch({ kind: signal.kind, actor, cast, action, skill });
    if (row.windGained) battle.dispatch({ kind: 'wind', actor, cast });
    for (const [element, count] of Object.entries(resources.gained)) if(!earthOnHit&&element!==early&&!(element==='风'&&signal?.kind==='bond'&&signal.afterHit&&!resources.paid.风))battle.dispatch({ kind: 'gain', actor, element, count, cast, action });
    if (!earthOnHit&&(Object.keys(resources.paid).length || Object.keys(resources.gained).length)) {
      battle.dispatch({ kind: 'inventory', actor, cast, inventory: resources.after });
    }
    rows[index]=parts;
  }
  return { rows, hitSequence:hands?.order, pairs, interleaved, changes: journal?.changes, staggerNotes, final: current(), uncertain: [...battle.uncertain], gearShields, chaseShieldRows, heals };
}

export function timelineCache(options: TimelineOptions = {}, damageOnly = false) {
  // 所有库存分支共用一个按轴行数计费的缓存，避免每份账本各自保留几十条完整时间线。
  const ids = new WeakMap<ReturnType<typeof prepareAxis>, number>();
  let sequence = 0, rowsHeld = 0;
  const cache = new Map<string, ReturnType<typeof compileTimeline>>();
  const rowBudget = 4096;
  const panelFor = damageOnly ? scoringPanels() : applyBonuses;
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
        if (kind==='resistanceReduction' || kind==='vulnerability' && entry.element) {
          const key=kind==='resistanceReduction'?kind:'vulnerabilityElement';
          const map=combined[key],element=entry.element!;
          combined[key] = { ...map, [element]: (map?.[element] ?? 0) + value };
          continue;
        }
        const current = combined[kind] ?? 0;
        const applied = kind === 'defenseReduction' || kind === 'flatDefenseReduction' ? Math.max(0, value - current)
          : kind === 'breakNonOverload' ? Math.min(value, Math.max(0, 60 - current)) : value;
        if (applied !== value) modifiers = modifiers.flatMap(m => m !== entry ? [m] : applied ? [{ ...m, value: applied }] : []);
        combined[kind] = current + applied;
      }
      const result = { ...state, modifiers, panel: panelFor(stats, state.bonuses), mods: combined };
      snapshots.set(state, result);
      return result;
    }
    const critical = stats.axisSources.filter(s => criticalRules[s.id]);
    const distribution = critical.length ? criticalBranches(stats, critical, damageOnly) : null;
    const rows: HitGroup[][] = [];
    for (const i of timeline.hitSequence??timeline.rows.keys()) {
      const parts=timeline.rows[i];
      if (rows[i]) continue; // 后一组已和前一组按帧一起结算，不再推进一次暴击分支。
      const time = plan.rows[i].time;
      if (time !== undefined) distribution?.advanceTime(time);
      const pair = timeline.pairs?.get(i);
      if (pair) {
        assignFrames(pair,plan.rows,timeline.rows,rows,resolve,distribution?.split);
        continue;
      }
      if (i && followsParent(plan.rows[i])) {
        const combo = plan.rows[i].component;
        rows[i] = rows[i - 1].map(({ component, ...branch }) => ({
          component: component.hits === combo.hits ? combo : { ...combo, hits: component.hits }, ...branch,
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
