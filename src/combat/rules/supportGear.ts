import { createBattle, type Event } from '../engine/events';
import { supportHealCount } from '../formulas/healing';
import { paidHits, type SupportPlan, type SupportStep } from '../optimizer/supportPlan';
import { heavyContacts } from './preparation';
import { compileAxisEffects, type AxisSource, type Bonus, type EffectProgram } from './axisEffects';
import type { PlannedCast } from '../../logic/team';
import { partyTimedIds } from './gear';
import { transferReactions } from './transferWindows';
import { preparationClock } from './supportFacts';
import { supportShield } from './katalu';
import { darkResidue, gainEvents, residuePayment, waterPayment, waterResonance } from './marks';

// 常规效果的支援资格从条款生成；仅特殊状态机和全队盾单列。
export const supportGearIds = new Set([...partyTimedIds, '19998209', '19998211', '1900190', '1900780', '1901090']);
export interface ActiveBonus {
  effect: Bonus;
  count: number;
  seconds?: number;
  begins?: number;
  /** 受治疗者的增益由原施放者续期；不等首跳时，首次到点前不生效。 */
  refreshOnHeal?: string;
  pending?: boolean;
  /** 只在确认是该支援动作新破坏目标时移交。 */
  requiresBreak?: boolean;
}
const durationCache = new WeakMap<EffectProgram, Map<string, number>>();
export function durationOf(program: EffectProgram, status: string) {
  let durations = durationCache.get(program);
  if (!durations) {
    durations = new Map();
    for (const trigger of program.triggers) for (const action of trigger.actions) {
      if ('grant' in action && action.grant.seconds !== undefined) durations.set(action.grant.id, action.grant.seconds);
    }
    durationCache.set(program, durations);
  }
  return durations.get(status);
}
export interface PartyShield {
  source: number;
  level: number;
  active: number | 'main';
  phase: 'leave' | 'enter';
  step: number;
}
export function withTransfers(gear: PreparedGear | undefined, transfers: readonly ActiveBonus[]): PreparedGear | undefined {
  if (!transfers.length) return gear;
  const base = gear ?? { key: '', gained: [], uncertain: [], active: [] };
  const key = transfers.map(({ effect, count, seconds, begins }) => {
    const { source, ...values } = effect;
    return [source.id, source.member, source.label, count, seconds, begins, values];
  });
  return { ...base, active: [...base.active, ...transfers], key: `${base.key}|${JSON.stringify(key)}` };
}

export interface PreparedGear {
  residue?: number;
  waterStacks?: number;
  waterPayments?: readonly number[];
  key: string;
  /** 准备期授权，等主控实际事件发生才执行。 */
  reactions?: EffectProgram;
  /** 准备期已指定的破坏者；目标是否允许破坏由时间线裁定，不倒灌轴首奇波。 */
  breaker?: { member: number; skill: string };
  pulses?: import('../engine/clock').SupportPulse[];
  shields?: PartyShield[];
  petShield?: string;
  soulHeals?: { source: number; skill: string; step: number; level: number }[];
  active: ActiveBonus[];
  shared?: AxisSource;
  gained: string[];
  uncertain: string[];
}

/** 各携带者独立重放，同一动作仅使用该分支的到账和支付。无时间戳时不补冷却、不补派生。 */
export function prepareSupportGear(plan: SupportPlan, casts: readonly PlannedCast[][], sources: AxisSource[][],
  compile = compileAxisEffects): PreparedGear {
  const active: ActiveBonus[] = [];
  const uncertain = new Set<string>();
  const steps = plan.steps ?? [];
  const confirmed = steps.find(s => s.ultimateBreak && !s.extension && !s.chase && s.skill.endsWith('13')
    && casts[s.member]?.some(c => c.id === s.skill && c.kind === '星决技' && c.times > 0));
  const breaker = confirmed && { member: confirmed.member, skill: confirmed.skill };
  const gained = new Set<string>();
  if (plan.petReceipts?.length) {
    for (const { receipt } of plan.petReceipts) for (const [el, count] of Object.entries(receipt.gained)) {
      if (count > 0) gained.add(el);
    }
  } else {
    // 旧预览没有逐次收据，只能由余量和实付还原种类。
    for (const [el, count] of Object.entries(steps[0]?.before ?? plan.opening)) if (count > 0) gained.add(el);
    if (plan.petPaid) gained.add(plan.petPaid.element);
    for (const request of plan.petRequests ?? []) if (request.payment) gained.add(request.element);
  }
  for (const step of steps) {
    for (const el of Object.keys(step.gained)) gained.add(el);
    for (const el of Object.keys(step.later)) gained.add(el);
    if (step.derived) for (const el of Object.keys(step.derived.gained)) gained.add(el);
  }
  let shared: AxisSource | undefined;
  // 局部重放也必须遵循真实出场顺序。全队盾每人各得一份，但只向到账时的在场者转发触发事件。
  let shields: PartyShield[] | undefined;
  let soulHeals: PreparedGear['soulHeals'];
  const order = sources.some(gear => gear.some(s => s.id === '1900780'))
    ? new Set([...steps.map(s => s.member), ...sources.keys()]) : sources.keys();
  for (const member of order) {
    const gear = sources[member];
    if (!gear?.length) continue;
    // 「热火朝天」没有在场限制：奇波与队友阶段已获得的种类延续到主控，新增种类继续触发。
    const heat = gear.find(s => s.id === '1900790');
    if (heat && (!shared || heat.level > shared.level)) shared = heat;
    const program = compile(gear.filter(s => s !== heat));
    if (!program.triggers.length) continue;
    const battle = createBattle(program.triggers);
    const times = gear.some(s => s.id === '1900320' || s.id === '1900420') ? preparationClock(steps, member) : undefined;
    // 规则在携带者的局部视角下运行，main 指该携带者；仅导出全队或受治疗者的部分。
    const actor = 'main';
    for(const shield of plan.petShields??[])if(!shield.main&&shield.member===member)
      battle.dispatch({kind:'shield',actor,skill:shield.skill,action:'奇波特技',target:actor});
    for (const shield of shields ?? []) if (shield.active === member) {
      battle.dispatch({ kind: 'shield', actor: 'party', skill: '1900780', target: actor });
    }
    // 印记次数与超限命中次数是两套口径，不能扫描拼接出来的动作说明决定是否命中。
    function pay(step: SupportStep, event: Omit<Event, 'kind'>) {
      for (const payment of step.paid) {
        const { element, count } = payment, hits = paidHits(step, payment);
        if (!hits) continue;
        battle.dispatch({ ...event, kind: 'spend', element, count });
        for (let hit = 1; hit <= hits; hit++) battle.dispatch({ ...event, kind: 'hit', damageType: 'overload', element, hit });
      }
    }
    let cast = 0, indexInPlan = 0;
    for (const step of steps) {
      if (step.member !== member) continue;
      // 追击用独立的施放与支付事件，不能冒充星鸣或普通攻击。
      if (step.chase) {
        const event = { actor, cast: ++cast, action: '追击', skill: step.skill, inventory: step.before };
        battle.dispatch({ ...event, kind: 'chase' });
        pay(step, event);
        continue;
      }
      // replayCasts 按步骤排除追击后逐项重建。同一技能 ID 的补弹重击和强化普攻不能取首项冒充。
      const sequence = casts[member], next = sequence[indexInPlan++];
      const action = next?.id === step.skill && next.charge === step.charge ? next
        : !step.extension && sequence.find(c => c.id === step.skill && c.charge === step.charge);
      if (!action) continue;
      const skill = step.skill;
      const time = times?.get(step);
      if (step.guard && time !== undefined) battle.dispatch({ actor, cast: ++cast, kind: 'cast',
        action: step.guard, skill: `${skill.slice(0, 6)}22`, time: 0 });
      const target = action.kind === '星携技' ? action.phase : undefined;
      for (let i = 0; i < action.times; i++) {
        const event = { actor, cast: ++cast, skill, action: action.kind, inventory: step.before, time };
        const events = battle.dispatch({ ...event, kind: 'cast', target });
        if (target && events.some(e => e.kind === 'shield' && e.skill === '1900780')) {
          const index = steps.indexOf(step), next = steps[index + 1]?.member ?? 'main';
          const recipient = target === 'leave' && plan.leaveShield !== 'before' ? next : member;
          (shields ??= []).push({ source: member, level: gear.find(s => s.id === '1900780')!.level,
            phase: target, active: recipient, step: index });
        }
        if (events.length > 1) for (const e of events) if (e.kind === 'heal' && e.skill) {
          (soulHeals ??= []).push({ source: member, skill: e.skill, step: steps.indexOf(step), level: gear.find(s => s.id === e.skill)!.level });
        }
        // 忒拉拉派生只治疗本人，不能将受治疗者套装移交给主控。
        const healCount = step.extension === 'igniteHeavy' ? 0 : supportHealCount(skill, plan.waitForHeal, step.extension);
        for (let heal = 0; heal < healCount; heal++) {
          battle.dispatch({ ...event, skill, kind: 'heal', target: actor });
        }
        if (supportShield(step)) battle.dispatch({ ...event, kind: 'shield', target: actor });
        // 飞行试验读每次重击命中前的雷库存。直击与施放次数分开，焰火引爆和闪电球不算新的重击。
        if (action.kind === '重击' && program.triggers.some(rule => rule.on.kind === 'heavyContact')) {
          const contact = heavyContacts(step.extension);
          if (contact) for (let hit = 1; hit <= contact.hits[i]; hit++) {
            battle.dispatch({ ...event, kind: 'heavyContact', hit, damageType: 'normal', element: contact.element });
          }
        }
        // 兰香子星鸣的砸地由木棺命中；星决暗伤和离场冰伤才有角色本体的同级记录。
        if (skill === '10101422' || skill === '10101413') battle.dispatch({ ...event, kind: 'hit',
          damageType: 'normal', element: skill === '10101422' ? '冰' : '暗' });
      }
      const event = { actor, cast, skill, action: action.kind, time };
      if (step === confirmed) battle.dispatch({ ...event, kind: 'break' });
      for (const [element, total] of Object.entries(step.gained)) for(const count of gainEvents(skill,element,total)) battle.dispatch({ ...event, kind: 'gain', element, count });
      pay(step, event);
      for (const [element, count] of Object.entries(step.later)) battle.dispatch({ ...event, kind: 'gain', element, count });
      if (step.derived) {
        const source = { ...event, skill: step.derived.skill };
        for (const [element, count] of Object.entries(step.derived.gained)) battle.dispatch({ ...source, kind: 'gain', element, count });
        for (const { element, count } of step.derived.paid) {
          battle.dispatch({ ...source, kind: 'spend', element, count });
          battle.dispatch({ ...source, kind: 'hit', damageType: 'overload', element });
        }
      }
      for (const seed of step.seeds ?? []) for (let i = 0; i < seed.heals; i++) {
        battle.dispatch({ actor, cast: ++cast, action: '拾取', kind: 'heal', target: actor });
      }
    }
    for (const id of battle.uncertain) uncertain.add(id);
    for (const effect of program.bonuses) {
      const count = battle.stacks(effect.status);
      if (!count || !effect.recipient || (effect.blockedBy && battle.stacks(effect.blockedBy))) continue;
      // 无准备阶段时钟时以交接为计时起点，保留同一状态的规则时长。
      active.push({ effect, count, seconds: durationOf(program, effect.status), ...(effect.source.id === '1901060' && { requiresBreak: true }) });
    }
  }
  const reactions = plan.steps?.some(step => step.skill === '11200113'||step.skill==='11100112') ? transferReactions(casts) : undefined;
  // 主控奇波的显式请求和 petPaid 是同一笔付款。按交接起计时，不回流到此前的奇波伤害。
  // 水共鸣以付款包计上限：一次付两枚仍只占一个实例。按奇波先手、主控奇波、支援角色的交接顺序。
  const payments=[...plan.petRequests?.flatMap(r=>!r.main&&r.payment?[r.payment]:[])??[],
    ...plan.petPaid?[plan.petPaid]:[],...plan.payments];
  const residue=Math.min(darkResidue.max,payments.reduce((n,p)=>n+residuePayment(p.skill,p.element,p.count),0));
  const waterPayments=payments.map(p=>waterPayment(p.skill,p.element,p.count)).filter(Boolean).slice(-waterResonance.max);
  const waterStacks=waterPayments.reduce((n,v)=>n+v,0);
  const petShield=plan.petShields?.find(s=>s.main)?.skill;
  const key = JSON.stringify([active.map(({ effect, count }) => [effect.status, effect.source.level, effect.source.label, count]),
    shared?.label, [...gained], [...uncertain], shields?.some(s => s.active === 'main') || false,
    reactions?.bonuses.map(b => [b.status, b.source.level, b.attributes]), breaker,residue,waterPayments,petShield]);
  return { key, active, shared, gained: [...gained], uncertain: [...uncertain], shields, petShield, soulHeals, reactions, breaker,residue,waterStacks,waterPayments };
}

/** 同一状态跨携带者暂取已触发的最高值，不按队伍顺序抢占，也不把不同条款相加成重复收益。 */
export function strongestBonuses<T extends Pick<ActiveBonus,'effect'|'count'>>(bonuses: T[]): T[] {
  const result = new Map<string, T>();
  const strength = ({ effect, count }: T) => count *
    (effect.allElement ?? effect.overloadDamage ?? Object.values(effect.attributes ?? {})[0] ?? 0);
  for (const bonus of bonuses) {
    const { status, attributes } = bonus.effect;
    const key = attributes ? `${status}:${Object.keys(attributes).join(',')}` : status;
    const previous = result.get(key);
    if (!previous || strength(bonus) > strength(previous)) result.set(key, bonus);
  }
  return [...result.values()];
}
