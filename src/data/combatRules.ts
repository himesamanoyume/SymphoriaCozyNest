import rules from './combat-rules.json';
import type { AffixEntry, Equipment, HeroData, MainStat } from '../logic/loadout';

// 来自同一批客户端表。两页和求解 Worker 共用，不需为毕业搭配下载整份排轴数据。
export const combatVersion = rules.version;
export const petTimings:Readonly<Record<string,import('../rotation/types').RotationTiming>>=rules.petTimings;
export const damageTags:Readonly<Record<number,readonly number[]>>=rules.precision.damageTags;
export const petScales:Readonly<Record<string,Record<string,{
  source:string; element:number; formula:number; levels:readonly (readonly number[])[];
}>>>=rules.precision.petScales;
export const propertyProfiles: Readonly<Record<string, {
  attribute: number; mode: number; formula: number; time: number; levels: Record<number, readonly number[]>;
}>> = rules.precision.profiles;
export const contactFrames: Readonly<Record<string, Record<number, { player: number; frames: readonly number[] }>>> = rules.precision.contacts;
export const paymentFrames:Readonly<Record<string,number>>=rules.precision.payments;
export const paidVariants:Readonly<Record<number,number>>=rules.precision.paidVariants;
export const {earth:earthFrame,balance:balanceTiming,forest,projectileRoots}=rules.precision;
export function vineElement(skill?:string) {
  return skill==='50020701'?500207001:skill==='50020801'?500208001:skill==='50020901'?forest.element:undefined;
}
export const {coffin:coffinTiming,behavior:summonBehavior}=rules.precision;
export const petEventFrames:Readonly<Record<string,{
  buff?:number; mark?:number; self?:number; payment?:number; launch?:number; debuff?:number; execute?:number;
  shots?:readonly number[]; rings?:readonly (readonly number[])[]; beamElement?:number;
  bursts?:readonly (readonly number[])[]; impact?:number; reset?:readonly number[];
}>>=rules.precision.petEvents;
export const repeatWindows:Readonly<Record<string,Record<number,{frame:number;frames:number;interval:number}>>>=rules.precision.repeatWindows;
export const {wind:windTiming,collision:projectileContacts}=rules.precision;
export const misaTiming=rules.precision.misa;
export const misaResistance={木:-misaTiming.resistance[0].param/100,风:-misaTiming.resistance[1].param/100};
export const launchTracks:Readonly<Record<string,{player:number;element:number;shots:readonly {frame:number;delay:number;bullet:number}[]}>>=rules.precision.launches;
export interface BridgeWindow { player:number; start:number; end:number; inputs:string; target?:string; index?:number }
export const bridgeWindows:Readonly<Record<string,readonly BridgeWindow[]>>=rules.precision.bridges;
export const basicLinks:Readonly<Record<string,readonly {target:string;start:number;group:number}[]>>=rules.precision.basicLinks;
export const jointInputFrames:Readonly<Record<string,number>>=rules.precision.joint.locks;
export const jointTrackGroups:Readonly<Record<string,number>>=rules.precision.joint.groups;
export const markEffects = rules.precision.marks;
export const { healingPulse, mittiPulse, spirit: spiritTiming, vitality } = rules.precision;
// 战场物图的 Delay 单位没有执行证据。按生成时启动子动作估算，分帧先相加后取整。
export const vitalityTimes=vitality.frames.map(frame=>Math.round((vitality.spawn+frame)*1000/vitality.fps));
export const vitalitySpawnMs=Math.round(vitality.spawn*1000/vitality.fps);
export const buffFrames:Readonly<Record<string,readonly number[]>>=rules.precision.buffs;
export const burnTicks = Math.floor(markEffects.burn.duration / markEffects.burn.interval);

/** 公式 3、5 分别给百分比和面板原值；两种都以基点传给现有增益规则。 */
export function propertyBp(element: number, level: number) {
  const p=propertyProfiles[element], values=p?.levels[level];
  if (!values || ![3,5].includes(p.formula)) throw Error(`缺少属性变更参数 ${element} Lv${level}`);
  return values[0];
}
export const overloadCritical = rules.overloadCritical;
export const mastery=rules.mastery;
const limits:Readonly<Record<string,readonly (number|null)[]>> = rules.limits;
export function boundedAttribute(id:string, value:number) {
  const range = limits[id];
  return range ? Math.min(range[1] ?? Infinity, Math.max(range[0] ?? -Infinity,value)) : value;
}
/** 防御基准取同级三种敌人共用的成长模板。攻方等级参与防御乘区是估算。 */
export function defenseReference(level:number) {
  return rules.defenseReference[Math.max(1,Math.min(rules.defenseReference.length,Math.round(level)))-1];
}
export function levelPressure(difference: number, stagger = false) {
  if (!(difference > 0)) return 1;
  const index = Math.min(rules.pressure.length, Math.round(difference)) - 1;
  return rules.pressure[index]?.[stagger ? 1 : 0] ?? 1;
}
export const heroProfiles: Readonly<Record<string, { name: string; profession: string }>> = rules.heroProfiles;
export const minCooldownBp = rules.minCooldownBp;
export const soulEffects: Readonly<Record<string, readonly number[]>> = rules.soulEffects;
export const soulHash = rules.soulHash;
type GearItem = Pick<Equipment, 'name' | 'slot' | 'maxLevel' | 'maxStar' | 'rarityLabel' | 'entries'> & {
  setId: string; main: (Omit<MainStat, 'levels'> & { values: number[] })[];
};
export const gear: {
  items: Record<string, GearItem>;
  quality: Equipment['quality'];
  entries: AffixEntry[];
  sets: Record<string, { name: string; pair: string; full: string; attributes: Record<string, number>; description: string }>;
  effects: Record<string, readonly number[]>;
} = { ...rules.gear, entries: rules.gear.entries as AffixEntry[] };
export const equalHitGroups: Readonly<Record<string, { elements: number[]; hits: number }>> = rules.equalHitGroups;
export const heroGrades: Readonly<Record<string, Record<number, HeroData['grades'][number]>>> = rules.heroGrades;
export const heroCosts: Readonly<Record<string, { cooldownMs: number; energyCost: number; charges?: number }>> = rules.heroCosts;
export const petSkills: Readonly<Record<string, { technique: string; joint: string; cooldown: number; special: boolean }>> = rules.petSkills;
export const restraint: Readonly<Record<string, Record<string, number>>> = rules.restraint;
