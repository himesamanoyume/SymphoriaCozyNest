import type { PetOutcome, PetPart } from '../combat/rules/petSecondary';

/** 替换型效果按新层替代旧层估算。公式116的合并型效果单独保留起点和原始面板。 */
export interface PeriodicStacks {
  limit: number;
  outcomes: PetOutcome[];
  /** 更晚施加的同名效果占用后，当前来源还能保留 0..limit 层的概率。 */
  available: number[];
  layerId?:number;
  layerResults?:PetPart['layerResults'];
  until?:number;
}

export function periodicStacks(limit:number, ticks:number, outcomes:PetOutcome[],layerId?:number,layerResults?:PetPart['layerResults'],until?:number): PeriodicStacks {
  const available=Array<number>(limit+1).fill(0);
  available[limit]=1;
  return {limit,available,layerId,layerResults,until,outcomes:outcomes.map(o=>({...o,result:{...o.result,
    component:{...o.result.component,hits:o.result.component.hits/ticks},normal:o.result.normal/ticks,
    critical:o.result.critical/ticks,expected:o.result.expected/ticks}}))};
}

/** 旧时钟仍然有效的分支互斥。命中则合层续期，未命中则保留旧到期时刻。
 * 只在原先没有该效果的分支上新建时钟；混沌星云等概率来源不能无条件续期。 */
export function mergeLayers(prior:PeriodicStacks,incoming:PeriodicStacks) {
  const weights=Array<number>(incoming.limit+1).fill(0);
  for(const o of incoming.outcomes)weights[o.layers!]+=o.probability;
  const miss=Math.max(0,1-weights.reduce((a,b)=>a+b,0));
  const merged=new Map<number,PetOutcome>();
  for(const o of prior.outcomes)for(let n=1;n<weights.length;n++){
    if(!weights[n])continue;
    const branch=o.branch!,layers=Math.min(prior.limit,o.layers!+n);
    const key=branch*(prior.limit+1)+layers;
    const old=merged.get(key),probability=o.probability*weights[n];
    if(old)old.probability+=probability;
    else merged.set(key,{branch,layers,probability,result:prior.layerResults![branch][layers-1],
      labels:[...o.labels.slice(0,-1),`${o.result.component.name}${layers}层`]});
  }
  const kept=miss>1e-12?prior.outcomes.map(o=>({...o,probability:o.probability*miss})):[];
  return {kept,merged:[...merged.values()]};
}

export function reserveNewStacks(prior:PeriodicStacks, newer:PeriodicStacks): PeriodicStacks {
  const occupied=Array<number>(newer.limit+1).fill(0);
  for (const o of newer.outcomes) occupied[o.result.component.hits]+=o.probability;
  occupied[0]=Math.max(0,1-occupied.reduce((sum,p)=>sum+p,0));
  const available=Array<number>(prior.limit+1).fill(0);
  for(const [space,weight] of prior.available.entries()) if(weight) {
    for(const [count,chance] of occupied.entries()) if(chance) available[Math.max(0,space-count)]+=weight*chance;
  }
  return {...prior,available};
}

export function remainingOutcomes(stacks:PeriodicStacks) {
  const result:PetOutcome[]=[];
  for (const o of stacks.outcomes) {
    const full=o.result.component.hits;
    const weights=Array<number>(full+1).fill(0);
    for(const [space,chance] of stacks.available.entries()) weights[Math.min(full,space)]+=chance;
    for(let hits=1;hits<=full;hits++) {
      const probability=weights[hits]*o.probability;
      if (!probability) continue;
      const scale=hits/full;
      result.push({probability,labels:hits===full?o.labels:[...o.labels,`刷新后保留${hits}层`],result:{...o.result,
        component:{...o.result.component,hits},normal:o.result.normal*scale,critical:o.result.critical*scale,expected:o.result.expected*scale}});
    }
  }
  return result;
}
