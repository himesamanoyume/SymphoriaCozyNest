import type { PetCastFacts } from './petProgram';
import type { TargetProfile } from '../../logic/damage';
import type { FactorDef } from '../../logic/petBuild';
import type { PetSkillData } from '../../logic/team';
import { minCooldownBp } from '../../data/combatRules';

export interface PetCondition {
  attributes?: Record<string, number>;
  allElement?: number;
  energy?: number;
  energyPercent?: number;
  speed?: number;
  cooldown?: number;
  cleanse?: number;
  immune?: string[];
  reduceTaken?: Record<string, number>;
  healthCost?: number;
  refresh?: boolean;
  skillDamage?: number;
  extraShots?: number;
  post?: Record<string, number>;
  postSeconds?: number;
  debuff?: 'defense' | 'attack' | 'vulnerability';
}

type Condition = (state: PetCastFacts, elapsed: number, target?: TargetProfile) => PetCondition | undefined;
// 事件 5、标签 14。后遗症的十个子属性是 51～60，不能挪到通用增伤 21。
export const petStartPenalties:Readonly<Record<string,Record<string,number>>>={
  '531067':{1001:-150},'531068':Object.fromEntries(Array.from({length:10},(_,i)=>[51+i,-250])),'531069':{7:-170},
};
const fixed = (effect: PetCondition): Condition => () => effect;
const shots = (per: number): Condition => (_, seconds) => ({ extraShots: Math.min(2, Math.floor(seconds / 20)) * per });
const low = (hp?: number) => hp !== undefined && hp >= 0 && hp < 50;
// 时间监听每次更新最多尝试一次，严格超过序号 × 周期才检查。以第一个可表示的毫秒估算更新帧。
export function triggerCount(ms:number,period:number,first=true) {
  return Math.max(0,Math.ceil(ms/period)-Number(!first));
}
export const windFreedomMs=3001;
export const openingDefensePenalty=(ms:number)=>ms>0&&(ms-1)%60000<15000;
const weak = (amount: number): Condition => ({ hpPercent },s) => s>1 && low(hpPercent) ? { attributes: { 23: amount } } : undefined;
const surge = (amount: number): Condition => (_, s) => {
  const ms=Math.round(s*1000);
  return ms>0&&(ms-1)%10000<5000 ? { attributes: { 1001: amount, 1003: amount } } : undefined;
};
const recharge = (amount: number): Condition => (_, s) => ({ energy: triggerCount(Math.round(s*1000),20000) * amount });
const spells: Record<string, Condition> = {
  '5101105': fixed({ reduceTaken: { 火: -6, 雷: -6, 其他: 20 } }),
  '5101109': f => (f.hpPercent ?? 0) > 80 ? { reduceTaken: { 全部: 60 } } : undefined,
  '5101404': (_, s) => ({ cleanse: triggerCount(Math.round(s*1000),20000) }),
  '5101401': (_, s) => {
    const bp = Math.min(40, triggerCount(Math.round(s*1000),1000)) * 60;
    return bp ? { attributes: { 1001: bp, 1003: bp } } : undefined;
  },
  '5101502': f => ({ energy: f.marksGained ?? 0 }),
  '5101602': fixed({ immune: ['裂伤', '中毒'] }),
  '5101314': f => f.tookDot ? { attributes: { 1001: 1000 } } : undefined,
  '5101213': fixed({ skillDamage: 80 }),
  '5101304': f => ({ post: { 1229: Math.min(1+(f.normalCasts??0)+(f.priorTechniques??0), 10) * 130 } }),
  '5101111': fixed({ immune: ['控制'] }),
  '5101103': fixed({ reduceTaken: { 全属性: 7 } }),
  '5101219': fixed({ post: { 1001: 2000 }, postSeconds:6 }),
  '5101322': fixed({ post: { 53: 900 }, postSeconds:8 }),
  '5101312': fixed({ post: { 60: 1400 }, postSeconds:15 }),
  '520168': (_, s) => s >= 20 ? { attributes: { 7: s >= 40 ? 1000 : 500 } } : undefined,
  '520180': shots(3), '520173': shots(6), '520181': shots(6),
  '531035': f => f.hpPercent === 100 ? { attributes: { 7: -170 } } : undefined,
  '5101617': fixed({post:{29:1800},postSeconds:16}), '5101405': fixed({post:{7:400},postSeconds:5}),
  '531096': f => f.defeatedEnemy ? { allElement: -2.5 } : undefined,
  '532062': surge(500), '532063': surge(750), '532064': surge(1000),
  '532068': f => ({ energyPercent: (f.normalCasts ?? 0) * 0.6 }),
  '532069': f => ({ energyPercent: (f.normalCasts ?? 0) * 0.9 }),
  '532070': f => ({ energyPercent: (f.normalCasts ?? 0) * 1.2 }),
  '532077': recharge(4), '532078': recharge(6), '532079': recharge(8),
  '532095': weak(2000), '532096': weak(3000), '532097': weak(4000),
  '533040': fixed({ cooldown: 8.4 }), '533041': fixed({ cooldown: 12.6 }), '533042': fixed({ cooldown: 16.8 }),
  '533801': f => f.hpPercent === 100 ? { attributes: { 3: -75 }, allElement: 40 } : undefined,
  '533802': (f, s) => s >= 10 && f.randomDebuff ? { debuff: f.randomDebuff } : undefined,
  '533804': (_, __, target) => target?.enemyCategory === 'Boss' ? { attributes: { 222: 5200 } } : undefined,
  '533805': fixed({ cooldown: 10 }), '533807': fixed({ reduceTaken: { 全属性: 5.5 } }),
  '533809': fixed({ cooldown: 10, speed: 11 }), '533810': fixed({ refresh: true }),
  '533812': fixed({ healthCost: 4 }), '533814': fixed({ attributes: { 222: 25000 } }),
  '533816': fixed({ cooldown: 10 }), '533823': fixed({ cooldown: 21 }),
  '536001': fixed({ speed: 19 }), '536015': fixed({ cooldown: 7.5 }), '536028': (f,s) => s>1 && low(f.hpPercent) ? { attributes: { 1001: 2850 } } : undefined,
  '50074702': f => (f.hpPercent ?? 0) > 80 ? { attributes: { 7: 250 } } : undefined,
};

export const petConditionIds = new Set([...Object.keys(spells),...Object.keys(petStartPenalties)]);
export function petCondition(id: string, state: PetCastFacts = {}, target?: TargetProfile) {
  return spells[id]?.(state, Math.max(0, state.elapsed ?? 0), target);
}

/** 仅明确写明「奇波特技」的冷却效率用于特技。固定回能点数与命中回复分账。 */
export function petResourceRules(traits: readonly { id: string }[], factors: readonly FactorDef[]) {
  const ids = new Set(traits.map(t => t.id));
  let cooldown = 0, speed = ids.has('5101302') ? 12 : 0, afterCast = 0, per20Seconds = 0;
  for (const f of factors) {
    const effect = petCondition(f.id, { elapsed: 20 });
    if (['533040','533041','533042','533809','533823'].includes(f.id)) cooldown += effect?.cooldown ?? 0;
    if (f.id === '536001') afterCast += effect?.speed ?? 0;
    else speed += (f.attributes['105'] ?? 0) / 100 + (effect?.speed ?? 0);
    if (['532077','532078','532079'].includes(f.id)) per20Seconds += effect?.energy ?? 0;
  }
  return { cooldown, speed, afterCast, per20Seconds, perMark: ids.has('5101502') ? 1 : 0 };
}

export function techniqueCooldownMs(base: number, efficiency: number) {
  return Math.round(base * Math.max(minCooldownBp / 10000, 100 / (100 + efficiency)));
}

/** 普通技能和特技分账。效率按间隔除以 1 + 效率估算，刷新不授权额外特技。 */
export function petResources(pet: PetSkillData, traits: readonly { id: string }[], factors: readonly FactorDef[],
  facts: PetCastFacts = {}, teamCooldown = false, target?: TargetProfile) {
  const {speed,afterCast}=petResourceRules(traits,factors);
  let efficiency = teamCooldown ? 10 : 0, energy = 0, energyPercent = 0, healthCost = 0, refresh = false;
  const effects: { id: string; effect: PetCondition }[] = [];
  const defense: Record<string, number> = {}, post: Record<string, number> = {};
  let movement = 0;
  for (const f of factors) if (f.static) {
    const attr = f.attributes;
    movement += (attr['35'] ?? 0) / 100;
    if (attr['22']) defense.全部 = (defense.全部 ?? 0) + attr['22'] / 100;
    for (const [i, el] of ['无', '火', '风', '地', '木', '冰', '水', '雷', '光', '暗'].entries()) {
      const value = attr[61 + i];
      if (value) defense[el] = (defense[el] ?? 0) + value / 100;
    }
  }
  for (const source of [...traits, ...factors]) {
    const effect = petCondition(source.id, facts, target);
    if (!effect) continue;
    effects.push({ id: source.id, effect });
    if (source.id !== '533805' || !teamCooldown) efficiency += effect.cooldown ?? 0;
    energy += effect.energy ?? 0;
    energyPercent += effect.energyPercent ?? 0;
    healthCost += effect.healthCost ?? 0;
    if (effect.refresh) refresh = true;
    if (effect.post) for (const [attr, value] of Object.entries(effect.post)) post[attr] = (post[attr] ?? 0) + value;
  }
  const skills = pet.skills.flatMap(skill => skill.category === '技能' && skill.cooldown
    ? [{ id: skill.id, title: skill.title, base: skill.cooldown, seconds: Math.round(skill.cooldown * 10000 / (100 + efficiency)) / 100 }] : []);
  return { efficiency, speed, afterCast, energy, energyPercent, healthCost, refresh, skills, effects, movement, defense, post };
}
