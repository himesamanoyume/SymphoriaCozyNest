import { periodic } from '../combat/engine/clock';
import { pulseRecovery, travelerRecovery, type RecoveryState } from '../combat/rules/recovery';
import type { RotationActorBuild } from './types';
import { vitalitySpawnMs } from '../data/combatRules';
import { triggerCount } from '../combat/rules/petConditions';

export interface ActorEnergy extends RecoveryState {
  hero: number;
  heroMax: number;
  pet: number;
  petMax: number;
  petBoostUntil?: number;
  // 每名角色目前仅一个周期来源。续期替换整个记录，搜索分支可安全共享旧值。
  pulse?: Readonly<{ skill: string; since: number; offsets?:readonly number[] }>;
  petPulse?: Readonly<{ skill:string; since:number; cast:number; heals:readonly number[]; shield?:number }>;
}

export function startPulse(pool: ActorEnergy, skill: string, kind: string, time: number, native=false) {
  if (skill === '10101013') skill = '10101061';
  if (!periodic[skill] || kind !== (skill === '10800222' ? '星携技' : skill === '10800312' ? '星鸣技' : '星决技')) return;
  // since 为第一个周期边界的前一格。立即触发的首跳由施放事件派发，(from,to] 不会重复计入。
  let offsets=native?periodic[skill].offsets:undefined;
  const prior=pool.pulse;
  if(skill==='10800222' && offsets && prior?.skill===skill && prior.offsets) {
    // 同一来源只容纳一个活力之灵。重召的起手到生成之间旧灵仍可治疗。
    const remaining=prior.offsets.map(ms=>prior.since+ms-time).filter(ms=>ms>0&&ms<vitalitySpawnMs);
    if(remaining.length)offsets=[...remaining,...offsets];
  }
  pool.pulse = { skill, since: time-(periodic[skill].immediate?periodic[skill].interval*1000:0),offsets };
}

export function restore(pool: ActorEnergy, amount: number) {
  pool.hero = Math.min(pool.heroMax, pool.hero + amount);
}

export function petPulse(actor: RotationActorBuild, from: number, to: number) {
  return (actor.petResources?.per20Seconds ?? 0) * Math.max(0, triggerCount(to,20000) - triggerCount(from,20000));
}

export function restorePet(pool: ActorEnergy, amount: number) {
  pool.pet = Math.min(pool.petMax, pool.pet + amount);
}

// 同一演奏在目标3和4各注入一次，元素掩码4。两边独立筛风属性，不按搭档属性代替奇波。
export function restoreSong(actors:readonly RotationActorBuild[],pools:Map<number,ActorEnergy>,percent:number){
  for(const member of actors){
    const pool=pools.get(member.index)!;
    if(member.heroElements?.includes('风'))restore(pool,pool.heroMax*percent/100);
    if(member.petCombat?.elements.includes('风'))restorePet(pool,pool.petMax*percent/100);
  }
}

/** 多个治疗源共用时间线。预览能量时不派发，只有实际推进时间才提交事件。 */
export function healingPulses(pools: Map<number,ActorEnergy>, from:number, to:number) {
  const due: {time:number; owner:number; skill:string; petCast?:number; shield?:boolean}[]=[];
  if (to<=from) return due;
  for (const [owner,{pulse,petPulse}] of pools) {
    if(petPulse){
      const {skill,since,cast,heals,shield}=petPulse;
      if(shield!==undefined&&since+shield>from&&since+shield<=to)due.push({owner,skill,time:since+shield,petCast:cast,shield:true});
      for(const offset of heals)if(since+offset>from&&since+offset<=to)due.push({owner,skill,time:since+offset,petCast:cast});
    }
    if (!pulse) continue;
    const {since,skill}=pulse;
    const rule=periodic[skill];
    if (!rule?.heal) continue;
    if (pulse.offsets) {
      for (const offset of pulse.offsets) if (since+offset>from && since+offset<=to) due.push({owner,skill,time:since+offset});
      continue;
    }
    const interval=rule.interval*1000;
    for (let i=Math.max(1,Math.floor((from-since)/interval)+1);i<=rule.ticks && since+i*interval<=to;i++) {
      due.push({owner,skill,time:since+i*interval});
    }
  }
  return due.sort((a,b)=>a.time-b.time);
}

/** 只计算 (from, to] 内已到点的回能，起手校验可预览，不给跳过的动作预付时间或能量。 */
export function pulseGains(actors: readonly RotationActorBuild[], pools: Map<number, ActorEnergy>,
  active: number | undefined, from: number, to: number) {
  if (to <= from) return;
  let gains: Record<number, number> | undefined;
  const add = (index: number, amount: number) => {
    gains ??= {};
    gains[index] = (gains[index] ?? 0) + amount;
  };
  for (const actor of actors) {
    const grade = actor.grade ?? 0, owner = actor.index;
    const passive = travelerRecovery(actor.heroId, grade, from, to);
    if (passive) add(owner, passive);
    const pulse = pools.get(owner)?.pulse;
    if (!pulse) continue;
    const { since, skill } = pulse;
    const rule = periodic[skill];
    const count = (time: number) => pulse.offsets ? pulse.offsets.reduce((n,ms)=>n+Number(since+ms<=time),0)
      : Math.min(rule.ticks, Math.max(0, Math.floor((time - since + 1e-6) / (rule.interval * 1000))));
    const ticks = count(to) - count(from);
    if (!ticks) continue;
    pulseRecovery(skill, grade, rule.energy ?? 0, 0,
      (_, __, n) => { for (const member of actors) add(member.index, ticks * n); },
      (_, __, n) => add(owner, ticks * n),
      (_, __, n) => { if (active !== undefined) add(active, ticks * n); });
  }
  return gains;
}

export function applyGains(pools: Map<number, ActorEnergy>, gains: ReturnType<typeof pulseGains>) {
  if (gains) for (const [index, amount] of Object.entries(gains)) restore(pools.get(Number(index))!, amount);
}
