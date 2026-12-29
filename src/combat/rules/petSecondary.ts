import type { DamageComponent } from '../../logic/skills';
import { computeDamage, roundExpectation, type DamageResult, type TargetProfile, type TeamMods } from '../../logic/damage';

interface PeriodicExtra {
  intervalMs: number;
  limit: number;
  layerId?: number;
  keepExisting?:boolean;
}
interface Extra {
  periodic?: PeriodicExtra;
  name: string;
  ratio: number;
  hits: number;
  element?: string;
  pierce?: boolean;
}
interface Proc {
  chance: number | 'critical';
  cap?: number;
  element?: string;
  attacks: Extra[];
  oncePerCast?: boolean;
  incoming?: boolean;
}
const bleed: Extra = { name: '裂伤', ratio: 2, hits: 30, periodic:{intervalMs:1000,limit:3,layerId:14003} };
const poison: Extra = { name: '中毒', ratio: 0.4, hits: 30, periodic:{intervalMs:1000,limit:9,layerId:14001}, pierce: true };
const burning: Extra = { name:'燃烧',ratio:4,hits:16,element:'火',periodic:{intervalMs:1000,limit:1} };
/** 公式 200001：严格大于 Z，Unity 整数抽样为 0..9999。联机提供者按相同区间估算。 */
export const randomAbove=(z:number)=>(9999-z)/10000;
export const nebulaChance=randomAbove(8000);
const procs: Record<string, Proc> = {
  '5101102': { chance: randomAbove(9000), incoming: true, cap: 1, attacks: [{...burning,name:'燃火外壳 · 燃烧'}] },
  // 随机四选一。按等概率估算，伤害端只计中毒与裂伤的边际期望，不再逐击抽取。
  '5101604': { chance: nebulaChance/4, oncePerCast: true, attacks: [poison, bleed] },
  '5101204': { chance: randomAbove(8000), attacks: [{ name: '撕裂之爪', ratio: 46, hits: 1 }] },
  '5101206': { chance: 'critical', cap: 3, attacks: [bleed] },
  '5101319': { chance: randomAbove(7000), cap: 1, attacks: [{ name: '诅咒', ratio: 4, hits: 5, periodic:{intervalMs:2000,limit:1,keepExisting:true} },
    { name: '诅咒 · 结束', ratio: 12, hits: 1, periodic:{intervalMs:10000,limit:1,keepExisting:true} }] },
  '5101226': { chance: randomAbove(9000), cap: 1, attacks: [burning] },
  '5101515': { chance: randomAbove(8500), cap: 9, element: '木', attacks: [poison] },
};
// 播放器 0：同框先结算直击。影蝠另一个同帧槽按槽序估算，夜蝠施加晚于末击。
export const bleedTiming:Readonly<Record<string,{frame:number;contacts:number}>>={
  '50036001':{frame:206,contacts:8},'50057401':{frame:136,contacts:5},'50057501':{frame:117,contacts:10},
  '50059903':{frame:17,contacts:1},'50060003':{frame:23,contacts:1},'50060103':{frame:28,contacts:3},
};
const inflicted: Record<string, Extra> = Object.fromEntries(Object.keys(bleedTiming).map(id=>[id,bleed]));
inflicted['50060201']={...poison,periodic:{intervalMs:1000,limit:9,layerId:500602035}};
export type ExtraPhase='all'|'application'|'traits'|'contact';
export const petProcIds = new Set(Object.keys(procs));
export const contactDots = new Set(['5101206','5101515','5101226','5101319']);
export const petAilmentIds = new Set(Object.keys(inflicted));
export const inflictsBleed = (skill: string) => inflicted[skill] === bleed;

/** 逐次独立抽取，超过层数上限的概率并入最高档。不同施放分支独立计算，不先平均暴击率。 */
export function procDistribution(chances: readonly number[], maximum = chances.length) {
  let state = [1];
  for (const p of chances) {
    const next = Array(Math.min(state.length + 1, maximum + 1)).fill(0) as number[];
    for (const [n, weight] of state.entries()) {
      next[n] += weight * (1 - p);
      next[Math.min(n + 1, maximum)] += weight * p;
    }
    state = next;
  }
  return state;
}

export interface PetOutcome {
  probability:number; labels:string[]; result:DamageResult; layers?:number; branch?:number;
  /** 同一起点中，最后一次成功时间不同的分支会在不同时刻失效。 */
  until?:number;
  /** 在该持续伤害分支中，成功触发且尚在冷却的来源。 */
  locks?:Readonly<Record<number,number>>;
  expectedTicks?:number;
}
/** 允许展示层合并同面板连击；每击先结算暴击期望和分支期望再累加，与逐击扣血一致。 */
export const directPetResult=computeDamage;
export function directPetExpectation(outcomes:PetOutcome[],hits:number) {
  return hits*roundExpectation(outcomes.reduce((n,o)=>n+o.result.expected/hits*o.probability,0));
}
export interface PetPart { component: DamageComponent; damage: number; outcomes: PetOutcome[]; note?: string; periodic?: PeriodicExtra; layerResults?:DamageResult[][] }
type Branch = { panel: Record<string, number>; probability: number; labels?:string[] };

/** 只从直接攻击派生。周期按完整持续时间结算，不能回流为新的触发源或刷新本次首击面板。 */
export function secondaryParts(skill: string, traits: readonly { id: string }[], direct: readonly PetPart[], branches: readonly Branch[],
  level: number, targetFor: (element: string) => TargetProfile, mods: TeamMods, times: number, incomingHits = 0,phase:ExtraPhase='all',retainLayers=false): PetPart[] {
  const rules = phase==='application'?[]:traits.map(t => t.id).filter(id => petProcIds.has(id));
  const applied = phase==='traits'||phase==='contact'?undefined:inflicted[skill];
  if (!direct.length || (!rules.length && !applied)) return [];
  const parts: PetPart[] = [];
  const add = (source: string, attack: Extra, weights: number[][]) => {
    const { name, ratio, hits, element = '无' } = attack;
    const snapshot=phase==='contact'?'对应直击后':skill==='50060201'?'首轮雾气命中后':source===skill&&phase==='application'?'裂伤施加时':source==='5101604'?'奇波技能结束时':'特技末';
    const note = `${attack.periodic ? '持续伤害按完整跳数、逐跳普通暴击' : '额外命中按普通暴击'}，按${snapshot}面板计算，不再触发附伤。百分比穿透固定为${attack.pierce?100:0}%。`
      + (source === '5101102' ? `奇波受击${incomingHits}次，每次按9.99%概率触发燃烧，重复只刷新。` : '')
      + (source === '5101226' ? '燃烧再次触发时替换旧快照并重新计时。' : '')
      + (source === '5101319' ? '诅咒生效期间不刷新，五跳与结束段共用首次成功的快照。' : '')
      + (source === '5101604' ? '混沌星云按奇波技能结束时对单个目标抽一次，19.99%触发后冷却5秒，合击停止与四选一等概率按估算，冰冻与麻痹不折算伤害。' : '');
    const component: DamageComponent = { key: `${skill}:secondary:${source}:${parts.length}`, name, label: name, ratio, hits,
      penetrationBp:attack.pierce?10000:0,
      type: 'normal', element, basis: 'ATK', category: '奇波附伤', secondary: true, canCrit: true, sourceText: note };
    const outcomes: PetOutcome[] = [];
    const layerResults:DamageResult[][]=[];
    for (const [i, branch] of branches.entries()) {
      const panel = branch.panel;
      const layered=!!attack.periodic?.layerId;
      // 后续合并仍沿用初次面板，重新按合并后的倍率结算，不把已取整伤害乘层数。
      if(layered&&retainLayers)layerResults.push(Array.from({length:attack.periodic!.limit},(_,n)=>
        computeDamage({...component,hits:1,ratio:ratio*(n+1)},panel,level,targetFor(element),mods)));
      for (const [count, chance] of weights[i].entries()) {
        if (!chance || !count) continue;
        // 公式116先用目标层数乘倍率，每个间隔只造成一次伤害，保底和取整也只发生一次。
        const scaled=layered?{...component,ratio:ratio*count}:{...component,hits:hits*count};
        const result = computeDamage(scaled, panel, level, targetFor(element), mods);
        outcomes.push({ probability: chance * branch.probability,labels:[...branch.labels??direct[0].outcomes[i].labels,layered?`${name}${count}层`:`${name}触发${count}次`],
          result,...layered?{layers:count,branch:i}:{} });
      }
    }
    if (!outcomes.length) return;
    const damage = roundExpectation(outcomes.reduce((n, o) => n + o.probability * o.result.expected, 0)) * times;
    parts.push({ component, outcomes, damage, note, ...(attack.periodic ? {periodic:attack.periodic} : {}),...layerResults.length?{layerResults}:{} });
  };
  if (applied) add(skill, applied, branches.map(() => [0, 1]));
  for (const id of rules) {
    const rule = procs[id];
    const weights = branches.map((_, i) => {
      if (rule.incoming && typeof rule.chance === 'number') {
        const miss = Math.pow(1 - rule.chance, Math.max(0, Math.trunc(incomingHits)));
        return [miss, 1 - miss];
      }
      if (rule.oncePerCast && typeof rule.chance === 'number') return [1 - rule.chance, rule.chance];
      const chances = direct.flatMap(part => rule.element && part.component.element !== rule.element ? []
        : Array(part.component.hits).fill(rule.chance === 'critical' ? part.outcomes[i].result.critRate : rule.chance));
      return procDistribution(chances, rule.cap);
    });
    for (const attack of rule.attacks) add(id, attack, weights);
  }
  return parts;
}

/** 轴首一次施放。按首次成功分解公式116，续期只延长原时钟；替换型只保留下一次成功以前的跳伤。
 * 同一击的幸运只影响面板和暴伤，不影响这些特性的触发概率。每次直击独立抽取。 */
export function openingPeriodic(events:readonly {at:number;part:PetPart}[]):PetPart[] {
  const parts:PetPart[]=[];
  let total=0,miss=1;
  const chances=events.map(e=>e.part.outcomes.reduce((n,o)=>n+o.probability,0));
  for(const [i,{at,part}] of events.entries()){
    const {intervalMs:step,layerId,limit,keepExisting}=part.periodic!;
    const ticks=part.component.hits;
    // 聚合同层的期望跳数，避免在详情中把多次独立抽样伪装为一次触发概率。
    const counts=Array<number>(limit+1).fill(0);
    const last=events[events.length-1].at;
    if(layerId){
      if(!miss)break;
      let weights=[0,1],cursor=i+1;
      const history=[weights];
      for(let t=at+step;t<=last+ticks*step;t+=step){
        // 同帧先派发已到期的周期，再叠入这次直击。
        while(cursor<events.length&&events[cursor].at<t){
          const p=chances[cursor++];
          const next=Array<number>(limit+1).fill(0);
          for(let n=1;n<weights.length;n++){
            next[n]+=weights[n]*(1-p);
            next[Math.min(limit,n+1)]+=weights[n]*p;
          }
          weights=next;history.push(weights);
        }
        const cutoff=t-ticks*step;
        let expired:number[]|undefined,unrefreshed=1;
        if(cutoff>at){
          let j=cursor;
          while(j>i+1&&events[j-1].at>=cutoff)unrefreshed*=1-chances[--j];
          expired=history[j-i-1];
        }
        for(let n=1;n<weights.length;n++)counts[n]+=Math.max(0,weights[n]-(expired?.[n]??0)*unrefreshed);
      }
    }else if(keepExisting){
      // 这五招的单次施放最长相隔 2430ms，均短于一次诅咒；不会在本次动作中到期。
      counts[1]=ticks;
    }else{
      let kept=1,cursor=i+1;
      for(let t=1;t<=ticks;t++){
        while(cursor<events.length&&events[cursor].at<at+t*step)kept*=1-chances[cursor++];
        counts[1]+=kept;
      }
    }
    const outcomes:PetOutcome[]=[];
    for(const o of part.outcomes)for(let n=1;n<=limit;n++)if(counts[n]>0){
      const result=layerId?part.layerResults![o.branch!][n-1]:singleTick(o.result,ticks);
      const probability=o.probability*(layerId||keepExisting?miss:1);
      outcomes.push({...o,probability,result,expectedTicks:counts[n],...(layerId?{layers:n,
        labels:[...o.labels.slice(0,-1),`${part.component.name}${n}层`]}:{})});
    }
    const before=roundExpectation(total);
    total+=outcomes.reduce((s,o)=>s+o.probability*o.expectedTicks!*o.result.expected,0);
    if(outcomes.length)parts.push({...part,outcomes,component:{...part.component,key:`${part.component.key}:${i}`},
      damage:roundExpectation(total)-before,note:`${at} 毫秒${layerId?'首次触发，续层沿用首次快照':keepExisting?'首次触发，不续期':'触发，后续成功时替换'}。${part.note}`});
    miss*=1-chances[i];
  }
  return parts;
}

export function singleTick(result:DamageResult,ticks:number):DamageResult {
  return {...result,component:{...result.component,hits:result.component.hits/ticks},normal:result.normal/ticks,
    critical:result.critical/ticks,expected:result.expected/ticks};
}
